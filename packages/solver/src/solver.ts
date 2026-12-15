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

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { CHAINS, chainById, type ChainConfig } from "./chains.ts";
import { Ledger } from "./ledger.ts";
import { SolverError } from "./errors.ts";
import type { SolverConfig } from "./config.ts";
import type {
  CctpState,
  ChainInfo,
  ClaimSeenEvent,
  PayoutAdapter,
  PrivateBaseAdapter,
  Quote,
  QuoteMode,
  QuoteStatus,
  SeiWatcher,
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
    chainId: q.chainId,
    destinationAddress: q.destinationAddress,
    amountIn: q.amountIn,
    fee: q.fee,
    payoutAmount: q.payoutAmount,
    batinReceivingAddress: q.batinReceivingAddress,
    expiresAt: q.expiresAt,
  });
}

export interface SolverOptions {
  config: SolverConfig;
  payoutAdapter: PayoutAdapter;
  seiWatcher: SeiWatcher;
  /** CCTP private-Base leg. Absent = private-base quotes are refused. */
  privateBaseAdapter?: PrivateBaseAdapter | null;
  nowFn?: () => number;
  /** Shared ledger instance (the Sei watcher persists its cursor/seen notes in the same file). */
  ledger?: Ledger;
}

export class Solver {
  config: SolverConfig;
  payoutAdapter: PayoutAdapter;
  seiWatcher: SeiWatcher;
  privateBaseAdapter: PrivateBaseAdapter | null;
  nowFn: () => number;
  ledger: Ledger;
  processing: Set<string>;
  workerTimer: ReturnType<typeof setInterval> | null;

  constructor({ config, payoutAdapter, seiWatcher, privateBaseAdapter = null, nowFn = () => Date.now(), ledger }: SolverOptions) {
    if (!config.hmacSecret) throw new Error("Solver needs config.hmacSecret (SOLVER_HMAC_SECRET).");
    this.config = config;
    this.payoutAdapter = payoutAdapter;
    this.seiWatcher = seiWatcher;
    this.privateBaseAdapter = privateBaseAdapter;
    this.nowFn = nowFn;
    this.ledger = ledger ?? new Ledger(config.ledgerPath, config.inventory);
    this.processing = new Set(); // quote ids currently being paid
    this.workerTimer = null;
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
      };
    });
  }

  // ------------------------------------------------------------- quotes

  async createQuote(input: {
    chainId: number;
    destinationAddress?: string;
    amount: string;
    mode?: QuoteMode;
    /** Private-base mode: receiver batin1 address (no EVM address needed). */
    batinAddress?: string;
  }): Promise<Quote> {
    this.sweepExpired();
    const { chainId, amount } = input;
    const mode: QuoteMode = input.mode ?? "public";
    if (mode !== "public" && mode !== "private-base") {
      throw new SolverError("BAD_MODE", `Unknown quote mode: ${String(input.mode)}`);
    }
    const destinationAddress = mode === "private-base" ? input.batinAddress : input.destinationAddress;

    const chain = chainById(chainId);
    if (!chain) throw new SolverError("UNKNOWN_CHAIN", `Unknown destination chain: ${chainId}`);
    if (mode === "private-base") {
      if (chain.chainId !== 84532) {
        throw new SolverError("PRIVATE_BASE_UNSUPPORTED", "Private claiming is only available on Base Sepolia for now.");
      }
      if (!this.privateBaseAdapter) {
        throw new SolverError("PRIVATE_BASE_DISABLED", "Private Base claiming is not enabled on this solver.", 503);
      }
      if (typeof destinationAddress !== "string" || !destinationAddress.startsWith("batin1")) {
        throw new SolverError("BAD_ADDRESS", "Private Base claiming needs the receiver's batin1 address.");
      }
    } else {
      if (!this.chainEnabled(chain)) {
        throw new SolverError(
          "CHAIN_DISABLED",
          `${chain.name} is not enabled yet. It turns on when the solver holds USDC inventory there.`,
        );
      }
      if (typeof destinationAddress !== "string" || !EVM_ADDRESS_RE.test(destinationAddress)) {
        throw new SolverError("BAD_ADDRESS", "Destination address must be a valid EVM address (0x + 40 hex characters).");
      }
    }
    if (typeof amount !== "string" || !AMOUNT_RE.test(amount)) {
      throw new SolverError("BAD_AMOUNT", "Amount must be an integer string in USDC base units (6 decimals).");
    }
    const amountIn = BigInt(amount);
    if (amountIn < BigInt(this.config.minClaim)) {
      throw new SolverError("BELOW_MINIMUM", `Minimum claim is ${this.config.minClaim} USDC base units.`);
    }
    if (amountIn > BigInt(this.config.maxClaim)) {
      throw new SolverError("ABOVE_MAXIMUM", `Maximum claim is ${this.config.maxClaim} USDC base units.`);
    }
    const quoteId = randomUUID();
    const receiving = await this.seiWatcher.createReceivingAddress({
      quoteId,
      amountIn: amountIn.toString(),
      chainId: chain.chainId,
    });

    // Public mode keeps the inventory fee (0.5% / minimum). Private-base charges only the
    // actual Circle forwarding cost, quoted by the CCTP adapter and capped there; the
    // payout comes from the claim itself via CCTP, so no inventory is reserved.
    let fee: bigint;
    let payoutAmount: bigint;
    if (mode === "private-base") {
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
      const inventory = this.ledger.ensureInventory(chain.chainId);
      if (BigInt(inventory.available) < payoutAmount) {
        throw new SolverError(
          "INSUFFICIENT_INVENTORY",
          `The solver does not currently hold enough USDC on ${chain.name} for this claim.`,
          503,
        );
      }
    }

    const now = this.nowFn();
    const quote: Quote = {
      id: quoteId,
      status: "quoted",
      mode,
      chainId: chain.chainId,
      chainName: chain.name,
      destinationAddress: mode === "private-base"
        ? (destinationAddress as string)
        : (destinationAddress as string).toLowerCase(),
      cctp: mode === "private-base"
        ? {
            stage: "quoted", unshieldTxHash: null, burnTxHash: null, forwardTxHash: null,
            selfRelayed: false, depositId: null, commitments: null, feePaid: null,
          }
        : null,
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

    // Reserve inventory (public mode only), then persist quote + reservation together.
    if (mode === "public") {
      const inventory = this.ledger.ensureInventory(chain.chainId);
      inventory.available = (BigInt(inventory.available) - payoutAmount).toString();
      inventory.reserved = (BigInt(inventory.reserved) + payoutAmount).toString();
    }
    this.ledger.data.quotes[quote.id] = quote;
    this.ledger.save();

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
      throw new SolverError("QUOTE_EXPIRED", "This quote expired before the Sei claim arrived.", 410);
    }
    if (amount !== undefined && String(amount) !== quote.amountIn) {
      this.#transition(quote, "failed");
      quote.lastError = `Sei claim amount ${amount} does not match quoted amount ${quote.amountIn}.`;
      this.#releaseReservation(quote);
      this.ledger.save();
      throw new SolverError("CLAIM_AMOUNT_MISMATCH", quote.lastError, 409);
    }
    // USDC in the Batin pool is asset/token id 2 (SDK ASSET_USDC). The mock
    // watcher reports the string "USDC"; the real watcher reports "2".
    if (
      tokenId !== undefined &&
      String(tokenId) !== "USDC" &&
      String(tokenId) !== String(this.config.seiUsdcTokenId ?? "2")
    ) {
      this.#transition(quote, "failed");
      quote.lastError = `Sei claim token ${tokenId} is not USDC.`;
      this.#releaseReservation(quote);
      this.ledger.save();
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

    // Fire and forget: the worker also sweeps claim_seen quotes, and
    // processQuote is guarded against concurrent runs for the same quote.
    this.processQuote(quote.id).catch(() => {});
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
        return quote;
      }

      this.#transition(quote, "paying");
      quote.payoutAttempts += 1;
      this.ledger.save();

      try {
        if ((quote.mode ?? "public") === "private-base") {
          if (!this.privateBaseAdapter) {
            throw new Error("private-base quote but no CCTP adapter configured; refusing to pay");
          }
          const { txHash } = await this.privateBaseAdapter.execute(quote, (patch: Partial<CctpState>) => {
            quote.cctp = { ...(quote.cctp as CctpState), ...patch };
            if (patch.forwardTxHash) quote.payoutTxHash = patch.forwardTxHash;
            this.ledger.save();
          });
          quote.payoutTxHash = txHash;
          this.#markPaid(quote);
          return quote;
        }
        const { txHash } = await this.payoutAdapter.pay({
          chainId: quote.chainId,
          to: quote.destinationAddress,
          amount: quote.payoutAmount,
          idempotencyKey: quote.id,
          onBroadcast: (hash) => {
            quote.payoutTxHash = hash;
            this.ledger.save();
          },
        });
        quote.payoutTxHash = txHash;
        this.#markPaid(quote);
      } catch (err) {
        const e = err as Error & { definiteFailure?: boolean };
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
      return quote;
    } finally {
      this.processing.delete(quoteId);
    }
  }

  async processPending(): Promise<void> {
    this.sweepExpired();
    for (const quote of Object.values(this.ledger.data.quotes)) {
      if (quote.status === "claim_seen") await this.processQuote(quote.id);
    }
  }

  // Restart recovery: reconcile `paying` quotes against the chain via the
  // adapter, resume watching `quoted` quotes, process `claim_seen` quotes.
  // A `paying` quote with no tx hash is parked, never repaid automatically.
  async recover(): Promise<void> {
    for (const quote of Object.values(this.ledger.data.quotes)) {
      if (quote.status === "quoted") {
        this.seiWatcher.watchQuote(quote, (claim) => this.handleClaimSeen(claim));
      } else if (quote.status === "paying") {
        if ((quote.mode ?? "public") === "private-base" && this.privateBaseAdapter) {
          // CCTP leg is resumable from persisted stage state; never re-burns.
          quote.status = "claim_seen";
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
    await this.processPending();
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
  }

  #transition(quote: Quote, status: QuoteStatus): void {
    quote.status = status;
    quote.history.push({ status, at: new Date(this.nowFn()).toISOString() });
  }

  #releaseReservation(quote: Quote): void {
    if ((quote.mode ?? "public") === "private-base") return; // nothing was reserved
    const inventory = this.ledger.ensureInventory(quote.chainId);
    const payout = BigInt(quote.payoutAmount);
    const reserved = BigInt(inventory.reserved);
    const released = reserved >= payout ? payout : reserved;
    inventory.reserved = (reserved - released).toString();
    inventory.available = (BigInt(inventory.available) + released).toString();
  }

  #markPaid(quote: Quote): void {
    if (quote.status === "paid") return; // inventory moves exactly once
    if ((quote.mode ?? "public") !== "private-base") {
      const inventory = this.ledger.ensureInventory(quote.chainId);
      const payout = BigInt(quote.payoutAmount);
      inventory.reserved = (BigInt(inventory.reserved) - payout).toString();
      inventory.paidOut = (BigInt(inventory.paidOut) + payout).toString();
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
  const { viewKeyRef: _viewKeyRef, ...rest } = quote;
  const chain = chainById(quote.chainId);
  return {
    ...rest,
    mode: quote.mode ?? "public",
    destinationBatinAddress: (quote.mode ?? "public") === "private-base" ? quote.destinationAddress : null,
    amount: quote.amountIn,
    asset: "USDC",
    batinAddress: quote.batinReceivingAddress,
    explorerUrl: chain ? chain.explorerUrl : null,
    payoutTxUrl:
      quote.payoutTxHash && chain ? `${chain.explorerUrl}/tx/${quote.payoutTxHash}` : null,
  };
}
