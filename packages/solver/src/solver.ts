// Core solver logic: quotes, inventory, state machine, payout worker.
//
// State machine (persisted in the JSON ledger after every transition):
//
//   quoted --(Sei note seen)--> claim_seen --(worker)--> paying --> paid
//      |                            |                        |
//      +--(TTL passes)--> expired   +--(bad claim)--> failed +--(definite
//                                                              failure)--> failed
//
// Rules that keep money safe:
//   - Inventory is reserved at quote time (available -> reserved), released
//     on expiry or definite failure, and only counted paidOut on `paid`.
//   - A quote in `paying` or `paid` is never paid again. An ambiguous
//     payout outcome parks the quote in `paying` with
//     needsReconciliation=true instead of retrying blindly.
//   - The payout amount/destination come from the HMAC-signed quote; the
//     signature is re-verified before paying, so a tampered ledger entry
//     cannot redirect a payout.
//   - All amounts are USDC base-unit integer strings; math is BigInt.

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { CHAINS, chainById, type ChainConfig } from "./chains.ts";
import { Ledger } from "./ledger.ts";
import { SolverError } from "./errors.ts";
import type { SolverConfig } from "./config.ts";
import { decodeAddress } from "../../sdk/src/keys.ts";
import { isAddress } from "viem";
import type {
  CctpState,
  ChainInfo,
  ClaimSeenEvent,
  PayoutAdapter,
  PrivateBaseAdapter,
  PrivateStellarAdapter,
  PrivateElysiumAdapter,
  PrivateBnbAdapter,
  PrivateCeloAdapter,
  RefundAdapter,
  ElysiumState,
  Quote,
  QuoteMode,
  QuoteStatus,
  SeiWatcher,
  StellarState,
} from "./types.ts";

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const AMOUNT_RE = /^[0-9]+$/;

export function computeFee(amountIn: string | bigint, feeBps: number, feeMin: string): bigint {
  const amount = BigInt(amountIn);
  const percentageFee = (amount * BigInt(feeBps) + 9999n) / 10000n; // ceil
  const minFee = BigInt(feeMin);
  return percentageFee > minFee ? percentageFee : minFee;
}

function canonicalQuoteFields(q: Quote): string {
  return JSON.stringify({
    id: q.id,
    mode: q.mode ?? "public",
    // assetId is signed whenever present (every new quote). Legacy quotes
    // persisted without it keep verifying against their original field set;
    // adding/flipping/deleting assetId on any quote breaks the signature.
    ...(q.assetId !== undefined ? { assetId: q.assetId } : {}),
    ...(q.reservation ? { reservation: q.reservation } : {}),
    chainId: q.chainId,
    destinationAddress: q.destinationAddress,
    amountIn: q.amountIn,
    fee: q.fee,
    payoutAmount: q.payoutAmount,
    batinReceivingAddress: q.batinReceivingAddress,
    expiresAt: q.expiresAt,
    // Private-stellar terms are signed too (note commitment, pool, relayer,
    // fee split). Conditional so pre-Stellar quotes keep verifying as-is.
    ...((q.mode ?? "public") === "private-stellar" && q.stellar
      ? {
          stellar: {
            poolId: q.stellar.poolId,
            relayer: q.stellar.relayer,
            aspPoster: q.stellar.aspPoster,
            cctpFee: q.stellar.cctpFee,
            serviceFee: q.stellar.serviceFee,
            maxFee: q.stellar.maxFee,
            payoutAmount7: q.stellar.payoutAmount7,
            commitment0: q.stellar.commitment0,
            commitment1: q.stellar.commitment1,
          },
        }
      : {}),
  });
}

export interface SolverOptions {
  config: SolverConfig;
  payoutAdapter: PayoutAdapter;
  seiWatcher: SeiWatcher;
  /** CCTP private-Base leg. Absent = private-base quotes are refused. */
  privateBaseAdapter?: PrivateBaseAdapter | null;
  /** CCTP private-Stellar leg. Absent = private-stellar quotes are refused. */
  privateStellarAdapter?: PrivateStellarAdapter | null;
  /** Solver-inventory private-Elysium leg. Absent = private-elysium quotes refused. */
  privateElysiumAdapter?: PrivateElysiumAdapter | null;
  privateBnbAdapter?: PrivateBnbAdapter | null;
  privateCeloAdapter?: PrivateCeloAdapter | null;
  /** Auto-refund of the Sei claim when inventory cannot pay (H4). */
  refundAdapter?: RefundAdapter | null;
  nowFn?: () => number;
  /** Shared ledger instance (the Sei watcher persists its cursor/seen notes in the same file). */
  ledger?: Ledger;
  /** Fire processQuote as soon as a claim is seen (standalone worker mode).
   *  Serverless ticks set this false and drive payouts explicitly, bounded. */
  autoProcess?: boolean;
}

export class Solver {
  config: SolverConfig;
  payoutAdapter: PayoutAdapter;
  seiWatcher: SeiWatcher;
  privateBaseAdapter: PrivateBaseAdapter | null;
  privateStellarAdapter: PrivateStellarAdapter | null;
  privateElysiumAdapter: PrivateElysiumAdapter | null;
  privateBnbAdapter: PrivateBnbAdapter | null;
  privateCeloAdapter: PrivateCeloAdapter | null;
  refundAdapter: RefundAdapter | null;
  nowFn: () => number;
  ledger: Ledger;
  processing: Set<string>;
  workerTimer: ReturnType<typeof setInterval> | null;
  autoProcess: boolean;

  constructor({ config, payoutAdapter, seiWatcher, privateBaseAdapter = null, privateStellarAdapter = null, privateElysiumAdapter = null, privateBnbAdapter = null, privateCeloAdapter = null, refundAdapter = null, nowFn = () => Date.now(), ledger, autoProcess = true }: SolverOptions) {
    if (!config.hmacSecret) throw new Error("Solver needs config.hmacSecret (SOLVER_HMAC_SECRET).");
    this.config = config;
    this.payoutAdapter = payoutAdapter;
    this.seiWatcher = seiWatcher;
    this.privateBaseAdapter = privateBaseAdapter;
    this.privateStellarAdapter = privateStellarAdapter;
    this.privateElysiumAdapter = privateElysiumAdapter;
    this.privateBnbAdapter = privateBnbAdapter;
    this.privateCeloAdapter = privateCeloAdapter;
    this.refundAdapter = refundAdapter;
    this.nowFn = nowFn;
    this.ledger = ledger ?? new Ledger(config.ledgerPath, config.inventory);
    this.processing = new Set(); // quote ids currently being paid
    this.workerTimer = null;
    this.autoProcess = autoProcess;
  }

  // ------------------------------------------------------------- signing

  signQuote(quote: Quote): string {
    return createHmac("sha256", this.config.hmacSecret as string)
      .update(canonicalQuoteFields(quote))
      .digest("hex");
  }

  verifyQuoteSignature(quote: Quote | null | undefined): boolean {
    if (!quote || typeof quote.signature !== "string") return false;
    const expected = Buffer.from(this.signQuote(quote), "hex");
    const actual = Buffer.from(quote.signature, "hex");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  // ------------------------------------------------------------- chains

  chainEnabled(chain: ChainConfig): boolean {
    return chain.enabledByDefault || Boolean(this.config.inventoryConfigured[String(chain.chainId)]);
  }

  listChains(): ChainInfo[] {
    return CHAINS.map((chain) => {
      const inventory = this.ledger.inventoryFor(chain.chainId);
      const enabled = this.chainEnabled(chain);
      return {
        chainId: chain.chainId,
        name: chain.name,
        asset: chain.asset,
        usdcAddress: chain.usdcAddress,
        explorerUrl: chain.explorerUrl,
        enabled,
        available: enabled && BigInt(inventory.available) > 0n,
        inventoryAvailable: inventory.available,
        inventoryReserved: inventory.reserved,
        minClaim: this.config.minClaim,
        maxClaim: this.config.maxClaim,
        feeBps: this.config.feeBps,
        feeMin: this.config.feeMin,
        demoInventory: Boolean(this.config.demoInventorySeeded && chain.chainId === 84532),
        privateBaseAvailable: Boolean(this.privateBaseAdapter) && chain.chainId === 84532,
        privateStellarAvailable: Boolean(this.privateStellarAdapter),
        privateElysiumAvailable: Boolean(this.privateElysiumAdapter) && chain.chainId === 99801,
        privateBnbAvailable: Boolean(this.privateBnbAdapter) && chain.chainId === 97,
        privateCeloAvailable: Boolean(this.privateCeloAdapter) && chain.chainId === 11142220,
      };
    });
  }

  // ------------------------------------------------------------- quotes


  /** Pure input validation (no state writes, no adapter calls): the
   *  serverless layer runs this BEFORE taking the writer lease so bad
   *  requests cannot starve payout ticks (H3). createQuote re-runs it
   *  under the lease; the result is identical. */
  validateQuoteInput(input: {
    chainId: number; destinationAddress?: string; amount: string;
    assetId?: number; mode?: QuoteMode; batinAddress?: string;
  }): { mode: QuoteMode; chainId: number; destinationAddress: string; assetId: number; amountIn: bigint; chain: ChainConfig | null } {
    const assetId = input.assetId ?? 2;
    if (assetId !== 2 && assetId !== 3 && assetId !== 4) {
      throw new SolverError("BAD_ASSET", `Unknown assetId: ${String(input.assetId)} (2 USDC, 3 USDG, 4 cNGN).`);
    }
    if (assetId !== 2) {
      throw new SolverError("UNSUPPORTED_ASSET",
        "Solver quotes are USDC-only for now. This asset was not quoted as USDC; claim it into your own balance instead.", 422);
    }
    const mode: QuoteMode = input.mode ?? "public";
    if (!["public","private-base","private-stellar","private-elysium","private-bnb","private-celo"].includes(mode)) {
      throw new SolverError("BAD_MODE", `Unknown quote mode: ${String(input.mode)}`);
    }
    const chainId = mode === "private-stellar" ? 0 : input.chainId;
    const destinationAddress = mode === "public" ? input.destinationAddress : input.batinAddress;
    const chain = mode === "private-stellar" ? null : chainById(chainId);
    if (mode !== "private-stellar" && !chain) {
      throw new SolverError("UNKNOWN_CHAIN", `Unknown destination chain: ${chainId}`);
    }
    const needBatin = (label: string) => {
      if (typeof destinationAddress !== "string" || !destinationAddress.startsWith("batin1")) {
        throw new SolverError("BAD_ADDRESS", `${label} needs the receiver's batin1 address.`);
      }
      try { decodeAddress(destinationAddress); } catch {
        throw new SolverError("BAD_ADDRESS", "Receiver batin1 address does not decode (bad checksum?).");
      }
    };
    if (mode === "private-base") {
      if (chain!.chainId !== 84532) throw new SolverError("PRIVATE_BASE_UNSUPPORTED", "Private claiming is only available on Base Sepolia for now.");
      if (!this.privateBaseAdapter) throw new SolverError("PRIVATE_BASE_DISABLED", "Private Base claiming is not enabled on this solver.", 503);
      needBatin("Private Base claiming");
    } else if (mode === "private-elysium") {
      if (chain!.chainId !== 99801) throw new SolverError("PRIVATE_ELYSIUM_UNSUPPORTED", "Private Elysium claiming is only available on Elysium testnet.");
      if (!this.privateElysiumAdapter) throw new SolverError("PRIVATE_ELYSIUM_DISABLED", "Private Elysium claiming is not enabled on this solver.", 503);
      needBatin("Private Elysium claiming");
    } else if (mode === "private-bnb") {
      if (chain!.chainId !== 97) throw new SolverError("PRIVATE_ELYSIUM_UNSUPPORTED", "Private BNB claiming is only available on BNB Smart Chain testnet.");
      if (!this.privateBnbAdapter) throw new SolverError("PRIVATE_ELYSIUM_DISABLED", "Private BNB claiming is not enabled on this solver.", 503);
      needBatin("Private BNB claiming");
    } else if (mode === "private-celo") {
      if (chain!.chainId !== 11142220) throw new SolverError("PRIVATE_CELO_UNSUPPORTED", "Private Celo claiming is only available on Celo Sepolia testnet.");
      if (!this.privateCeloAdapter) throw new SolverError("PRIVATE_CELO_DISABLED", "Private Celo claiming is not enabled on this solver.", 503);
      needBatin("Private Celo claiming");
    } else if (mode === "private-stellar") {
      if (!this.privateStellarAdapter) throw new SolverError("PRIVATE_STELLAR_DISABLED", "Private Stellar claiming is not enabled on this solver.", 503);
      needBatin("Private Stellar claiming");
    } else {
      if (!this.chainEnabled(chain!)) {
        throw new SolverError("CHAIN_DISABLED",
          `${chain!.name} is not enabled yet. It turns on when the solver holds USDC inventory there.`);
      }
      if (typeof destinationAddress !== "string" || !EVM_ADDRESS_RE.test(destinationAddress)
        || !isAddress(destinationAddress, { strict: true }) || /^0x0{40}$/i.test(destinationAddress)) {
        throw new SolverError("BAD_ADDRESS", "Destination address must be a valid EVM address (0x + 40 hex characters, checksum intact). A Stellar G... address here would lose the payout.");
      }
    }
    if (typeof input.amount !== "string" || !AMOUNT_RE.test(input.amount)) {
      throw new SolverError("BAD_AMOUNT", "Amount must be an integer string in USDC base units (6 decimals).");
    }
    const amountIn = BigInt(input.amount);
    const minClaim = mode === "private-stellar" ? this.config.stellarMinClaimUsdc : this.config.minClaim;
    const maxClaim = mode === "private-stellar" ? this.config.stellarMaxClaimUsdc : this.config.maxClaim;
    if (amountIn < BigInt(minClaim)) throw new SolverError("BELOW_MINIMUM", `Minimum claim is ${minClaim} USDC base units.`);
    if (amountIn > BigInt(maxClaim)) throw new SolverError("ABOVE_MAXIMUM", `Maximum claim is ${maxClaim} USDC base units.`);
    return { mode, chainId, destinationAddress: destinationAddress as string, assetId, amountIn, chain };
  }

  /** Inventory-backed modes reserve durably at quote time (H4). */
  #reservationChain(mode: QuoteMode, chainId: number): number | null {
    return mode === "public" || mode === "private-elysium" || mode === "private-bnb" || mode === "private-celo"
      ? chainId : null;
  }

  #inventoryAdapter(mode: QuoteMode) {
    return mode === "private-celo" ? this.privateCeloAdapter
      : mode === "private-elysium" ? this.privateElysiumAdapter
      : mode === "private-bnb" ? this.privateBnbAdapter : null;
  }

  /**
   * Reconcile ledger inventory against the live on-chain wallet balance
   * (H4): available = max(0, onChain - reserved); a shortfall is recorded
   * as deficit and blocks new quotes on that chain. Mintable MockUSDC
   * modes have no scarcity. No balance source (demo/mock) = ledger-only.
   * Throws SolverError 503 when a configured balance read fails: quoting
   * against an unreconciled ledger is how claimants get stranded.
   */
  async reconcileInventory(chainId: number, mode?: QuoteMode): Promise<void> {
    const adapter = mode ? this.#inventoryAdapter(mode) : null;
    if (adapter?.mintableInventory) {
      const inv = this.ledger.ensureInventory(chainId);
      inv.deficit = "0";
      return;
    }
    let onChain: bigint | null = null;
    try {
      if (adapter?.inventoryBalance) onChain = await adapter.inventoryBalance();
      else if ((!mode || mode === "public") && this.payoutAdapter.inventoryBalance
        && (this.config.inventoryConfigured[String(chainId)] || this.ledger.data.inventory[String(chainId)])) {
        onChain = await this.payoutAdapter.inventoryBalance(chainId);
      }
    } catch (err) {
      throw new SolverError("INVENTORY_UNRECONCILED",
        `Cannot read solver inventory on chain ${chainId} to reconcile before quoting: ${(err as Error)?.message ?? err}`, 503);
    }
    if (onChain === null) return;
    const inv = this.ledger.ensureInventory(chainId);
    const reserved = BigInt(inv.reserved);
    inv.onChain = onChain.toString();
    inv.reconciledAt = new Date(this.nowFn()).toISOString();
    inv.available = (onChain > reserved ? onChain - reserved : 0n).toString();
    inv.deficit = (reserved > onChain ? reserved - onChain : 0n).toString();
    this.ledger.save();
  }

  /** FIFO honourability: cumulative reservations in creation order must
   *  fit the last reconciled on-chain balance. */
  #reservationHonourable(quote: Quote): boolean {
    if (!quote.reservation) return true;
    const inv = this.ledger.inventoryFor(quote.reservation.chainId);
    if (inv.onChain === null || inv.onChain === undefined) return true;
    const onChain = BigInt(inv.onChain);
    let cumulative = 0n;
    const active = Object.values(this.ledger.data.quotes)
      .filter((q) => !q.reservationReleased && q.reservation?.chainId === quote.reservation!.chainId
        && (q.status === "quoted" || q.status === "claim_seen" || q.status === "paying"))
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    for (const q of active) {
      cumulative += BigInt(q.reservation!.amount);
      if (q.id === quote.id) return cumulative <= onChain;
    }
    return true;
  }

  /** Anti-grief caps + durable creation budget (H3). Budget increment is
   *  persisted before any adapter work, so cold starts cannot reset it. */
  async #checkCapsAndBudget(clientKeyHash: string, reservationAmount: bigint | null): Promise<void> {
    const active = Object.values(this.ledger.data.quotes)
      .filter((q) => q.status === "quoted" || q.status === "claim_seen" || q.status === "paying");
    if (active.length >= this.config.maxActiveQuotesGlobal) {
      throw new SolverError("TOO_MANY_ACTIVE_QUOTES", "Too many active quotes right now. Retry shortly.", 429);
    }
    const mine = active.filter((q) => q.clientKeyHash === clientKeyHash);
    if (mine.length >= this.config.maxActiveQuotesPerClient) {
      throw new SolverError("TOO_MANY_ACTIVE_QUOTES",
        `At most ${this.config.maxActiveQuotesPerClient} active quotes per client. Claim or let one expire first.`, 429);
    }
    if (reservationAmount !== null) {
      const reservedMine = mine.reduce((sum, q) => sum + BigInt(q.reservation?.amount ?? "0"), 0n);
      if (reservedMine + reservationAmount > BigInt(this.config.maxReservedPerClientUsdc)) {
        throw new SolverError("RESERVATION_CAP",
          "This client already reserves the maximum solver inventory. Claim or let a quote expire first.", 429);
      }
    }
    const now = this.nowFn();
    const windowMs = this.config.creationBudgetWindowSeconds * 1000;
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const budget = this.ledger.data.creationBudget ??= { windowStart: 0, count: 0, perClient: {} };
    if (budget.windowStart !== windowStart) { budget.windowStart = windowStart; budget.count = 0; }
    const per = budget.perClient[clientKeyHash] ??= { windowStart, count: 0 };
    if (per.windowStart !== windowStart) { per.windowStart = windowStart; per.count = 0; }
    // Prune stale per-client windows so the ledger cannot bloat.
    for (const [k, v] of Object.entries(budget.perClient)) {
      if (v.windowStart !== windowStart) delete budget.perClient[k];
    }
    if (budget.count >= this.config.creationBudgetGlobal || per.count >= this.config.creationBudgetPerClient) {
      throw new SolverError("CREATION_BUDGET", "Quote creation budget for this window is used up. Retry later.", 429);
    }
    budget.count += 1;
    per.count += 1;
    this.ledger.save();
    await this.ledger.persist();
  }

  /** Prune terminal quotes past retention / over the count cap, and cap
   *  watcher seen-sets (H3). Active quotes are never pruned. */
  pruneTerminalQuotes(): number {
    const now = this.nowFn();
    const retentionMs = this.config.terminalQuoteRetentionSeconds * 1000;
    const terminal = Object.values(this.ledger.data.quotes)
      .filter((q) => q.status === "paid" || q.status === "failed" || q.status === "expired")
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    let removed = 0;
    for (const q of terminal) {
      const lastAt = Date.parse(q.history[q.history.length - 1]?.at ?? q.createdAt);
      if (now - lastAt > retentionMs || terminal.length - removed > this.config.maxTerminalQuotes) {
        delete this.ledger.data.quotes[q.id];
        removed += 1;
      }
    }
    const w = this.ledger.data.watcher;
    if (w.seenCommitments.length > 2000) w.seenCommitments = w.seenCommitments.slice(-2000);
    if (w.seenNullifiers.length > 2000) w.seenNullifiers = w.seenNullifiers.slice(-2000);
    if (removed) this.ledger.save();
    return removed;
  }

  async createQuote(input: {
    chainId: number;
    destinationAddress?: string;
    amount: string;
    assetId?: number;
    mode?: QuoteMode;
    batinAddress?: string;
    idempotencyKey?: string | null;
    /** Raw client key (IP) for anti-grief caps; only its hash is stored. */
    clientKey?: string | null;
  }): Promise<Quote> {
    this.sweepExpired();
    const { mode, chainId, destinationAddress, assetId, amountIn, chain } =
      this.validateQuoteInput(input);
    const amount = input.amount;

    if (input.idempotencyKey) {
      const existing = Object.values(this.ledger.data.quotes)
        .filter((q) => q.idempotencyKey === input.idempotencyKey)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
      if (existing && existing.status !== "expired" && existing.status !== "failed") {
        const sameParams =
          (existing.assetId ?? 2) === assetId &&
          (existing.mode ?? "public") === mode &&
          existing.chainId === chainId &&
          existing.amountIn === String(amount) &&
          existing.destinationAddress.toLowerCase() ===
            String(destinationAddress ?? "").toLowerCase();
        if (!sameParams) {
          throw new SolverError(
            "IDEMPOTENCY_CONFLICT",
            "Idempotency-Key already used with different quote parameters.", 409,
          );
        }
        return existing;
      }
    }

    const clientKeyHash = createHash("sha256")
      .update(input.clientKey ?? destinationAddress.toLowerCase()).digest("hex");
    const reservationChain = this.#reservationChain(mode, chainId);
    // Caps/budget use amountIn as the reservation upper bound (payout <=
    // amountIn in every mode); exact reservation is recorded below.
    await this.#checkCapsAndBudget(clientKeyHash, reservationChain !== null ? amountIn : null);
    if (reservationChain !== null) await this.reconcileInventory(reservationChain, mode);

    const quoteId = randomUUID();
    const receiving = await this.seiWatcher.createReceivingAddress({
      quoteId,
      amountIn: amountIn.toString(),
      chainId,
    });

    // Public mode keeps the inventory fee (0.5% / minimum). Private-base charges only the
    // actual Circle forwarding cost, quoted by the CCTP adapter and capped there; the
    // payout comes from the claim itself via CCTP, so no inventory is reserved.
    let fee: bigint;
    let payoutAmount: bigint;
    let stellarState: StellarState | null = null;
    let trustDisclosure: string | null = null;
    if (mode === "private-stellar") {
      const priced = await this.privateStellarAdapter!.quoteFee({
        quoteId,
        invoiceRef: receiving.ref ?? null,
        amountIn: amountIn.toString(),
        receiverBatinAddress: destinationAddress as string,
      });
      fee = BigInt(priced.fee);
      payoutAmount = BigInt(priced.payoutAmount);
      if (fee < 0n || payoutAmount <= 0n || fee + payoutAmount !== amountIn ||
          BigInt(priced.payoutAmount7) !== payoutAmount * 10n) {
        throw new SolverError("BAD_FEE_QUOTE", "Private Stellar fee quote does not add up.", 503);
      }
      trustDisclosure = priced.trustDisclosure;
      stellarState = {
        stage: "quoted",
        poolId: priced.poolId,
        relayer: priced.relayer,
        aspPoster: priced.aspPoster,
        cctpFee: priced.cctpFee,
        serviceFee: priced.serviceFee,
        maxFee: priced.maxFee,
        minimumFeeBps: priced.minimumFeeBps,
        payoutAmount7: priced.payoutAmount7,
        commitment0: priced.commitment0,
        commitment1: priced.commitment1,
        txs: { unshield: null, burn: null, mint: null, cctpShield: null, aspApprove: null },
        intent: null,
        attestation: null,
        messageHash: null,
        feeExecuted: null,
        mintAmount7: null,
        depositId: null,
        firstLeaf: null,
      };
    } else if (mode === "private-elysium") {
      const priced = await this.privateElysiumAdapter!.quoteFee({
        quoteId,
        invoiceRef: receiving.ref ?? null,
        amountIn: amountIn.toString(),
        receiverBatinAddress: destinationAddress as string,
      });
      fee = BigInt(priced.fee);
      payoutAmount = BigInt(priced.payoutAmount);
      if (fee < 0n || payoutAmount <= 0n || fee + payoutAmount !== amountIn) {
        throw new SolverError("BAD_FEE_QUOTE", "Private Elysium fee quote does not add up.", 503);
      }
      trustDisclosure = priced.trustDisclosure;
    } else if (mode === "private-bnb") {
      const priced = await this.privateBnbAdapter!.quoteFee({
        quoteId,
        invoiceRef: receiving.ref ?? null,
        amountIn: amountIn.toString(),
        receiverBatinAddress: destinationAddress as string,
      });
      fee = BigInt(priced.fee);
      payoutAmount = BigInt(priced.payoutAmount);
      if (fee < 0n || payoutAmount <= 0n || fee + payoutAmount !== amountIn) {
        throw new SolverError("BAD_FEE_QUOTE", "Private BNB fee quote does not add up.", 503);
      }
      trustDisclosure = priced.trustDisclosure;
    } else if (mode === "private-celo") {
      const priced = await this.privateCeloAdapter!.quoteFee({
        quoteId,
        invoiceRef: receiving.ref ?? null,
        amountIn: amountIn.toString(),
        receiverBatinAddress: destinationAddress as string,
      });
      fee = BigInt(priced.fee);
      payoutAmount = BigInt(priced.payoutAmount);
      if (fee < 0n || payoutAmount <= 0n || fee + payoutAmount !== amountIn) {
        throw new SolverError("BAD_FEE_QUOTE", "Private Celo fee quote does not add up.", 503);
      }
      trustDisclosure = priced.trustDisclosure;
    } else if (mode === "private-base") {
      const priced = await this.privateBaseAdapter!.quoteFee({
        quoteId,
        invoiceRef: receiving.ref ?? null,
        amountIn: amountIn.toString(),
        receiverBatinAddress: destinationAddress as string,
      });
      fee = BigInt(priced.fee);
      payoutAmount = BigInt(priced.payoutAmount);
      if (fee < 0n || payoutAmount <= 0n || fee + payoutAmount !== amountIn) {
        throw new SolverError("BAD_FEE_QUOTE", "Private Base fee quote does not add up.", 503);
      }
    } else {
      fee = computeFee(amountIn, this.config.feeBps, this.config.feeMin);
      if (fee >= amountIn) {
        throw new SolverError("FEE_TOO_HIGH", "The fee would eat the whole claim. Claim a larger amount.");
      }
      payoutAmount = amountIn - fee;
      const inventory = this.ledger.ensureInventory(chain!.chainId);
      if (BigInt(inventory.available) < payoutAmount) {
        throw new SolverError(
          "INSUFFICIENT_INVENTORY",
          `The solver does not currently hold enough USDC on ${chain!.name} for this claim.`,
          503,
        );
      }
    }

    // Durable reservation check for every inventory mode (H4), against
    // reconciled available. Mintable MockUSDC tops available up first.
    if (reservationChain !== null) {
      const adapter = this.#inventoryAdapter(mode);
      const inventory = this.ledger.ensureInventory(reservationChain);
      if (adapter?.mintableInventory && BigInt(inventory.available) < payoutAmount) {
        inventory.available = payoutAmount.toString();
      }
      if (BigInt(inventory.deficit ?? "0") > 0n || BigInt(inventory.available) < payoutAmount) {
        throw new SolverError(
          "INSUFFICIENT_INVENTORY",
          `The solver does not currently hold enough unreserved USDC on ${chain!.name} for this claim.`,
          503,
        );
      }
    }

    const now = this.nowFn();
    const quote: Quote = {
      id: quoteId,
      status: "quoted",
      assetId,
      mode,
      chainId,
      chainName: mode === "private-stellar" ? "Stellar Testnet" : chain!.name,
      destinationAddress: mode === "public"
        ? (destinationAddress as string).toLowerCase()
        : (destinationAddress as string),
      cctp: mode === "private-base"
        ? {
            stage: "quoted", unshieldTxHash: null, burnTxHash: null, forwardTxHash: null,
            selfRelayed: false, depositId: null, commitments: null, feePaid: null,
            intent: null, unshieldNonce: null, burnNonce: null, forwardNonce: null,
            burnIdempotencyKey: null, intentBlock: null,
          }
        : null,
      stellar: stellarState,
      elysium: mode === "private-elysium"
        ? { stage: "quoted", depositId: null, commitments: null, txs: { mint: null, shield: null, aspApprove: null }, intent: null }
        : null,
      bnb: mode === "private-bnb"
        ? { stage: "quoted", depositId: null, commitments: null, txs: { mint: null, shield: null, aspApprove: null }, intent: null }
        : null,
      celo: mode === "private-celo"
        ? { stage: "quoted", depositId: null, commitments: null, txs: { mint: null, shield: null, aspApprove: null }, intent: null }
        : null,
      trustDisclosure,
      reservation: reservationChain !== null
        ? { chainId: reservationChain, amount: payoutAmount.toString() } : null,
      clientKeyHash,
      refund: null,
      claimVerification: null,
      idempotencyKey: input.idempotencyKey ?? null,
      amountIn: amountIn.toString(),
      fee: fee.toString(),
      payoutAmount: payoutAmount.toString(),
      batinReceivingAddress: receiving.address,
      batinReceivingAddressIsPlaceholder: Boolean(receiving.isPlaceholder),
      invoiceRef: receiving.ref ?? null,
      viewKeyRef: receiving.viewKeyRef ?? null,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.config.quoteTtlSeconds * 1000).toISOString(),
      seiClaim: null,
      payoutTxHash: null,
      payoutAttempts: 0,
      needsReconciliation: false,
      lastError: null,
      history: [{ status: "quoted", at: new Date(now).toISOString() }],
      signature: "",
    };
    quote.signature = this.signQuote(quote);

    // Reserve inventory (every inventory mode), then persist quote +
    // reservation together in one CAS write.
    if (reservationChain !== null) {
      const inventory = this.ledger.ensureInventory(reservationChain);
      inventory.available = (BigInt(inventory.available) - payoutAmount).toString();
      inventory.reserved = (BigInt(inventory.reserved) + payoutAmount).toString();
    }
    this.ledger.data.quotes[quote.id] = quote;
    this.ledger.save();
    // Durable before the quote is issued: the receiver claims into the
    // one-time address on the strength of this response, so a lost quote
    // would strand their note. A persist failure refuses the quote.
    await this.ledger.persist();

    this.seiWatcher.watchQuote(quote, (claim) => this.handleClaimSeen(claim));
    return quote;
  }

  getQuote(id: string): Quote | null {
    this.sweepExpired();
    return this.ledger.data.quotes[id] ?? null;
  }

  // ------------------------------------------------------- claim arrival

  // Called by the Sei watcher (real or mock) when the note lands.
  async handleClaimSeen(claim: ClaimSeenEvent): Promise<Quote> {
    const { quoteId, amount, tokenId, noteCommitment, seiTxHash, source } = claim;
    const quote = this.ledger.data.quotes[quoteId];
    if (!quote) throw new SolverError("UNKNOWN_QUOTE", `Unknown quote: ${quoteId}`, 404);
    if (quote.status !== "quoted") {
      // Duplicate watcher callback, or the quote already moved on. Never
      // pay twice for one quote; just report current state.
      return quote;
    }
    if (this.nowFn() > Date.parse(quote.expiresAt)) {
      // Late note (or the sender reclaimed and this arrived after the TTL):
      // no payout, reservation released. The note itself sits in the
      // solver's one-time address and needs manual handling (see README).
      this.#transition(quote, "expired");
      this.#releaseReservation(quote);
      this.ledger.save();
      await this.ledger.persist();
      throw new SolverError("QUOTE_EXPIRED", "This quote expired before the Sei claim arrived.", 410);
    }
    if (amount !== undefined && String(amount) !== quote.amountIn) {
      this.#transition(quote, "failed");
      quote.lastError = `Sei claim amount ${amount} does not match quoted amount ${quote.amountIn}.`;
      this.#releaseReservation(quote);
      this.ledger.save();
      await this.ledger.persist();
      throw new SolverError("CLAIM_AMOUNT_MISMATCH", quote.lastError, 409);
    }
    // The claimed note's token id must equal the quote's signed assetId
    // (legacy quotes without assetId are USDC, id 2). The mock watcher
    // reports the string "USDC"; the real watcher reports the numeric id.
    // A cNGN note must never settle a USDC quote, however large it is.
    const quoteAssetId = quote.assetId ?? 2;
    if (
      tokenId !== undefined &&
      !(quoteAssetId === 2 && String(tokenId) === "USDC") &&
      String(tokenId) !== String(quoteAssetId)
    ) {
      this.#transition(quote, "failed");
      quote.lastError = `Sei claim token ${tokenId} does not match quoted assetId ${quoteAssetId}.`;
      this.#releaseReservation(quote);
      this.ledger.save();
      await this.ledger.persist();
      throw new SolverError("CLAIM_TOKEN_MISMATCH", quote.lastError, 409);
    }

    quote.seiClaim = {
      seenAt: new Date(this.nowFn()).toISOString(),
      amount: String(amount ?? quote.amountIn),
      tokenId: tokenId ?? "USDC",
      noteCommitment: noteCommitment ?? null,
      seiTxHash: seiTxHash ?? null,
      source: source ?? "watcher",
    };
    this.#transition(quote, "claim_seen");
    this.ledger.save();
    await this.ledger.persist();

    // Fire and forget in worker mode: the worker also sweeps claim_seen
    // quotes, and processQuote is guarded against concurrent runs for the
    // same quote. Serverless ticks process explicitly instead.
    if (this.autoProcess) this.processQuote(quote.id).catch(() => {});
    return quote;
  }

  // Demo/test hook: simulate the Sei note arriving. Gated by the server
  // behind DEMO_MODE; this method itself also refuses outside demo mode.
  async confirmClaimDemo(
    quoteId: string,
    opts: { amount?: string; tokenId?: string; signature?: string } = {},
  ): Promise<Quote> {
    if (!this.config.demoMode) {
      throw new SolverError("DEMO_DISABLED", "Demo claim confirmation is disabled.", 403);
    }
    const quote = this.getQuote(quoteId);
    if (!quote) throw new SolverError("UNKNOWN_QUOTE", `Unknown quote: ${quoteId}`, 404);
    if (quote.status === "expired") {
      throw new SolverError("QUOTE_EXPIRED", "This quote expired before the Sei claim arrived.", 410);
    }
    if (opts.signature !== undefined && opts.signature !== quote.signature) {
      throw new SolverError("BAD_SIGNATURE", "Quote signature does not match.", 403);
    }
    if (typeof this.seiWatcher.simulateClaim === "function") {
      await this.seiWatcher.simulateClaim(quote, { amount: opts.amount, tokenId: opts.tokenId });
      return this.ledger.data.quotes[quoteId];
    }
    return this.handleClaimSeen({ quoteId, amount: opts.amount, tokenId: opts.tokenId, source: "demo-simulated" });
  }

  // ------------------------------------------------------------- payout


  /** Auto-refund an unpayable claim-seen quote (H4): the Sei note goes
   *  back to the receiver instead of stranding. Only when no payout-side
   *  money has moved. Returns true when the quote is settled (refunded
   *  or parked for refund reconciliation). */
  async #refundUnpayable(quote: Quote, reason: string): Promise<boolean> {
    if (!this.refundAdapter || !quote.seiClaim) return false;
    const moved = quote.payoutTxHash || quote.cctp?.burnTxHash || quote.cctp?.unshieldTxHash
      || quote.elysium?.txs.shield || quote.bnb?.txs.shield || quote.celo?.txs.shield
      || quote.stellar?.txs.burn || quote.stellar?.txs.unshield;
    if (moved) return false;
    if (quote.status === "claim_seen") this.#transition(quote, "paying");
    quote.refund = {
      stage: "queued", txHash: quote.refund?.txHash ?? null,
      amount: quote.amountIn, reason, at: new Date(this.nowFn()).toISOString(),
    };
    this.ledger.save();
    await this.ledger.persist();
    try {
      const { txHash } = await this.refundAdapter.refund(quote, async (patch) => {
        quote.refund = { ...(quote.refund as NonNullable<Quote["refund"]>), ...patch };
        this.ledger.save();
        await this.ledger.persist();
      });
      quote.refund = { ...quote.refund, stage: "done", txHash };
      this.#transition(quote, "failed");
      quote.lastError = `Inventory could not pay this quote; Sei claim auto-refunded (${txHash}). ${reason}`;
      quote.needsReconciliation = false;
      this.#releaseReservation(quote);
    } catch (err) {
      quote.refund = { ...quote.refund, stage: "parked" };
      quote.needsReconciliation = true;
      quote.lastError = `Auto-refund failed/ambiguous, parked for reconciliation: ${(err as Error)?.message ?? err}`;
    }
    this.ledger.save();
    await this.ledger.persist();
    return true;
  }

  async processQuote(quoteId: string): Promise<Quote | null> {
    const quote = this.ledger.data.quotes[quoteId];
    if (!quote || quote.status !== "claim_seen") return quote ?? null;
    if (this.processing.has(quoteId)) return quote;
    this.processing.add(quoteId);
    try {
      if (!this.verifyQuoteSignature(quote)) {
        this.#transition(quote, "failed");
        quote.lastError = "Quote signature verification failed before payout. Refusing to pay.";
        this.#releaseReservation(quote);
        this.ledger.save();
        await this.ledger.persist();
        return quote;
      }

      // On-chain claim verification (state-store tamper guard): a flipped
      // quoted -> claim_seen record must not pay without the real Sei note.
      // Skip once money already moved (resume paths verify via stage state).
      const alreadyMoved = quote.payoutTxHash || quote.cctp?.unshieldTxHash || quote.cctp?.burnTxHash
        || quote.stellar?.txs.unshield || quote.elysium?.txs.shield || quote.bnb?.txs.shield
        || quote.celo?.txs.shield;
      if (!alreadyMoved && this.seiWatcher.verifyClaim && quote.seiClaim) {
        const lastFail = quote.claimVerification && !quote.claimVerification.ok
          ? Date.parse(quote.claimVerification.at) : 0;
        if (this.nowFn() - lastFail < 300_000 && lastFail > 0) return quote;
        let verified = false;
        try { verified = await this.seiWatcher.verifyClaim(quote); } catch { verified = false; }
        quote.claimVerification = { at: new Date(this.nowFn()).toISOString(), ok: verified };
        if (!verified) {
          quote.needsReconciliation = true;
          quote.lastError = "Sei claim could not be verified on-chain at payout time; parked, not paid.";
          this.ledger.save();
          await this.ledger.persist();
          return quote;
        }
        quote.needsReconciliation = false;
      }

      // Unpayable reservation (inventory drained after quote): refund the
      // Sei claim automatically instead of parking the claimant (H4).
      if (quote.reservation && !alreadyMoved) {
        await this.reconcileInventory(quote.reservation.chainId, quote.mode ?? "public")
          .catch(() => null);
        if (!this.#reservationHonourable(quote)) {
          if (await this.#refundUnpayable(quote, "Reserved inventory is no longer held on-chain.")) {
            return quote;
          }
          quote.needsReconciliation = true;
          quote.lastError = "Reserved inventory is no longer held on-chain and no refund adapter is configured; parked.";
          this.ledger.save();
          await this.ledger.persist();
          return quote;
        }
      }

      this.#transition(quote, "paying");
      quote.payoutAttempts += 1;
      this.ledger.save();
      try {
        // `paying` must be durable BEFORE any adapter can move money: if
        // this instance dies mid-payout, recovery sees `paying` and parks
        // or reconciles instead of paying a second time. If the write
        // fails (lost the writer lease / CAS), nothing has moved yet, so
        // refuse to start.
        await this.ledger.persist();
      } catch (err) {
        quote.status = "claim_seen";
        quote.payoutAttempts -= 1;
        throw err;
      }

      try {
        if ((quote.mode ?? "public") === "private-base") {
          if (!this.privateBaseAdapter) {
            throw new Error("private-base quote but no CCTP adapter configured; refusing to pay");
          }
          const { txHash } = await this.privateBaseAdapter.execute(quote, async (patch: Partial<CctpState>) => {
            quote.cctp = { ...(quote.cctp as CctpState), ...patch };
            if (patch.forwardTxHash) quote.payoutTxHash = patch.forwardTxHash;
            this.ledger.save();
            await this.ledger.persist();
          });
          quote.payoutTxHash = txHash;
          this.#markPaid(quote);
          this.ledger.save();
          await this.ledger.persist();
          return quote;
        }
        if ((quote.mode ?? "public") === "private-stellar") {
          if (!this.privateStellarAdapter) {
            throw new Error("private-stellar quote but no Stellar adapter configured; refusing to pay");
          }
          const { txHash } = await this.privateStellarAdapter.execute(
            quote, async (patch: Partial<StellarState>) => {
              quote.stellar = { ...(quote.stellar as StellarState), ...patch };
              const destTx = quote.stellar.txs.aspApprove ?? quote.stellar.txs.cctpShield;
              if (destTx) quote.payoutTxHash = destTx;
              this.ledger.save();
              await this.ledger.persist();
            },
          );
          quote.payoutTxHash = txHash;
          this.#markPaid(quote);
          this.ledger.save();
          await this.ledger.persist();
          return quote;
        }
        if ((quote.mode ?? "public") === "private-elysium") {
          if (!this.privateElysiumAdapter) {
            throw new Error("private-elysium quote but no Elysium adapter configured; refusing to pay");
          }
          const { txHash } = await this.privateElysiumAdapter.execute(
            quote, async (patch: Partial<ElysiumState>) => {
              quote.elysium = { ...(quote.elysium as ElysiumState), ...patch };
              const destTx = quote.elysium.txs.aspApprove ?? quote.elysium.txs.shield;
              if (destTx) quote.payoutTxHash = destTx;
              this.ledger.save();
              await this.ledger.persist();
            },
          );
          quote.payoutTxHash = txHash;
          this.#markPaid(quote);
          this.ledger.save();
          await this.ledger.persist();
          return quote;
        }
        if ((quote.mode ?? "public") === "private-bnb") {
          if (!this.privateBnbAdapter) {
            throw new Error("private-bnb quote but no Bnb adapter configured; refusing to pay");
          }
          const { txHash } = await this.privateBnbAdapter.execute(
            quote, async (patch: Partial<ElysiumState>) => {
              quote.bnb = { ...(quote.bnb as ElysiumState), ...patch };
              const destTx = quote.bnb.txs.aspApprove ?? quote.bnb.txs.shield;
              if (destTx) quote.payoutTxHash = destTx;
              this.ledger.save();
              await this.ledger.persist();
            },
          );
          quote.payoutTxHash = txHash;
          this.#markPaid(quote);
          this.ledger.save();
          await this.ledger.persist();
          return quote;
        }
        if ((quote.mode ?? "public") === "private-celo") {
          if (!this.privateCeloAdapter) {
            throw new Error("private-celo quote but no Celo adapter configured; refusing to pay");
          }
          const { txHash } = await this.privateCeloAdapter.execute(
            quote, async (patch: Partial<ElysiumState>) => {
              quote.celo = { ...(quote.celo as ElysiumState), ...patch };
              const destTx = quote.celo.txs.aspApprove ?? quote.celo.txs.shield;
              if (destTx) quote.payoutTxHash = destTx;
              this.ledger.save();
              await this.ledger.persist();
            },
          );
          quote.payoutTxHash = txHash;
          this.#markPaid(quote);
          this.ledger.save();
          await this.ledger.persist();
          return quote;
        }
        const { txHash } = await this.payoutAdapter.pay({
          chainId: quote.chainId,
          to: quote.destinationAddress,
          amount: quote.payoutAmount,
          idempotencyKey: quote.id,
          onBroadcast: async (hash) => {
            quote.payoutTxHash = hash;
            this.ledger.save();
            // Hash durable before confirmation wait: recovery reconciles
            // this exact tx instead of repaying.
            await this.ledger.persist();
          },
        });
        quote.payoutTxHash = txHash;
        this.#markPaid(quote);
      } catch (err) {
        const e = err as Error & { definiteFailure?: boolean; unpayable?: boolean; code?: string };
        const unpayable = e?.unpayable || e?.code === "INSUFFICIENT_INVENTORY"
          || /insufficient.*inventory|inventory insufficient|does not currently hold enough/i.test(e?.message ?? "");
        if ((unpayable || e?.definiteFailure) && await this.#refundUnpayable(quote, e?.message ?? String(err))) {
          return quote;
        }
        if (e && e.definiteFailure) {
          this.#transition(quote, "failed");
          quote.lastError = e.message;
          this.#releaseReservation(quote);
        } else {
          // Unknown outcome: the money may have moved. Stay in `paying`,
          // flag for reconciliation, never auto-retry.
          quote.lastError = e?.message ?? String(err);
          quote.needsReconciliation = true;
        }
        this.ledger.save();
      }
      // Final state (paid / failed / parked) durable before reporting it.
      // A persist failure here means the writer was lost after money may
      // have moved: surface it loudly instead of pretending success.
      this.ledger.save();
      await this.ledger.persist();
      return quote;
    } finally {
      this.processing.delete(quoteId);
    }
  }

  /**
   * Process claim_seen quotes, optionally bounded (serverless tick):
   * at most maxQuotes payouts, and no new payout starts after deadlineMs
   * (epoch ms). A payout already running is never interrupted; adapters
   * carry their own short timeouts in serverless mode and park/resume.
   * Returns how many quotes were processed.
   */
  async processPending(opts: { maxQuotes?: number; deadlineMs?: number } = {}): Promise<number> {
    this.sweepExpired();
    // Reconcile every inventory chain against chain before paying (H4);
    // failures are recorded via deficit/lastError paths, not fatal here.
    const modes: [QuoteMode, number][] = [
      ["private-celo", 11142220], ["private-elysium", 99801], ["private-bnb", 97],
    ];
    for (const [mode, chainId] of modes) {
      if (this.#inventoryAdapter(mode)) await this.reconcileInventory(chainId, mode).catch(() => null);
    }
    for (const chainId of Object.keys(this.config.inventoryConfigured).map(Number)) {
      await this.reconcileInventory(chainId, "public").catch(() => null);
    }
    this.ledger.save();
    await this.ledger.persist();
    let processed = 0;
    for (const quote of Object.values(this.ledger.data.quotes)) {
      if (quote.status !== "claim_seen") continue;
      if (opts.maxQuotes !== undefined && processed >= opts.maxQuotes) break;
      if (opts.deadlineMs !== undefined && this.nowFn() >= opts.deadlineMs) break;
      await this.processQuote(quote.id);
      processed += 1;
    }
    return processed;
  }

  // Restart recovery: reconcile `paying` quotes against the chain via the
  // adapter, resume watching `quoted` quotes, process `claim_seen` quotes.
  // A `paying` quote with no tx hash is parked, never repaid automatically.
  async recover(opts: { process?: boolean; maxQuotes?: number; deadlineMs?: number } = {}): Promise<void> {
    for (const quote of Object.values(this.ledger.data.quotes)) {
      if (quote.status === "quoted") {
        this.seiWatcher.watchQuote(quote, (claim) => this.handleClaimSeen(claim));
      } else if (quote.status === "paying") {
        if ((quote.mode ?? "public") === "private-base" && this.privateBaseAdapter) {
          // Intent-without-hash parks like every other mode (H1): the
          // executor reconciles by deterministic nonce + Iris before any
          // re-send, and only then may the quote resume. A recorded hash
          // (or no intent) resumes from persisted stage state.
          const intentStage = quote.cctp?.intent?.stage;
          const intentHash = intentStage === "unshielding" ? quote.cctp?.unshieldTxHash
            : intentStage === "burning" ? quote.cctp?.burnTxHash
            : intentStage === "forwarding" ? quote.cctp?.forwardTxHash
            : "n/a";
          if (intentStage && intentHash === null) {
            quote.needsReconciliation = true;
            quote.lastError = quote.lastError ??
              `Crash after private-Base ${intentStage} intent with no tx hash; parked for nonce/Iris reconciliation, not re-sent.`;
            // Executor reconciliation runs inside execute(); flip to
            // claim_seen ONLY so processPending drives that reconciliation
            // (execute parks again if the nonce outcome is ambiguous).
            quote.status = "claim_seen";
          } else {
            quote.status = "claim_seen";
            quote.needsReconciliation = false;
          }
          this.ledger.save();
        } else if ((quote.mode ?? "public") === "private-elysium" && this.privateElysiumAdapter) {
          // Resumable unless shield intent has no hash (double-pay risk).
          if (quote.elysium?.intent?.stage === "shielding" && !quote.elysium.txs.shield) {
            quote.needsReconciliation = true;
            quote.lastError = quote.lastError ??
              "Crash after Elysium shield intent with no tx hash; manual reconciliation required.";
          } else {
            quote.status = "claim_seen";
            quote.needsReconciliation = false;
          }
          this.ledger.save();
        } else if ((quote.mode ?? "public") === "private-bnb" && this.privateBnbAdapter) {
          // Resumable unless shield intent has no hash (double-pay risk).
          if (quote.bnb?.intent?.stage === "shielding" && !quote.bnb.txs.shield) {
            quote.needsReconciliation = true;
            quote.lastError = quote.lastError ??
              "Crash after Bnb shield intent with no tx hash; manual reconciliation required.";
          } else {
            quote.status = "claim_seen";
            quote.needsReconciliation = false;
          }
          this.ledger.save();
        } else if ((quote.mode ?? "public") === "private-celo" && this.privateCeloAdapter) {
          // Resumable unless shield intent has no hash (double-pay risk).
          if (quote.celo?.intent?.stage === "shielding" && !quote.celo.txs.shield) {
            quote.needsReconciliation = true;
            quote.lastError = quote.lastError ??
              "Crash after Celo shield intent with no tx hash; manual reconciliation required.";
          } else {
            quote.status = "claim_seen";
            quote.needsReconciliation = false;
          }
          this.ledger.save();
        } else if ((quote.mode ?? "public") === "private-stellar" && this.privateStellarAdapter) {
          // Resumable from persisted stage state UNLESS an intent marker has
          // no tx hash at burn/mint/shield: that parks for a human instead
          // of blind-retrying (double-deposit risk at cctp_shield).
          const st = quote.stellar;
          const intentStage = st?.intent?.stage;
          const intentTx = intentStage === "burning" ? st?.txs.burn
            : intentStage === "minting" ? st?.txs.mint
            : intentStage === "shielding" ? st?.txs.cctpShield
            : "n/a";
          if (intentStage && intentTx === null) {
            quote.needsReconciliation = true;
            quote.lastError = quote.lastError ??
              `Crash after ${intentStage} intent with no tx hash; manual reconciliation required.`;
          } else {
            quote.status = "claim_seen";
            quote.needsReconciliation = false;
          }
          this.ledger.save();
        } else if (quote.payoutTxHash && typeof this.payoutAdapter.getTxStatus === "function") {
          let status: string = "pending";
          try {
            status = await this.payoutAdapter.getTxStatus(quote.chainId, quote.payoutTxHash);
          } catch {
            status = "pending";
          }
          if (status === "confirmed") this.#markPaid(quote);
          else if (status === "reverted") {
            this.#transition(quote, "failed");
            quote.lastError = `Payout tx ${quote.payoutTxHash} reverted; funds did not move.`;
            this.#releaseReservation(quote);
          } else {
            quote.needsReconciliation = true;
          }
        } else {
          quote.needsReconciliation = true;
          quote.lastError =
            quote.lastError ??
            "Solver restarted during payout with no tx hash recorded. Manual reconciliation required; not repaid automatically.";
        }
        this.ledger.save();
      }
    }
    this.ledger.save();
    await this.ledger.persist();
    if (opts.process !== false) {
      await this.processPending({ maxQuotes: opts.maxQuotes, deadlineMs: opts.deadlineMs });
    }
  }

  // ------------------------------------------------------------- helpers

  sweepExpired(): void {
    const now = this.nowFn();
    let changed = false;
    for (const quote of Object.values(this.ledger.data.quotes)) {
      if (quote.status === "quoted" && now > Date.parse(quote.expiresAt)) {
        this.#transition(quote, "expired");
        this.#releaseReservation(quote);
        changed = true;
      }
    }
    if (changed) this.ledger.save();
    this.pruneTerminalQuotes();
  }

  #transition(quote: Quote, status: QuoteStatus): void {
    quote.status = status;
    quote.history.push({ status, at: new Date(this.nowFn()).toISOString() });
  }

  #releaseReservation(quote: Quote): void {
    // Legacy public quotes carry no reservation record; they reserved
    // payoutAmount on chainId. Other legacy modes reserved nothing.
    const reservation = quote.reservation
      ?? ((quote.mode ?? "public") === "public"
        ? { chainId: quote.chainId, amount: quote.payoutAmount } : null);
    if (!reservation || quote.reservationReleased) return;
    quote.reservationReleased = true;
    const inventory = this.ledger.ensureInventory(reservation.chainId);
    const payout = BigInt(reservation.amount);
    const reserved = BigInt(inventory.reserved);
    const released = reserved >= payout ? payout : reserved;
    inventory.reserved = (reserved - released).toString();
    inventory.available = (BigInt(inventory.available) + released).toString();
  }

  #markPaid(quote: Quote): void {
    if (quote.status === "paid") return; // inventory moves exactly once
    const reservation = quote.reservation
      ?? ((quote.mode ?? "public") === "public"
        ? { chainId: quote.chainId, amount: quote.payoutAmount } : null);
    if (reservation) {
      const inventory = this.ledger.ensureInventory(reservation.chainId);
      const payout = BigInt(reservation.amount);
      inventory.reserved = (BigInt(inventory.reserved) - payout).toString();
      inventory.paidOut = (BigInt(inventory.paidOut) + payout).toString();
      if (inventory.onChain !== null && inventory.onChain !== undefined) {
        const onChain = BigInt(inventory.onChain) - payout;
        inventory.onChain = (onChain > 0n ? onChain : 0n).toString();
      }
      // Keep the signed reservation record on the paid quote for audit;
      // #releaseReservation is never called after paid.
    }
    quote.needsReconciliation = false;
    quote.lastError = null;
    this.#transition(quote, "paid");
    this.ledger.save();
  }

  startWorker(): void {
    this.seiWatcher.start?.();
    if (!this.config.workerIntervalMs || this.workerTimer) return;
    this.workerTimer = setInterval(() => {
      this.processPending().catch(() => {});
    }, this.config.workerIntervalMs);
    this.workerTimer.unref?.();
  }

  stopWorker(): void {
    if (this.workerTimer) clearInterval(this.workerTimer);
    this.workerTimer = null;
    this.seiWatcher.stop();
  }
}

/**
 * Public view of a quote: everything the receiver needs, nothing internal
 * like the view key reference. `amount` and `batinAddress` are the API
 * contract names; `amountIn` / `batinReceivingAddress` are kept for
 * compatibility with the prototype. `explorerUrl` is the destination chain's
 * explorer base URL; `payoutTxUrl` is the full payout tx link, or null
 * until a payout tx exists.
 */
export function publicQuote(quote: Quote | null): Record<string, unknown> | null {
  if (!quote) return null;
  const { viewKeyRef: _viewKeyRef, idempotencyKey: _idempotencyKey, clientKeyHash: _clientKeyHash, ...rest } = quote;
  const chain = chainById(quote.chainId);
  const mode = quote.mode ?? "public";
  const isStellar = mode === "private-stellar";
  const assetId = quote.assetId ?? 2;
  return {
    ...rest,
    mode,
    assetId,
    destinationBatinAddress: mode === "public" ? null : quote.destinationAddress,
    amount: quote.amountIn,
    asset: assetId === 3 ? "USDG" : assetId === 4 ? "cNGN" : "USDC",
    batinAddress: quote.batinReceivingAddress,
    // Private-Stellar convenience fields for the web adapter (7-dec payout,
    // note commitment, stage) — the full stellar state rides along too.
    payoutAmount7: isStellar ? (quote.stellar?.payoutAmount7 ?? null) : null,
    commitment0: isStellar ? (quote.stellar?.commitment0 ?? null) : null,
    explorerUrl: isStellar
      ? "https://stellar.expert/explorer/testnet"
      : chain ? chain.explorerUrl : null,
    payoutTxUrl: quote.payoutTxHash
      ? isStellar
        ? `https://stellar.expert/explorer/testnet/tx/${quote.payoutTxHash}`
        : chain ? `${chain.explorerUrl}/tx/${quote.payoutTxHash}` : null
      : null,
  };
}
