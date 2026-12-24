// Pool relay sponsor + ASP approver (testnet prototype). Sponsor and ASP
// poster are SEPARATE keys (relayPrivateKey vs aspPrivateKey): the sponsor
// holds only a gas float, the ASP key only approves legacy-pool deposits.
//
// Base Sepolia is a full origin pool, not just a claim destination: a private
// Base balance is useless if sending from it needs Base ETH the holder never
// had. So the solver sponsors submission of proved transactions the holder
// proves on their device naming relayer = solver address, and this endpoint
// submits that exact proved transaction to the pool, paying the gas.
// Unnoticeable-gas model (sdk gas-policy): private sends/claims are free
// for the receiver; cash-out pays the quoted network fee in the shielded
// stablecoin. Sponsored shapes (relayer = solver):
//   extAmount == 0  private transfer / claim-link creation / claim, fee 0
//                   exactly; recipient must be the zero address (nothing
//                   leaves the pool), receiver gets the exact amount
//   extAmount < 0   stablecoin unshield to a valid non-zero recipient, fee
//                   0..quoted network fee for the asset (cap in gas-policy)
// Shields (extAmount > 0, deposits) are NEVER sponsored: depositing needs the
// depositor's own wallet (they are moving public USDC in), and sponsoring
// them would let anyone drain the gas float with self-deposits. Recipient,
// amount and fee are bound in the proof, so the sponsor cannot redirect
// anything; it learns recipient/amount/timing for unshields, like any relayer.
// The call is simulated first so a doomed proof costs no gas. Self-submit
// with your own gas remains possible for anyone who has it. Rate limited by
// the server.
//
// The same class also ASP-approves deposits on its pool: the ASP poster is
// the solver wallet, so a depositor re-supplies the deposit id + its two
// commitments and approveDeposit() runs the exact gate the Sei web route
// runs (deposit PENDING + commitments hash match, re-checked on-chain by
// BatinPool.approve). Already-approved is reported, not an error, so clients
// can retry safely.
//
// One instance per pool. Defaults are Base Sepolia; pass {chain, pool,
// rpcUrl, label} for another testnet pool (Elysium, see below). Testnet only.

import {
  createPublicClient, createWalletClient, defineChain, http,
  type Chain, type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, ELYSIUM_TESTNET_DEPLOYMENT, BNB_TESTNET_DEPLOYMENT, CELO_SEPOLIA_DEPLOYMENT, callArgs, poolAbiFor, poolFunctionName, provedTxFromJSON,
  UNSHIELD_NETWORK_FEE, sponsoredFeeProblem,
  type ProvedTx,
} from "../../sdk/src/index.ts";
import { parseAbi, parseAbiItem, isAddress } from "viem";
import { SolverError } from "./errors.ts";
import { approveDeposits, type ApprovalItem } from "./aspApprove.ts";
import { readLeafFeeWei, transactValue } from "./leafFee.ts";

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS_RE = /^0x0{40}$/i;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

/** Elysium testnet pool (second relay instance, enabled by ELYSIUM_RELAY=1). */
export const ELYSIUM_CHAIN_ID = 99801;
export const ELYSIUM_POOL = ELYSIUM_TESTNET_DEPLOYMENT.pool;
export const ELYSIUM_LEGACY_POOL = "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex;
export const ELYSIUM_RPC_URL = "https://testnet-rpc.elysium.kinetiq.xyz";
export const elysiumChain: Chain = defineChain({
  id: ELYSIUM_CHAIN_ID,
  name: "Elysium testnet",
  // Placeholder for viem's chain shape; the symbol/decimals are never read by
  // the relay (gas is estimated and paid in the chain's native token by RPC).
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [ELYSIUM_RPC_URL] } },
  testnet: true,
});

/** BNB Smart Chain testnet pool (relay instance, enabled by BNB_RELAY=1). */
export const BNB_CHAIN_ID = 97;
export const BNB_POOL = BNB_TESTNET_DEPLOYMENT.pool;
export const BNB_LEGACY_POOL = "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex;
export const BNB_RPC_URL = "https://bsc-testnet-rpc.publicnode.com";
export const bnbChain: Chain = defineChain({
  id: BNB_CHAIN_ID,
  name: "BNB Smart Chain testnet",
  nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: { default: { http: [BNB_RPC_URL] } },
  testnet: true,
});

/** Celo Sepolia testnet pool (relay instance, enabled by CELO_RELAY=1). */
export const CELO_CHAIN_ID = 11142220;
export const CELO_POOL = CELO_SEPOLIA_DEPLOYMENT.pool;
export const CELO_LEGACY_POOL = "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45" as Hex;
export const CELO_RPC_URL = "https://forno.celo-sepolia.celo-testnet.org";
export const celoChain: Chain = defineChain({
  id: CELO_CHAIN_ID,
  name: "Celo Sepolia testnet",
  nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
  rpcUrls: { default: { http: [CELO_RPC_URL] } },
  blockExplorers: { default: { name: "Celo Sepolia Blockscout", url: "https://celo-sepolia.blockscout.com" } },
  testnet: true,
});

/** Robinhood Chain testnet pool (relay instance, ROBINHOOD_RELAY=1).
 *  Gen-3 depth-27 multi-asset pool, instant shield, NO ASP poster.
 *  Dollar asset is MockUSDG (asset id 3), not USDC; native ETH is asset 1.
 *  deployments/robinhood-testnet.json (deployed 2026-12-21). */
export const ROBINHOOD_CHAIN_ID = 46630;
export const ROBINHOOD_POOL = "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex;
export const ROBINHOOD_MOCK_USDG = "0x6A57A748771f2d499E4B499B51075feB382218A2" as Hex;
export const ROBINHOOD_RPC_URL = "https://rpc.testnet.chain.robinhood.com";
export const robinhoodChain: Chain = defineChain({
  id: ROBINHOOD_CHAIN_ID,
  name: "Robinhood Chain testnet",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [ROBINHOOD_RPC_URL] } },
  blockExplorers: { default: { name: "Robinhood Chain testnet explorer", url: "https://explorer.testnet.chain.robinhood.com" } },
  testnet: true,
});

/**
 * Pure gate: is this proved tx sponsorable for `relayer`? Private sends
 * and claims (extAmount == 0, zero recipient) at fee 0 exactly — free for
 * the receiver, exact amount — and stablecoin unshields (extAmount < 0,
 * non-zero recipient) carrying at most the quoted network fee for their
 * asset (sdk gas-policy caps), naming the solver as relayer. Never
 * shields. Which stablecoin leaves does not change the sponsor's risk,
 * so USDC/USD G/cNGN unshields are all sponsorable.
 */
export function checkBaseSponsored(tx: ProvedTx, relayer: string): void {
  if (tx.extAmount > 0n) {
    throw new SolverError(
      "SHIELD_NOT_SPONSORED",
      "Shields (deposits) are never sponsored; only private sends and stablecoin withdrawals are.",
      422,
    );
  }
  // Private sends carry publicAssetId 0 (ASSET_NONE — nothing public moves;
  // SDK planPay/planClaim). Unshields name the public asset leaving:
  // a stablecoin (2 USDC, 3 USDG, 4 cNGN).
  if (tx.extAmount === 0n) {
    if (tx.publicAssetId !== 0n) {
      throw new SolverError("NOT_PRIVATE_SEND", "Private sends (extAmount 0) must carry publicAssetId 0.", 422);
    }
  } else if (tx.publicAssetId !== 2n && tx.publicAssetId !== 3n && tx.publicAssetId !== 4n) {
    throw new SolverError("NOT_STABLECOIN", "Only stablecoin withdrawals are sponsored.", 422);
  }
  const feeProblem = sponsoredFeeProblem(tx.extAmount, tx.publicAssetId, tx.fee);
  if (feeProblem) throw new SolverError(feeProblem.code, feeProblem.message, 422);
  const recipient = tx.ext?.recipient ?? "";
  if (tx.extAmount === 0n) {
    if (!ZERO_ADDRESS_RE.test(recipient)) {
      throw new SolverError("BAD_RECIPIENT", "Private sends (extAmount 0) must name the zero address as recipient.", 422);
    }
  } else if (!EVM_ADDRESS_RE.test(recipient) || ZERO_ADDRESS_RE.test(recipient) || !isAddress(recipient, { strict: true })) {
    throw new SolverError("BAD_RECIPIENT", "Recipient must be a non-zero address.", 422);
  }
  if ((tx.ext?.relayer ?? "").toLowerCase() !== relayer.toLowerCase()) {
    throw new SolverError("WRONG_RELAYER", "This proof names a different relayer.", 422);
  }
}

/** Back-compat alias: the gate used to cover unshields only; it now also
 *  covers private sends (extAmount == 0). Same function, wider gate. */
export const checkBaseUnshield = checkBaseSponsored;

/**
 * Validates an ASP-approve request: id is a numeric string, commitments are
 * exactly two 32-byte hex strings (leaf order, as in the DepositPending
 * event). Throws SolverError (422) on anything else, before any RPC.
 */
export function parseApproveDepositInput(id: unknown, commitments: unknown): ApprovalItem {
  if (typeof id !== "string" || !/^[0-9]+$/.test(id) || BigInt(id) >= 2n ** 256n) {
    throw new SolverError("BAD_DEPOSIT_ID", "Deposit id must be a numeric string.", 422);
  }
  if (
    !Array.isArray(commitments) || commitments.length !== 2 ||
    !commitments.every((c) => typeof c === "string" && BYTES32_RE.test(c))
  ) {
    throw new SolverError(
      "BAD_COMMITMENTS",
      "Commitments must be two 32-byte hex strings (0x + 64 hex chars), in leaf order.",
      422,
    );
  }
  return { id: BigInt(id), c0: commitments[0] as Hex, c1: commitments[1] as Hex };
}

export interface BaseRelayOptions {
  /** @deprecated Legacy single key for both roles. Prefer relayPrivateKey + aspPrivateKey. */
  evmPrivateKey?: string;
  /** Relay sponsor key: sponsored transact + gas drip. Gas float only. Never logged. */
  relayPrivateKey?: string;
  /** ASP poster key: legacy-pool approve() only. Omit on gen-3 (no ASP).
   *  Immutable poster on deployed legacy pools = old solver address. Never logged. */
  aspPrivateKey?: string;
  /** Pool chain. Default: Base Sepolia. */
  chain?: Chain;
  /** BatinPool address on that chain. Default: Base Sepolia deployment. */
  pool?: Hex;
  /** RPC URL. Default: the chain's default RPC. */
  rpcUrl?: string;
  /** Legacy alias for rpcUrl (Base Sepolia wiring). */
  baseRpcUrl?: string;
  /** Human label for info()/errors. Default: the chain name. */
  label?: string;
  /** Injectable for tests. Defaults to the real ASP approval helper. */
  approveDeposits?: typeof approveDeposits;
  /** Public token (USDC/MockUSDC) a deposit account must hold to earn a gas drip. */
  token?: Hex;
  /** Native-token drip for one approve+shield. Default 0.001. */
  dripWei?: bigint;
  /** Pool ABI generation. 3 = multi-asset instant-shield (no ASP/pending);
   *  default: 3 for Base Sepolia (2026-12-21 redeploy), 1 elsewhere. */
  generation?: 1 | 2 | 3;
  /** Public asset id info() advertises (2 USDC default, 3 USDG on Robinhood). */
  publicAssetId?: number;
  /** Human asset name for info()/gas errors (e.g. "MockUSDG"). */
  assetLabel?: string;
  /** Durable sponsor budget (audit medium): reserve before a sponsored
   *  send/drip, release only if it definitely never happened. Serverless
   *  wires CAS state; absent = per-instance counters (standalone). */
  budgetStore?: {
    reserve(requests: { key: string; maxCount: number; windowMs: number; maxWei?: string; holdWei?: string }[]): Promise<boolean>;
    release(requests: { key: string; maxCount: number; windowMs: number; maxWei?: string; holdWei?: string }[]): Promise<void>;
  } | null;
}

const ERC20_BALANCE = parseAbi(["function balanceOf(address) view returns (uint256)"]);
export const GAS_DRIP_MIN_TOKEN = 500_000n; // 0.5 USDC, mirrors the Sei sponsor
export const GAS_DRIP_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** Pure gate for a deposit-gas drip. Throws SolverError with a plain code. */
export function checkGasDrip(input: {
  address: unknown; tokenBalance: bigint; nativeBalance: bigint; dripWei: bigint;
  lastDripAt: number | undefined; now: number; assetLabel?: string;
}): Hex {
  const { address, tokenBalance, nativeBalance, dripWei, lastDripAt, now } = input;
  if (typeof address !== "string" || !EVM_ADDRESS_RE.test(address) || ZERO_ADDRESS_RE.test(address)) {
    throw new SolverError("BAD_ADDRESS", "Send a valid deposit address.", 422);
  }
  if (tokenBalance < GAS_DRIP_MIN_TOKEN) {
    throw new SolverError("NO_DEPOSIT", `That address holds less than 0.5 ${input.assetLabel ?? "USDC"}, so there is nothing to shield yet.`, 422);
  }
  if (nativeBalance >= dripWei) {
    throw new SolverError("HAS_GAS", "That address already has gas for the deposit.", 200);
  }
  if (lastDripAt !== undefined && now - lastDripAt < GAS_DRIP_COOLDOWN_MS) {
    throw new SolverError("RATE_LIMITED", "This address already had sponsored deposit gas today.", 429);
  }
  return address as Hex;
}

export class BaseRelay {
  readonly relayer: Hex;
  readonly pool: Hex;
  readonly chainId: number;
  readonly label: string;
  #account: ReturnType<typeof privateKeyToAccount>;
  #aspPrivateKey: Hex | null;
  readonly aspPoster: Hex | null;
  #chain: Chain;
  #rpcUrl: string;
  #approve: typeof approveDeposits;
  #token: Hex;
  #dripWei: bigint;
  readonly generation: 1 | 2 | 3;
  readonly publicAssetId: number;
  readonly assetLabel: string;
  #drips = new Map<string, number>();
  // Sponsor abuse bounds (mirror the Sei web relay): a valid dummy private
  // transfer costs the sponsor gas, so sponsored sends get a daily cap and
  // in-flight nullifiers are refused before any gas is spent. Gas drips get
  // a global daily cap on top of the per-address cooldown.
  #inFlight = new Set<string>();
  #sponsoredDay = "";
  #sponsoredToday = 0;
  #dripDay = "";
  #dripsToday = 0;
  #budgetStore: BaseRelayOptions["budgetStore"];
  static MAX_SPONSORED_PER_DAY = 200;
  static MAX_DRIPS_PER_DAY = 25;

  constructor(opts: BaseRelayOptions) {
    const relayKey = (opts.relayPrivateKey ?? opts.evmPrivateKey) as Hex | undefined;
    if (!relayKey) throw new Error("BaseRelay needs relayPrivateKey (or legacy evmPrivateKey).");
    this.#account = privateKeyToAccount(relayKey);
    const aspKey = (opts.aspPrivateKey ?? opts.evmPrivateKey ?? null) as Hex | null;
    this.#aspPrivateKey = aspKey;
    this.aspPoster = aspKey ? privateKeyToAccount(aspKey).address : null;
    this.relayer = this.#account.address;
    this.#chain = opts.chain ?? BASE_SEPOLIA;
    this.chainId = this.#chain.id;
    this.pool = opts.pool ?? BASE_SEPOLIA_DEPLOYMENT.pool;
    if (!EVM_ADDRESS_RE.test(this.pool)) throw new Error(`invalid pool address: ${this.pool}`);
    this.label = opts.label ?? this.#chain.name;
    this.#rpcUrl = opts.rpcUrl || opts.baseRpcUrl || this.#chain.rpcUrls.default.http[0];
    this.#approve = opts.approveDeposits ?? approveDeposits;
    this.#token = opts.token ?? (this.chainId === ELYSIUM_CHAIN_ID
      ? ELYSIUM_TESTNET_DEPLOYMENT.usdc
      : this.chainId === BNB_CHAIN_ID ? BNB_TESTNET_DEPLOYMENT.usdc
      : this.chainId === CELO_CHAIN_ID ? CELO_SEPOLIA_DEPLOYMENT.usdc
      : this.chainId === ROBINHOOD_CHAIN_ID ? ROBINHOOD_MOCK_USDG : BASE_SEPOLIA_DEPLOYMENT.usdc);
    this.#dripWei = opts.dripWei ?? 10n ** 15n; // 0.001 native: approve+shield with headroom
    this.generation = opts.generation ?? (this.chainId === 84532 || this.chainId === ROBINHOOD_CHAIN_ID || this.chainId === ELYSIUM_CHAIN_ID || this.chainId === BNB_CHAIN_ID || this.chainId === CELO_CHAIN_ID ? 3 : 1);
    this.publicAssetId = opts.publicAssetId ?? (this.chainId === ROBINHOOD_CHAIN_ID ? 3 : 2);
    this.#budgetStore = opts.budgetStore ?? null;
    this.assetLabel = opts.assetLabel ?? ({ 2: "USDC", 3: "USDG", 4: "cNGN" } as Record<number, string>)[this.publicAssetId] ?? "stablecoin";
  }

  info() {
    return {
      relayer: this.relayer,
      // Gen-3 pools need no ASP; Elysium/BNB/Celo still publish the poster
      // because legacy-pool pending deposits are approved by it.
      aspPoster: this.generation === 3 && this.chainId !== ELYSIUM_CHAIN_ID && this.chainId !== BNB_CHAIN_ID && this.chainId !== CELO_CHAIN_ID ? null : this.aspPoster,
      chainId: this.chainId,
      pool: this.pool,
      label: this.label,
      // Send/claim fee is 0 (free for the receiver); withdrawal pays the
      // quoted network fee per asset, which is also the sponsor cap.
      fee: "0",
      fees: {
        send: "0",
        claim: "0",
        withdraw: Object.fromEntries(
          Object.entries(UNSHIELD_NETWORK_FEE).map(([k, v]) => [k, v.toString()]),
        ),
      },
      minUnshieldFee: Object.fromEntries(
        Object.entries(UNSHIELD_NETWORK_FEE).map(([k, v]) => [k, v.toString()]),
      ),
      publicAssetId: this.publicAssetId,
      token: this.#token,
      generation: this.generation,
      instantShield: this.generation === 3,
      // Abuse caps on the free paths: fee-0 sends/claims are sponsor-paid,
      // so they share a daily budget per relay (plus the server's per-IP
      // rate limit); withdrawal/checkout/cross-chain fees fund the gas.
      sponsorBudget: {
        maxSponsoredPerDay: BaseRelay.MAX_SPONSORED_PER_DAY,
        maxGasDripsPerDay: BaseRelay.MAX_DRIPS_PER_DAY,
      },
      testnetOnly: true,
      capabilities: {
        privateSend: true, // extAmount == 0: transfer / claim-link / claim
        unshield: true, // extAmount < 0: stablecoin withdrawal
        aspApprove: this.generation !== 3, // gen-3 pools shield instantly, no ASP
        shield: false, // the shield tx itself is submitted by the depositor
        depositGas: true, // POST gas: tiny native drip so a deposit account can shield
      },
      note:
        `Batin sponsors ${this.label} gas on testnet: private sends and claims (extAmount 0) are fee 0, ` +
        `exact amount, free for the receiver; ${this.assetLabel} withdrawals (extAmount < 0) pay the quoted ` +
        `network fee in the stablecoin (see fees.withdraw), naming the solver as relayer. ` +
        (this.generation === 3
          ? "Shields are instant on this pool: no ASP approval exists or is needed. "
          : "Pending deposits are ASP-approved via POST approve. ") +
        "Shields are never sponsored. The proof binds recipient and amount.",
    };
  }

  /** Simulate, then submit. Returns the tx hash; the caller waits for the receipt. */
  async transact(body: unknown): Promise<{ hash: Hex }> {
    let tx: ProvedTx;
    try {
      tx = provedTxFromJSON(body);
    } catch {
      throw new SolverError("BAD_TX", "That is not a proved Batin transaction.", 422);
    }
    checkBaseSponsored(tx, this.relayer);
    const day = new Date().toISOString().slice(0, 10);
    if (this.#sponsoredDay !== day) { this.#sponsoredDay = day; this.#sponsoredToday = 0; }
    if (this.#sponsoredToday >= BaseRelay.MAX_SPONSORED_PER_DAY)
      throw new SolverError("SPONSOR_BUDGET", "Today's sponsored transfers are used up. Self-submit with your own gas, or try tomorrow.", 429);
    const nfs = tx.nullifiers.map((n) => n.toString());
    if (nfs.some((n) => this.#inFlight.has(n)))
      throw new SolverError("NULLIFIER_IN_FLIGHT", "That transaction is already being submitted.", 409);
    nfs.forEach((n) => this.#inFlight.add(n));
    this.#sponsoredToday++;
    const budgetReq = [{
      key: `relay-sponsored:${this.chainId}`, maxCount: BaseRelay.MAX_SPONSORED_PER_DAY,
      windowMs: 86_400_000,
    }];
    try {
      if (this.#budgetStore && !(await this.#budgetStore.reserve(budgetReq))) {
        throw new SolverError("SPONSOR_BUDGET", "Today's sponsored transfers are used up. Self-submit with your own gas, or try tomorrow.", 429);
      }
      return await this.#transactInner(tx);
    } catch (e) {
      this.#sponsoredToday--; // never landed: give the slot back
      if (this.#budgetStore && !(e instanceof SolverError && e.code === "SPONSOR_BUDGET")) {
        await this.#budgetStore.release(budgetReq).catch(() => {});
      }
      throw e;
    } finally {
      nfs.forEach((n) => this.#inFlight.delete(n));
    }
  }

  async #transactInner(tx: ProvedTx): Promise<{ hash: Hex }> {
    const pub = createPublicClient({
      chain: this.#chain, transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    }) as PublicClient;
    // transact inserts leaves and charges the pool leaf fee as msg.value;
    // emergencyExit inserts none and must send 0. The sponsor fronts it.
    const value = transactValue(poolFunctionName(tx), await readLeafFeeWei(pub, this.pool));
    let request: unknown;
    try {
      ({ request } = await pub.simulateContract({
        address: this.pool, abi: poolAbiFor(tx, this.generation), functionName: poolFunctionName(tx),
        args: callArgs(tx) as any, account: this.#account, value,
      }));
    } catch (e: any) {
      throw new SolverError("SIMULATION_FAILED", `The ${this.label} pool would reject this transaction: ${String(e?.shortMessage ?? e?.message ?? e).slice(0, 200)}`, 422);
    }
    const wallet = createWalletClient({
      account: this.#account, chain: this.#chain,
      transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    });
    const hash = await wallet.writeContract({ ...(request as any), account: this.#account, chain: this.#chain });
    return { hash };
  }

  /**
   * Tiny native-token drip so a seed-derived deposit account holding public
   * USDC can pay its own approve+shield gas (the Sei sponsor pattern, per
   * chain). The depositor still submits the shield — only they can refund —
   * Batin only tops up gas. Gated on actually holding >= 0.5 USDC, one drip
   * per address per day, relayer float reserve kept. Testnet only.
   */
  async gas(address: unknown): Promise<{ code: string; hash?: Hex }> {
    if (typeof address !== "string" || !EVM_ADDRESS_RE.test(address)) {
      throw new SolverError("BAD_ADDRESS", "Send a valid deposit address.", 422);
    }
    const pub = createPublicClient({
      chain: this.#chain, transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    }) as PublicClient;
    const [tokenBalance, nativeBalance, mine, leafFeeWei] = await Promise.all([
      pub.readContract({ address: this.#token, abi: ERC20_BALANCE, functionName: "balanceOf", args: [address as Hex] }) as Promise<bigint>,
      pub.getBalance({ address: address as Hex }),
      pub.getBalance({ address: this.relayer }),
      // The deposit account's shield must also carry the pool leaf fee, so
      // the drip covers approve+shield gas AND the fee (0 on current pools).
      readLeafFeeWei(pub, this.pool),
    ]);
    const dripWei = this.#dripWei + leafFeeWei;
    let to: Hex;
    try {
      to = checkGasDrip({
        address, tokenBalance, nativeBalance, dripWei,
        lastDripAt: this.#drips.get(address.toLowerCase()), now: Date.now(), assetLabel: this.assetLabel,
      });
    } catch (e) {
      if (e instanceof SolverError && e.code === "HAS_GAS") return { code: "HasGas" };
      throw e;
    }
    if (mine < dripWei * 5n) {
      throw new SolverError("SPONSOR_EMPTY", `The ${this.label} gas sponsor is low right now.`, 503);
    }
    const day = new Date().toISOString().slice(0, 10);
    if (this.#dripDay !== day) { this.#dripDay = day; this.#dripsToday = 0; }
    if (this.#dripsToday >= BaseRelay.MAX_DRIPS_PER_DAY)
      throw new SolverError("SPONSOR_BUDGET", "Today's sponsored deposit gas is used up.", 429);
    // Reserve synchronously BEFORE the send: parallel requests for one
    // address used to all pass the cooldown check and each get a drip.
    this.#drips.set(to.toLowerCase(), Date.now());
    this.#dripsToday++;
    const budgetReq = [
      { key: `relay-drip:${this.chainId}`, maxCount: BaseRelay.MAX_DRIPS_PER_DAY, windowMs: 86_400_000, holdWei: dripWei.toString() },
      { key: `relay-drip-addr:${this.chainId}:${to.toLowerCase()}`, maxCount: 1, windowMs: 86_400_000 },
    ];
    try {
      if (this.#budgetStore && !(await this.#budgetStore.reserve(budgetReq))) {
        throw new SolverError("SPONSOR_BUDGET", "Today's sponsored deposit gas is used up (or this address already had a drip today).", 429);
      }
      const wallet = createWalletClient({
        account: this.#account, chain: this.#chain,
        transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
      });
      const hash = await wallet.sendTransaction({ account: this.#account, chain: this.#chain, to, value: this.#dripWei });
      return { code: "Sent", hash };
    } catch (e) {
      this.#drips.delete(to.toLowerCase());
      this.#dripsToday--;
      if (this.#budgetStore && !(e instanceof SolverError && e.code === "SPONSOR_BUDGET")) {
        await this.#budgetStore.release(budgetReq).catch(() => {});
      }
      throw e;
    }
  }

  /** Finds a pending deposit's commitments from its DepositPending event,
   *  scanning backwards in bounded windows (RPC log caps vary by chain). */
  async #lookupPending(id: unknown): Promise<ApprovalItem> {
    if (typeof id !== "string" || !/^[0-9]+$/.test(id)) {
      throw new SolverError("BAD_DEPOSIT_ID", "Deposit id must be a numeric string.", 422);
    }
    const pub = createPublicClient({
      chain: this.#chain, transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    }) as PublicClient;
    const ev = parseAbiItem(
      "event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)",
    );
    const head = await pub.getBlockNumber();
    const WINDOW = 50_000n;
    for (let to = head; to >= 0n; to -= WINDOW) {
      const from = to >= WINDOW ? to - WINDOW + 1n : 0n;
      try {
        const logs = await pub.getLogs({
          address: this.pool, event: ev, args: { id: BigInt(id) }, fromBlock: from, toBlock: to,
        });
        const log = logs[logs.length - 1] as any;
        if (log?.args?.commitment0 && log?.args?.commitment1) {
          return { id: BigInt(id), c0: log.args.commitment0 as Hex, c1: log.args.commitment1 as Hex };
        }
      } catch { /* window too wide for this RPC: shrink below */ 
        for (let t2 = to; t2 >= from; t2 -= 2_000n) {
          const f2 = t2 >= from + 1_999n ? t2 - 1_999n : from;
          const logs = await pub.getLogs({
            address: this.pool, event: ev, args: { id: BigInt(id) }, fromBlock: f2, toBlock: t2,
          }).catch(() => []);
          const log = logs[logs.length - 1] as any;
          if (log?.args?.commitment0 && log?.args?.commitment1) {
            return { id: BigInt(id), c0: log.args.commitment0 as Hex, c1: log.args.commitment1 as Hex };
          }
          if (f2 === from) break;
        }
      }
      if (from === 0n) break;
      // A pending deposit a client is recovering is recent; cap the scan
      // at ~40 windows so a bogus id cannot make the solver scan forever.
      if (head - to > WINDOW * 40n) break;
    }
    throw new SolverError("DEPOSIT_NOT_FOUND", `No DepositPending event found for deposit ${id} on ${this.label}.`, 404);
  }

  /**
   * ASP-approves one pending deposit on this relay's pool. `id` is the
   * numeric-string deposit id, `commitments` its two 32-byte commitments in
   * leaf order (both re-supplied by the depositor; the stored hash is checked
   * before sending and again on-chain). Idempotent: an already-approved
   * deposit returns { hash: null, alreadyApproved: true } instead of an
   * error, so clients may retry freely.
   */
  async approveDeposit(
    id: unknown,
    commitments: unknown,
  ): Promise<{ hash: Hex | null; alreadyApproved: boolean; id: string; instantShield?: boolean; aspRequired?: boolean }> {
    if (this.generation === 3) {
      // Instant-shield pool: leaves inserted in the shield tx, nothing to
      // approve and no ASP poster. Idempotent success, explicitly reported
      // as instant/no-ASP so clients do not wait for an approval stage.
      return { hash: null, alreadyApproved: true, id: String(id), instantShield: true, aspRequired: false };
    }
    // Recovery path: a client that was killed/tab-switched mid-shield may
    // only know the deposit id. Commitments are public in the
    // DepositPending event, so look them up on-chain instead of stranding
    // the deposit pending. The hash gate in approveDeposits still applies.
    const item = commitments === undefined || commitments === null
      ? await this.#lookupPending(id)
      : parseApproveDepositInput(id, commitments);
    console.log(`approveDeposit ${this.label} chain=${this.chainId} pool=${this.pool} id=${item.id} state=${await this.#depositState(item.id)} rpc=${new URL(this.#rpcUrl).host}`);
    try {
      return await this.#approveOnce(item);
    } catch (e: any) {
      // A lagging RPC node can report a just-mined deposit as already
      // approved while it is still Pending. Verify on-chain; if still
      // Pending, retry once instead of returning a false success that
      // would strand the deposit (observed on BNB testnet public RPC).
      if (/^AlreadyApproved:/.test(String(e?.message ?? e)) && await this.#depositState(item.id) === 1) {
        await new Promise((r) => setTimeout(r, 3000));
        return this.#approveOnce(item);
      }
      throw e;
    }
  }

  /** Approve a pending deposit on the LEGACY depth-20 pool (Elysium/BNB
   *  pre-2026-12-24). The live pool shields instantly; old escrow/vault
   *  sweeps still land pending there and need the ASP poster. */
  async approveLegacyDeposit(id: unknown, commitments: unknown): Promise<{ hash: Hex | null; alreadyApproved: boolean; id: string }> {
    const legacyPool = this.chainId === ELYSIUM_CHAIN_ID ? ELYSIUM_LEGACY_POOL
      : this.chainId === BNB_CHAIN_ID ? BNB_LEGACY_POOL
      : this.chainId === CELO_CHAIN_ID ? CELO_LEGACY_POOL : null;
    if (!legacyPool) return this.approveDeposit(id, commitments);
    if (!this.#aspPrivateKey) throw new SolverError("ASP_NOT_CONFIGURED", `No ASP poster key configured for ${this.label}.`, 503);
    const item = parseApproveDepositInput(id, commitments);
    try {
      const hash = await this.#approve({
        pool: legacyPool, privateKey: this.#aspPrivateKey, items: [item],
        rpcUrl: this.#rpcUrl, chain: this.#chain, chainId: this.chainId,
      });
      return { hash, alreadyApproved: false, id: item.id.toString() };
    } catch (e: any) {
      if (/^AlreadyApproved:/.test(String(e?.message ?? e)))
        return { hash: null, alreadyApproved: true, id: item.id.toString() };
      throw e;
    }
  }

  async #depositState(id: bigint): Promise<number | null> {
    try {
      const pub = createPublicClient({
        chain: this.#chain, transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
      }) as PublicClient;
      const d = await pub.readContract({
        address: this.pool,
        abi: parseAbi(["function deposits(uint256) view returns (bytes32,address,uint8,uint8,uint80)"]),
        functionName: "deposits", args: [id],
      }) as any;
      return Number(d[3]);
    } catch { return null; }
  }

  async #approveOnce(
    item: ApprovalItem,
  ): Promise<{ hash: Hex | null; alreadyApproved: boolean; id: string }> {
    try {
      if (!this.#aspPrivateKey) {
        throw new SolverError("ASP_NOT_CONFIGURED", `No ASP poster key configured for ${this.label}; set SOLVER_ASP_KEY_FILE.`, 503);
      }
      const hash = await this.#approve({
        pool: this.pool,
        privateKey: this.#aspPrivateKey,
        items: [item],
        rpcUrl: this.#rpcUrl,
        chain: this.#chain,
        chainId: this.chainId,
      });
      return { hash, alreadyApproved: false, id: item.id.toString() };
    } catch (e: any) {
      const message = String(e?.message ?? e);
      // approveDeposits gates on checkApproval() before sending; its
      // AlreadyApproved verdict is the idempotent-retry case, not a failure.
      if (/^AlreadyApproved:/.test(message)) {
        // Verify: a lagging/forked RPC read must not strand a Pending
        // deposit behind a false success. Outer caller retries once.
        if (await this.#depositState(item.id) === 1) throw e;
        return { hash: null, alreadyApproved: true, id: item.id.toString() };
      }
      if (/^NotPending:/.test(message)) {
        throw new SolverError("DEPOSIT_NOT_PENDING", message.replace(/^NotPending:\s*/, ""), 422);
      }
      if (/^CommitmentsMismatch:/.test(message)) {
        throw new SolverError("COMMITMENTS_MISMATCH", message.replace(/^CommitmentsMismatch:\s*/, ""), 422);
      }
      throw new SolverError(
        "ASP_APPROVE_FAILED",
        `ASP approval failed on ${this.label}: ${message.slice(0, 200)}`,
        502,
      );
    }
  }
}
