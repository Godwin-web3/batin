// ============================================================================
// STELLAR ADAPTER — real implementation (testnet, preview flag).
// Balance: archive API + Soroban RPC tail scan on-device (same seed/keys).
// Claim Sei->Stellar: solver private-stellar quote (CCTP, relayer shields,
// separate ASP approves). Send/claim s1: proof on-device, solver stellar-relay
// sponsors XLM fee 0. Shield (Add): seed-derived Stellar deposit account
// submits its own shield, solver ASP approves. Cross-chain sends OUT of
// Stellar to Sei/Base are not a solver service yet and refuse honestly.
//
// Contract notes for whoever implements it for real:
// - Amounts on the Stellar side are bigint base units at 7 decimals for both
//   USDC and XLM (Stellar's native precision; the pool's SACs use it). Sei
//   USDC link amounts are 6-decimal; quotes carry both sides explicitly so
//   the UI never has to guess a conversion. 1 Sei-USDC base unit = 10
//   Stellar-USDC base units, exact, no rounding.
// - The wallet context is opaque to the UI: it carries the user's batin1
//   address plus whatever key material / prover handle the SDK workstream
//   decides the browser needs. The UI only ever passes back what
//   WalletProvider put in. Secrets must never leave the device except as
//   proofs / encrypted notes, same rule as Sei and Base.
// - Cross-chain legs are solver-carried and NOT trustless (CCTP mint lands
//   with the relayer, who then shields; between mint and shield the receiver
//   trusts the relayer). Quotes must therefore carry the exact fee and the
//   UI shows the trust copy before any confirm. An implementation must not
//   weaken that: no quote, no confirm button.
// - Claim execution is split: the UI owns the Sei side (it claims the link
//   privately into the quote's one-time solver Batin address, link secret
//   never leaves the device, exactly like the Base solver flow) and hands
//   the adapter a `claimOnSei` callback. The adapter owns everything after:
//   watching for the claim, the CCTP leg, the Stellar shield, ASP approval,
//   and reporting stages. If `claimOnSei` reports already-claimed /
//   not-found, the adapter must surface that and move nothing.
// - Send-from-Stellar is the mirror: the adapter proves the spend from the
//   Stellar pool on-device and, for cross-chain destinations, carries the
//   CCTP leg to Sei/Base (private: shield into that pool for the batin1
//   address; public: pay the address). A claim link spends into a link note
//   in the Stellar pool and returns the shareable URL; the link format for
//   Stellar-origin links is the SDK workstream's to define, and the claim
//   screen must learn to parse it before links are offered for real.
// - Errors: throw Error with a plain, user-safe sentence (the UI shows
//   `explain(e).message`). Never include secrets, seeds, or link material.
// ============================================================================
import { STELLAR_CONTRACTS, STELLAR_NETWORK, STELLAR_ENABLED, SOLVER_URL } from "../config.ts";
import type { AccountKeys, SolverQuote, BatinStellarWallet } from "@batin/sdk";
// SDK loaded lazily: keeps flag-off bundle light and unit tests runnable
// without the tsconfig @batin/sdk alias.
const sdk = () => import("@batin/sdk");
import * as StellarSdk from "@stellar/stellar-sdk";

/** Assets the Stellar pool holds. Pool asset ids: XLM = 1, USDC = 2 (same numbering as Sei). */
export type StellarAsset = "XLM" | "USDC";
export const STELLAR_ASSET_ID: Record<StellarAsset, 1 | 2> = { XLM: 1, USDC: 2 };
/** Both Stellar assets use 7 decimals (stroops / SAC precision). */
export const STELLAR_DECIMALS = 7;
/** Sei USDC link amounts are 6-decimal base units. */
export const SEI_USDC_DECIMALS = 6;

/** Exact 6dp -> 7dp USDC conversion (multiply by 10). No rounding exists to hide. */
export const usdc6ToStellar7 = (v: bigint): bigint => v * 10n;
/** 7dp -> 6dp, or null when the amount is not representable on Sei (sub-0.000001 remainder). */
export const stellar7ToUsdc6 = (v: bigint): bigint | null => (v % 10n === 0n ? v / 10n : null);

/** Format a Stellar base-unit amount for display (trims to at most `max` fraction digits). */
export function fmtStellar(v: bigint, max = 4): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const unit = 10n ** BigInt(STELLAR_DECIMALS);
  const whole = (abs / unit).toString();
  const frac = (abs % unit).toString().padStart(STELLAR_DECIMALS, "0").slice(0, max).replace(/0+$/, "");
  const grouped = Number(whole).toLocaleString("en-US");
  return `${neg ? "-" : ""}${grouped}${frac ? "." + frac : ""}`;
}

/** Parse a typed Stellar amount into 7dp base units. Throws a user-safe sentence. */
export function parseStellarAmount(s: string, asset: StellarAsset): bigint {
  const t = s.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(t) || t === "" || t === ".") throw new Error("Enter an amount like 1.5");
  const [i, f = ""] = t.split(".");
  if (f.length > STELLAR_DECIMALS) throw new Error(`${asset} has ${STELLAR_DECIMALS} decimal places at most.`);
  const v = BigInt(i || "0") * 10n ** BigInt(STELLAR_DECIMALS) + BigInt((f + "0".repeat(STELLAR_DECIMALS)).slice(0, STELLAR_DECIMALS) || "0");
  if (v <= 0n) throw new Error("Enter an amount above zero.");
  return v;
}

// ------------------------------------------------------------------ addresses
// Pure validation, real even in the stub: the forms use it to catch typos
// before anything is quoted. It checks shape only — a well-shaped address
// can still be the wrong person's, and the copy says so.

/** Stellar account address: G + 55 base32 chars. (Checksum validation is the SDK's job.) */
export const isStellarAddress = (a: string): boolean => /^G[A-Z2-7]{55}$/.test(a.trim());
/** EVM address (Sei / Base public destinations). */
export const isEvmAddress = (a: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(a.trim()) && !/^0x0{40}$/i.test(a.trim());
/** Batin private receive address. Shape only; full decode happens in the SDK. */
export const isBatinAddress = (a: string): boolean => /^batin1[0-9a-z]+$/i.test(a.trim()) && a.trim().length >= 20;

export type StellarDestChain = "stellar" | "sei" | "base";
export type StellarDestination =
  /** Spend into a claim-link note in the Stellar pool; adapter returns the shareable URL. */
  | { kind: "link" }
  /** Land in the recipient's private Batin balance on `chain`. USDC only across chains. */
  | { kind: "private"; chain: StellarDestChain; batinAddress: string }
  /** Leave the pool to a public address on `chain`. Public: recipient and amount visible there. */
  | { kind: "public"; chain: StellarDestChain; address: string };

/** Null when the destination is well-formed for the asset; otherwise a sentence for the form. */
export function stellarDestinationProblem(asset: StellarAsset, dest: StellarDestination): string | null {
  if (dest.kind === "link") return null;
  if (asset === "XLM" && dest.chain !== "stellar") {
    return "XLM can only stay on Stellar. To send to Sei or Base, use USDC.";
  }
  if (dest.kind === "private") {
    if (dest.batinAddress.trim().startsWith("@")) return "@names aren't resolved for Stellar sends yet. Paste their batin1 address instead.";
    if (!isBatinAddress(dest.batinAddress)) return "That doesn't look like a batin1 address. Ask them to share it from their Receive screen.";
    return null;
  }
  if (dest.chain === "stellar") {
    return isStellarAddress(dest.address) ? null : "That doesn't look like a Stellar address. It starts with G and is 56 characters long.";
  }
  return isEvmAddress(dest.address) ? null : `That doesn't look like a ${dest.chain === "sei" ? "Sei" : "Base"} address. It should start with 0x and have 40 characters after it.`;
}

// ------------------------------------------------------------------ contract

/** Opaque to the UI. WalletProvider builds it; the adapter interprets it. */
export interface StellarWalletCtx {
  /** The user's batin1 address (same seed across Sei / Base / Stellar). */
  batinAddress: string;
  /** SDK-owned handle (keys / prover / scan state). The UI never reads this. */
  sdk?: unknown;
}

export interface StellarStatus {
  /** True only when a real SDK + solver are wired and operations can move testnet funds. */
  wired: boolean;
  network: string;
  pool: string;
  /** Plain sentence for the UI when not wired (or degraded). */
  reason?: string;
}

export interface StellarBalance {
  /** Private balances in the Stellar pool, 7dp base units. */
  usdc: bigint;
  xlm: bigint;
  /** Largest single spend per asset (the circuit spends at most two notes). */
  maxSpendable: Record<StellarAsset, bigint>;
  noteCount: Record<StellarAsset, number>;
  /** Notes in the pool at last sync — the anonymity-set size the copy quotes. */
  poolLeaves: number | null;
  syncedAt: string;
}

export type StellarStage =
  | "sync" | "prove" | "submit" | "sei-claim" | "cctp" | "shield" | "approval" | "payout" | "final";
export type StellarStageReporter = (stage: StellarStage, state: "active" | "done" | "error", detail?: string) => void;

/** Quote for claiming a Sei USDC link privately into the Stellar pool. */
export interface StellarClaimQuote {
  id: string;
  /** Link amount, Sei USDC 6dp base units (what the link holds). */
  linkAmount: bigint;
  /** Exact fee, Stellar USDC 7dp base units, taken from the payout. */
  fee: bigint;
  /** What lands in the private Stellar balance, 7dp base units. linkAmount*10 - fee. */
  payoutAmount: bigint;
  /** One-time solver Batin address the UI claims the Sei link into. */
  solverBatinAddress: string;
  /** Commitment the Stellar shield will create, fixed before the burn (hex). */
  commitment: string;
  expiresAt: string;
}

export interface StellarClaimResult {
  status: "paid" | "already-claimed" | "not-found" | "failed" | "expired";
  /** Stellar tx hash of the shield, when it landed. */
  stellarTxHash?: string;
  /** Sei claim tx hash, when the Sei leg landed. */
  seiTxHash?: string;
  quoteId: string;
}

/** Quote for sending out of the private Stellar balance. */
export interface StellarSendQuote {
  id: string;
  asset: StellarAsset;
  /** Amount leaving the Stellar pool, 7dp base units. */
  amount: bigint;
  /** Exact fee in the same asset/units, taken from the amount (0 for in-pool sends). */
  fee: bigint;
  /** What the recipient / link receives, 7dp base units (for Sei/Base USDC, divide by 10 for 6dp). */
  payoutAmount: bigint;
  destination: StellarDestination;
  expiresAt: string;
}

export interface StellarSendResult {
  status: "sent" | "failed" | "expired";
  /** Stellar tx hash of the spend, when it landed. */
  stellarTxHash?: string;
  /** Destination-chain tx hash for cross-chain / public payouts, when there is one. */
  payoutTxHash?: string;
  /** Shareable claim-link URL, for destination.kind === "link". */
  linkUrl?: string;
  quoteId: string;
}

export interface StellarAdapter {
  readonly wired: boolean;
  status(): Promise<StellarStatus>;
  /** Scan the Stellar pool for this wallet. Throws (user-safe sentence) when it cannot. */
  getBalance(ctx: StellarWalletCtx): Promise<StellarBalance>;
  /**
   * Price a private-Stellar claim of a Sei USDC link. Moves nothing.
   * `linkAmount` is 6dp; the quote's payout/fee are 7dp.
   */
  quoteClaimToStellar(input: { ctx: StellarWalletCtx; linkAmount: bigint }): Promise<StellarClaimQuote>;
  /**
   * Execute a quoted claim. The adapter calls `claimOnSei` exactly once with
   * the quote's solver address; the callback claims the link privately on
   * Sei and reports its outcome. Only on "claimed" may the adapter carry
   * the CCTP leg and shield into the Stellar pool for `ctx.batinAddress`.
   */
  executeClaimToStellar(input: {
    ctx: StellarWalletCtx;
    quote: StellarClaimQuote;
    claimOnSei: (solverBatinAddress: string) => Promise<{ status: "claimed" | "already-claimed" | "not-found"; hash?: string }>;
    report?: StellarStageReporter;
  }): Promise<StellarClaimResult>;
  /** Price a send out of the private Stellar balance. Moves nothing. */
  quoteSendFromStellar(input: { ctx: StellarWalletCtx; asset: StellarAsset; amount: bigint; destination: StellarDestination }): Promise<StellarSendQuote>;
  /** Execute a quoted send: prove on-device, submit, carry any cross-chain leg. */
  executeSendFromStellar(input: { ctx: StellarWalletCtx; quote: StellarSendQuote; report?: StellarStageReporter }): Promise<StellarSendResult>;
  /** Claim an s1 Stellar link into own private Stellar balance (sponsored). */
  claimStellarLink(input: { ctx: StellarWalletCtx; linkUrl: string; report?: StellarStageReporter }):
    Promise<{ status: "claimed" | "already-claimed" | "not-found" | "wrong-network"; hash?: string }>;
  /** Seed-derived public Stellar deposit account for Add/shield. */
  depositAccount(ctx: StellarWalletCtx): Promise<StellarDepositAccount>;
  /** Create account (friendbot testnet; sponsor/relayer on mainnet) + USDC
   * trustline BEFORE the address is shown as fundable. Throws plainly. */
  prepareDepositAccount(ctx: StellarWalletCtx): Promise<StellarDepositAccount>;
  /** Shield public USDC/XLM from the deposit account into private balance. */
  shieldFromDeposit(input: { ctx: StellarWalletCtx; asset: StellarAsset; amount: bigint; report?: StellarStageReporter }):
    Promise<{ hash: string; approveHash?: string | null; pending: boolean }>;
}

export interface StellarDepositAccount {
  address: string;
  exists: boolean;
  xlm: bigint; // 7dp
  usdc: bigint; // 7dp, 0 without trustline
  usdcTrustline: boolean;
}

/** Thrown by the stub for every fund-touching operation. Message is UI-ready. */
export class StellarNotWiredError extends Error {
  readonly code = "stellar_not_wired";
  constructor(what: string) {
    super(`${what} isn't connected yet. The Stellar pool is live on testnet, but Batin can't move money there from this app yet — nothing was sent, and nothing was claimed.`);
    this.name = "StellarNotWiredError";
  }
}
export const isStellarNotWired = (e: unknown): boolean =>
  e instanceof StellarNotWiredError || (e as { code?: string } | null)?.code === "stellar_not_wired";

// ------------------------------------------------------------------ real
export interface StellarWalletHandle {
  keys: AccountKeys;
  seed: Uint8Array;
  prover: never;
}
let registered: StellarWalletHandle | null = null;
/** WalletProvider registers on unlock, clears on lock. Keys never leave device. */
export function registerStellarWallet(h: StellarWalletHandle | null): void { registered = h; }

function handle(ctx: StellarWalletCtx): StellarWalletHandle {
  const h = (ctx.sdk as StellarWalletHandle | undefined) ?? registered;
  if (!h) throw new Error("Unlock your wallet first, then try Stellar again. Nothing was sent.");
  return h;
}

let relayInfoCache: { relayer: string; aspPoster?: string; pool: string } | null = null;
async function relayInfo(): Promise<{ relayer: string; aspPoster?: string; pool: string }> {
  if (relayInfoCache) return relayInfoCache;
  if (!SOLVER_URL) throw new Error("The Stellar sponsor isn't configured in this build. Nothing was sent.");
  const r = await fetch(`${SOLVER_URL}/stellar-relay/info`, { cache: "no-store" }).catch(() => null);
  const body = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok || typeof body.relayer !== "string")
    throw new Error("The Stellar sponsor is unavailable right now. Your private Stellar balance is safe; nothing was sent. Try again shortly.");
  if (body.pool && body.pool !== STELLAR_CONTRACTS.pool)
    throw new Error("The Stellar sponsor is pointing at a different pool. Nothing was sent.");
  relayInfoCache = body;
  return body;
}

async function sponsoredSubmit(txJson: unknown): Promise<{ hash: string; ledger?: number | null }> {
  const r = await fetch(`${SOLVER_URL}/stellar-relay/transact`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(txJson),
  }).catch(() => null);
  const body = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok || typeof body.hash !== "string") {
    const m = body?.error?.message ?? body?.error;
    throw new Error(typeof m === "string" && m ? m : "The Stellar sponsor refused the transaction. Nothing left your private Stellar balance.");
  }
  return body;
}

async function stellarWallet(ctx: StellarWalletCtx, withSponsor = true): Promise<BatinStellarWallet> {
  const h = handle(ctx);
  let viewSource: string | undefined;
  if (withSponsor) { try { viewSource = (await relayInfo()).relayer; } catch { /* balance still readable */ } }
  const { BatinStellarWallet } = await sdk();
  return new BatinStellarWallet(h.keys, {
    prover: h.prover,
    archiveUrl: "/api/stellar-events/v1",
    viewSource,
    submitter: sponsoredSubmit,
  });
}

const solverQuotes = new Map<string, SolverQuote>();
const sendQuotes = new Map<string, StellarSendQuote>();

function maxSpendable(notes: readonly { spent: boolean; kind: string; note: { tokenId: bigint; amount: bigint } }[], tokenId: bigint): { max: bigint; count: number } {
  const amounts = notes.filter((n) => !n.spent && n.kind === "note" && n.note.tokenId === tokenId && n.note.amount > 0n)
    .map((n) => n.note.amount).sort((a, b) => (a > b ? -1 : 1));
  return { max: (amounts[0] ?? 0n) + (amounts[1] ?? 0n), count: amounts.length };
}

const HORIZON = "https://horizon-testnet.stellar.org";
async function depositState(ctx: StellarWalletCtx): Promise<{ kp: { publicKey(): string }; acct: StellarDepositAccount }> {
  const h = handle(ctx);
  const kp = (await sdk()).deriveStellarDepositKeypair(h.seed);
  const address = kp.publicKey();
  const r = await fetch(`${HORIZON}/accounts/${address}`, { cache: "no-store" }).catch(() => null);
  if (!r?.ok) return { kp, acct: { address, exists: false, xlm: 0n, usdc: 0n, usdcTrustline: false } };
  const body = await r.json().catch(() => ({}));
  let xlm = 0n, usdc = 0n, trust = false;
  for (const b of body.balances ?? []) {
    const [bi, bf = ""] = String(b.balance ?? "0").split(".");
    const amt = BigInt(bi || "0") * 10_000_000n + BigInt((bf + "0000000").slice(0, 7) || "0");
    if (b.asset_type === "native") xlm = amt;
    if (b.asset_code === "USDC" && b.asset_issuer === "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5") { usdc = amt; trust = true; }
  }
  return { kp, acct: { address, exists: true, xlm, usdc, usdcTrustline: trust } };
}

/** Friendbot-fund (testnet) + USDC trustline for the deposit account, as needed. */
async function ensureDepositReady(ctx: StellarWalletCtx, needUsdcTrustline: boolean) {
  let { kp, acct } = await depositState(ctx);
  if (!acct.exists) {
    await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(acct.address)}`).catch(() => null);
    ({ kp, acct } = await depositState(ctx));
    if (!acct.exists) throw new Error("Couldn't create your Stellar deposit account on testnet (friendbot didn't answer). Nothing was sent; try again shortly.");
  }
  if (needUsdcTrustline && !acct.usdcTrustline) {
    const server = new StellarSdk.Horizon.Server(HORIZON);
    const account = await server.loadAccount(acct.address);
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE, networkPassphrase: StellarSdk.Networks.TESTNET,
    }).addOperation(StellarSdk.Operation.changeTrust({
      asset: new StellarSdk.Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"),
    })).setTimeout(120).build();
    tx.sign(kp as never);
    await server.submitTransaction(tx);
    ({ kp, acct } = await depositState(ctx));
  }
  return { kp, acct };
}

export const realStellarAdapter: StellarAdapter = {
  wired: STELLAR_ENABLED,
  async status() {
    if (!STELLAR_ENABLED) return { wired: false, network: STELLAR_NETWORK.name, pool: STELLAR_CONTRACTS.pool, reason: "Stellar is off in this build." };
    try {
      const info = await relayInfo();
      return { wired: true, network: STELLAR_NETWORK.name, pool: info.pool };
    } catch (e) {
      return { wired: true, network: STELLAR_NETWORK.name, pool: STELLAR_CONTRACTS.pool, reason: (e as Error).message };
    }
  },
  async getBalance(ctx) {
    const w = await stellarWallet(ctx);
    const st = await w.sync();
    const usdc = maxSpendable(st.notes, 2n);
    const xlm = maxSpendable(st.notes, 1n);
    return {
      usdc: w.balance(2n), xlm: w.balance(1n),
      maxSpendable: { USDC: usdc.max, XLM: xlm.max },
      noteCount: { USDC: usdc.count, XLM: xlm.count },
      poolLeaves: st.leaves.length,
      syncedAt: new Date().toISOString(),
    };
  },
  async quoteClaimToStellar({ ctx, linkAmount }) {
    if (!SOLVER_URL) throw new Error("Claiming privately on Stellar isn't configured in this build. Nothing was claimed.");
    const solver = new (await sdk()).SolverClient(SOLVER_URL);
    const q = await solver.createPrivateStellarQuote({ batinAddress: ctx.batinAddress, amount: linkAmount });
    solverQuotes.set(q.id, q);
    const payout = q.payoutAmount7 ?? q.payoutAmount * 10n;
    return {
      id: q.id, linkAmount, fee: linkAmount * 10n - payout, payoutAmount: payout,
      solverBatinAddress: q.batinAddress, commitment: q.commitment0 ?? "",
      expiresAt: q.expiresAt,
    };
  },
  async executeClaimToStellar({ quote, claimOnSei, report }) {
    if (!SOLVER_URL) throw new Error("Claiming privately on Stellar isn't configured. Nothing was claimed.");
    report?.("sei-claim", "active");
    const claimed = await claimOnSei(quote.solverBatinAddress);
    if (claimed.status !== "claimed") {
      report?.("sei-claim", "error");
      return { status: claimed.status, quoteId: quote.id };
    }
    report?.("sei-claim", "done");
    report?.("cctp", "active");
    const solver = new (await sdk()).SolverClient(SOLVER_URL);
    const stageMap: Record<string, StellarStage> = {
      quoted: "cctp", unshielding: "cctp", unshielded: "cctp", burning: "cctp", burned: "cctp",
      attested: "cctp", minting: "cctp", minted: "shield", shielding: "shield",
      shielded: "approval", approving: "approval", approved: "final",
    };
    let lastStage: StellarStage = "cctp";
    const final = await solver.pollQuote(quote.id, {
      timeoutMs: 15 * 60_000,
      onUpdate: (q) => {
        const st = q.stellar ? stageMap[q.stellar.stage] : undefined;
        if (st && st !== lastStage) { report?.(lastStage, "done"); lastStage = st; report?.(st, "active"); }
      },
    });
    if (final.status === "paid") {
      report?.(lastStage, "done"); report?.("final", "done");
      return { status: "paid", quoteId: quote.id, seiTxHash: claimed.hash, stellarTxHash: final.stellar?.txs.cctpShield ?? undefined };
    }
    report?.(lastStage, "error");
    return { status: final.status === "expired" ? "expired" : "failed", quoteId: quote.id, seiTxHash: claimed.hash };
  },
  async quoteSendFromStellar({ ctx, asset, amount, destination }) {
    const problem = stellarDestinationProblem(asset, destination);
    if (problem) throw new Error(problem);
    if (destination.kind !== "link" && destination.chain !== "stellar") {
      throw new Error(`Sending from Stellar to ${destination.chain === "sei" ? "Sei" : "Base"} isn't connected yet — that cross-chain leg has no solver service. Nothing was sent. You can send within Stellar (link, private balance, or public Stellar address), or claim a Sei link privately on Stellar.`);
    }
    // Balance check against a fresh scan; fee 0 (sponsor pays XLM on testnet).
    const bal = await realStellarAdapter.getBalance(ctx);
    if (amount > bal.maxSpendable[asset])
      throw new Error(`You can send up to ${fmtStellar(bal.maxSpendable[asset])} ${asset} in one payment (one payment spends at most two notes).`);
    const quote: StellarSendQuote = {
      id: `stellar-send-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      asset, amount, fee: 0n, payoutAmount: amount, destination,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    };
    sendQuotes.set(quote.id, quote);
    return quote;
  },
  async executeSendFromStellar({ ctx, quote, report }) {
    if (!sendQuotes.has(quote.id)) throw new Error("That quote isn't from this session. Get a fresh quote; nothing was sent.");
    if (Date.parse(quote.expiresAt) <= Date.now()) return { status: "expired", quoteId: quote.id };
    const info = await relayInfo();
    const w = await stellarWallet(ctx);
    report?.("sync", "active"); await w.sync(); report?.("sync", "done");
    report?.("prove", "active");
    const tokenId = BigInt(STELLAR_ASSET_ID[quote.asset]);
    const d = quote.destination;
    let hash: string; let linkUrl: string | undefined;
    try {
      if (d.kind === "link") {
        const r = await w.createClaimLink(tokenId, quote.amount, {
          origin: typeof location !== "undefined" ? location.origin : undefined, relayer: info.relayer,
        });
        hash = r.hash; linkUrl = r.url;
      } else if (d.kind === "private") {
        hash = (await w.transfer(tokenId, quote.amount, d.batinAddress, { relayer: info.relayer })).hash;
      } else {
        hash = (await w.unshield(tokenId, quote.amount, d.address, { fee: 0n, relayer: info.relayer })).hash;
      }
    } catch (e) {
      report?.("prove", "error");
      throw e;
    }
    report?.("prove", "done"); report?.("submit", "done"); report?.("final", "done");
    sendQuotes.delete(quote.id);
    return { status: "sent", stellarTxHash: hash, linkUrl, quoteId: quote.id };
  },
  async claimStellarLink({ ctx, linkUrl, report }) {
    const info = await relayInfo();
    const w = await stellarWallet(ctx);
    report?.("sync", "active");
    const r = await w.claim(linkUrl, { relayer: info.relayer });
    report?.("final", r.status === "claimed" ? "done" : "error");
    return r.status === "claimed" ? { status: "claimed", hash: r.hash } : { status: r.status };
  },
  async depositAccount(ctx) {
    return (await depositState(ctx)).acct;
  },
  async prepareDepositAccount(ctx) {
    // Testnet: friendbot creates + funds, user seed signs trustline.
    // Mainnet: sponsor/relayer must create account + trustline (no friendbot).
    return (await ensureDepositReady(ctx, true)).acct;
  },
  async shieldFromDeposit({ ctx, asset, amount, report }) {
    report?.("sync", "active");
    const { kp, acct } = await ensureDepositReady(ctx, asset === "USDC");
    const have = asset === "USDC" ? acct.usdc : acct.xlm;
    if (amount > have)
      throw new Error(`Your Stellar deposit account holds ${fmtStellar(have)} ${asset}. Send ${asset} on Stellar testnet to ${acct.address} first${asset === "USDC" ? " (Circle faucet, Stellar testnet)" : ""}, then shield. Nothing was sent.`);
    const h = handle(ctx);
    const { BatinStellarWallet } = await sdk();
    const w = new BatinStellarWallet(h.keys, {
      prover: h.prover, archiveUrl: "/api/stellar-events/v1", viewSource: acct.address,
    });
    await w.sync(); report?.("sync", "done");
    report?.("prove", "active");
    const r = await w.shield(BigInt(STELLAR_ASSET_ID[asset]), amount, { signer: kp as never });
    report?.("prove", "done"); report?.("submit", "done");
    if (r.depositId === null || !SOLVER_URL) return { hash: r.hash, pending: true };
    report?.("approval", "active");
    const resp = await fetch(`${SOLVER_URL}/stellar-relay/approve`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: r.depositId.toString(), commitments: r.commitments.map(String) }),
    }).catch(() => null);
    const body = resp ? await resp.json().catch(() => ({})) : {};
    if (!resp?.ok) {
      const m = body?.error?.message ?? body?.error;
      throw new Error(`Your deposit landed on Stellar but approval didn't go through${typeof m === "string" ? `: ${m}` : ""}. It is pending, not lost; only your deposit account can refund it. Deposit ${r.depositId}.`);
    }
    report?.("approval", "done"); report?.("final", "done");
    return { hash: r.hash, approveHash: body.hash ?? null, pending: false };
  },
};

/** Kept for tests / flag-off builds: refuses honestly, never fakes. */
export const stubStellarAdapter: StellarAdapter = {
  wired: false,
  async status() {
    return {
      wired: false,
      network: STELLAR_NETWORK.name,
      pool: STELLAR_CONTRACTS.pool,
      reason: "Stellar is off in this build (NEXT_PUBLIC_STELLAR_ENABLED is not set).",
    };
  },
  async getBalance() { throw new StellarNotWiredError("Reading your private Stellar balance"); },
  async quoteClaimToStellar() { throw new StellarNotWiredError("Claiming privately on Stellar"); },
  async executeClaimToStellar() { throw new StellarNotWiredError("Claiming privately on Stellar"); },
  async quoteSendFromStellar() { throw new StellarNotWiredError("Sending from your private Stellar balance"); },
  async executeSendFromStellar() { throw new StellarNotWiredError("Sending from your private Stellar balance"); },
  async claimStellarLink() { throw new StellarNotWiredError("Claiming a Stellar link"); },
  async depositAccount() { throw new StellarNotWiredError("Adding funds on Stellar"); },
  async prepareDepositAccount() { throw new StellarNotWiredError("Adding funds on Stellar"); },
  async shieldFromDeposit() { throw new StellarNotWiredError("Adding funds on Stellar"); },
};

/** The one swap point: screens only ever talk to this. */
export function getStellarAdapter(): StellarAdapter {
  return STELLAR_ENABLED ? realStellarAdapter : stubStellarAdapter;
}
