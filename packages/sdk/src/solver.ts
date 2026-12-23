// Cross-chain claim solver client (testnet prototype).
//
// How it fits the existing claim machinery: a claim link is a note in the Sei
// pool. The normal claim (BatinWallet.claim / planClaim) spends that note into
// a new note for your own Batin address. Claiming through the solver is the
// same spend with a different output address: the solver's one-time Batin
// receiving address for the quote. The proof is built and submitted exactly
// like a normal claim, the link secret stays on this device, and the solver
// never sees it. The solver watches its one-time address, sees the note land,
// and pays USDC to the destination address on the other chain.
//
// Trust, stated plainly: in v1 Batin runs the solver. Once the claim lands on
// Sei, the receiver trusts the solver to pay out on the destination chain.
// There is no on-chain refund if it does not. This is not trustless.
import { parseAbiItem, parseEventLogs, type Hex, type PublicClient } from "viem";
import { ASSET_NONE, ASSET_USDC } from "./constants.ts";
import { decodeAddress, type AccountKeys, type Address } from "./keys.ts";
import { linkCommitment, linkKeys, linkNote, parseLink, type Link } from "./link.ts";
import { nullifier } from "./poseidon.ts";
import { findLeaf } from "./scan.ts";
import { isKnownRoot, isSpent } from "./chain.ts";
import { buildTx, proveTx, ZERO_ADDRESS, type TxPlan } from "./tx.ts";
import { dummyInput } from "./joinsplit.ts";
import type { BatinWallet, Submitter } from "./client.ts";

/** USDC has 6 decimals on Sei and on every solver destination chain in v1. */
export const SOLVER_USDC_DECIMALS = 6;

/** The smallest fetch shape this client needs, so tests can inject a mock. */
export type SolverFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export class SolverError extends Error {
  /** Machine-readable code from the solver, or one of ours (see below). */
  code?: string;
  /** HTTP status, when the solver answered with an error. */
  status?: number;
  /** Last quote seen, set when polling times out. */
  quote?: SolverQuote;
  constructor(msg: string, opts: { code?: string; status?: number; quote?: SolverQuote } = {}) {
    super(msg);
    this.name = "SolverError";
    this.code = opts.code;
    this.status = opts.status;
    this.quote = opts.quote;
  }
}

/** One destination chain the solver can pay out on. Amounts are USDC base units. */
export interface SolverChain {
  chainId: number;
  name: string;
  asset: string;
  usdcAddress: string;
  explorerUrl: string;
  enabled: boolean;
  available: boolean;
  inventoryAvailable: bigint;
  inventoryReserved: bigint;
  minClaim: bigint;
  maxClaim: bigint;
  feeBps: number;
  feeMin: bigint;
  /** Private claiming into this chain's Batin pool via CCTP (Base Sepolia). No inventory needed. */
  privateBaseAvailable: boolean;
  /** Private claiming into the Stellar testnet Batin pool via CCTP (solver-level, not per EVM chain). */
  privateStellarAvailable?: boolean;
  /** Private claiming into the Elysium testnet pool via solver inventory (MockUSDC, no CCTP). */
  privateElysiumAvailable?: boolean;
  /** Private claiming into the BNB testnet pool via solver inventory (MockUSDC, no CCTP). */
  privateBnbAvailable?: boolean;
  /** Private claiming into the Celo Sepolia pool via solver inventory (real testnet USDC). */
  privateCeloAvailable?: boolean;
}

export type SolverQuoteStatus = "quoted" | "claim_seen" | "paying" | "paid" | "failed" | "expired";

/** "public": payout to an EVM address from solver inventory. "private-base": CCTP burn on Sei,
 *  wrapper mints + shields into the Base Batin pool for the receiver's batin1 address.
 *  "private-stellar": CCTP burn on Sei, mint to the solver relayer on Stellar,
 *  cctp_shield + ASP approve into the Stellar pool for the receiver's batin1
 *  address (chainId 0; amounts: fee/payoutAmount 6-dec, payoutAmount7 7-dec). */
export type SolverQuoteMode = "public" | "private-base" | "private-stellar" | "private-elysium" | "private-bnb" | "private-celo";

/** CCTP leg stage for private-base quotes, in order. */
export type SolverCctpStage = "quoted" | "unshielding" | "unshielded" | "burning" | "burned" | "forwarded" | "approved";

export interface SolverCctpState {
  stage: SolverCctpStage;
  unshieldTxHash: string | null;
  burnTxHash: string | null;
  forwardTxHash: string | null;
  selfRelayed: boolean;
  depositId: string | null;
  feePaid: bigint | null;
}

/** CCTP leg stage for private-stellar quotes, in order. */
export type SolverStellarStage =
  | "quoted" | "unshielding" | "unshielded" | "burning" | "burned" | "attested"
  | "minting" | "minted" | "shielding" | "shielded" | "approving" | "approved";

export interface SolverStellarState {
  stage: SolverStellarStage;
  poolId: string;
  relayer: string;
  /** CCTP fee priced at quote time (6-dec), service fee, and the burn maxFee. */
  cctpFee: bigint;
  serviceFee: bigint;
  maxFee: bigint;
  payoutAmount7: bigint;
  commitment0: string;
  commitment1: string;
  txs: {
    unshield: string | null; burn: string | null; mint: string | null;
    cctpShield: string | null; aspApprove: string | null;
  };
  depositId: string | null;
  feeExecuted: bigint | null;
}

export type SolverElysiumStage = "quoted" | "minting" | "minted" | "shielding" | "shielded" | "approving" | "approved";
export interface SolverElysiumState {
  stage: SolverElysiumStage;
  depositId: string | null;
  txs: { mint: string | null; shield: string | null; aspApprove: string | null };
}
export type SolverBnbStage = SolverElysiumStage;
export type SolverBnbState = SolverElysiumState;
export type SolverCeloStage = SolverElysiumStage;
export type SolverCeloState = SolverElysiumState;

/** A signed quote from the solver. Amounts are USDC base units (6 decimals,
 *  except payoutAmount7 which is 7-decimal Stellar pool units). */
export interface SolverQuote {
  id: string;
  status: SolverQuoteStatus;
  /** Asset the quote is denominated in: 2n USDC, 3n USDG, 4n cNGN. Part of
   *  the solver's signed quote fields. Absent on pre-assetId quotes, which
   *  parse as USDC. Amounts below are base units of this asset. */
  assetId: bigint;
  mode: SolverQuoteMode;
  chainId: number;
  /** Public mode: destination EVM address. Private-base: receiver batin1 address. */
  destinationAddress: string;
  /** Private-base only: the receiver batin1 address (same as destinationAddress). */
  destinationBatinAddress: string | null;
  /** Private-base only: CCTP leg progress. */
  cctp: SolverCctpState | null;
  /** Private-stellar only: CCTP leg progress. */
  stellar: SolverStellarState | null;
  /** Private-elysium only: inventory-shield leg progress. */
  elysium: SolverElysiumState | null;
  /** Private-bnb only: inventory-shield leg progress. */
  bnb: SolverBnbState | null;
  /** Private-celo only: inventory-shield leg progress. */
  celo: SolverCeloState | null;
  /** Private-stellar only: payout in 7-decimal Stellar pool units. */
  payoutAmount7: bigint | null;
  /** Private-stellar only: note commitment fixed at quote time (rides in the CCTP hook). */
  commitment0: string | null;
  /** Trust disclosure the UI must show before confirming (private-stellar). */
  trustDisclosure: string | null;
  /** What the receiver claims on Sei (the full link amount). */
  amount: bigint;
  /** What the solver keeps. */
  fee: bigint;
  /** What lands at destinationAddress on the destination chain. */
  payoutAmount: bigint;
  /** The solver's one-time Batin receiving address for this quote (batin1...). */
  batinAddress: string;
  expiresAt: string;
  createdAt: string;
  payoutTxHash: string | null;
  explorerUrl: string | null;
  /** True only after payout evidence was checked on-chain by this client
   *  (verifySolverPayoutEvidence via pollQuote verifyPayout). Solver-reported
   *  "paid" alone leaves this false: UI must label it unverified. */
  payoutEvidenceVerified?: boolean;
  /** The quote exactly as the solver sent it, including its signature if any.
   *  Keep it: it is the receiver's evidence of the terms they accepted. */
  raw: Record<string, unknown>;
}

const QUOTE_STATUSES: readonly string[] = ["quoted", "claim_seen", "paying", "paid", "failed", "expired"];

/** Statuses after which polling stops: the money arrived, or it never will. */
export const SOLVER_TERMINAL_STATUSES: readonly SolverQuoteStatus[] = ["paid", "failed", "expired"];

// ------------------------------------------------------------------ parsing
function bad(what: string): SolverError {
  return new SolverError(`The solver sent back something this app does not understand (${what}).`, { code: "bad_response" });
}

/** Base-unit amounts arrive as decimal strings. Never accept a float for money. */
function amountOf(v: unknown, field: string): bigint {
  if (typeof v === "string" && /^\d+$/.test(v)) return BigInt(v);
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  throw bad(field);
}

function chainOf(j: any): SolverChain {
  if (!j || typeof j !== "object") throw bad("chain");
  if (!Number.isInteger(j.chainId) || j.chainId <= 0) throw bad("chainId");
  if (typeof j.name !== "string" || !j.name) throw bad("name");
  return {
    chainId: j.chainId,
    name: j.name,
    asset: typeof j.asset === "string" ? j.asset : "USDC",
    usdcAddress: typeof j.usdcAddress === "string" ? j.usdcAddress : "",
    explorerUrl: typeof j.explorerUrl === "string" ? j.explorerUrl : "",
    enabled: j.enabled === true,
    available: j.available === true,
    inventoryAvailable: amountOf(j.inventoryAvailable ?? "0", "inventoryAvailable"),
    inventoryReserved: amountOf(j.inventoryReserved ?? "0", "inventoryReserved"),
    minClaim: amountOf(j.minClaim ?? "0", "minClaim"),
    maxClaim: amountOf(j.maxClaim ?? "0", "maxClaim"),
    feeBps: Number.isInteger(j.feeBps) ? j.feeBps : 0,
    feeMin: amountOf(j.feeMin ?? "0", "feeMin"),
    privateBaseAvailable: j.privateBaseAvailable === true,
    privateStellarAvailable: j.privateStellarAvailable === true,
    privateElysiumAvailable: j.privateElysiumAvailable === true,
    privateBnbAvailable: j.privateBnbAvailable === true,
    privateCeloAvailable: j.privateCeloAvailable === true,
  };
}

const CCTP_STAGES: readonly string[] = ["quoted", "unshielding", "unshielded", "burning", "burned", "forwarded", "approved"];

function cctpOf(j: any): SolverCctpState | null {
  if (j === null || j === undefined) return null;
  if (typeof j !== "object" || !CCTP_STAGES.includes(j.stage)) throw bad("cctp stage");
  const hash = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    stage: j.stage,
    unshieldTxHash: hash(j.unshieldTxHash),
    burnTxHash: hash(j.burnTxHash),
    forwardTxHash: hash(j.forwardTxHash),
    selfRelayed: j.selfRelayed === true,
    depositId: j.depositId === null || j.depositId === undefined ? null : String(j.depositId),
    feePaid: j.feePaid === null || j.feePaid === undefined ? null : amountOf(j.feePaid, "cctp feePaid"),
  };
}

const STELLAR_STAGES: readonly string[] = [
  "quoted", "unshielding", "unshielded", "burning", "burned", "attested",
  "minting", "minted", "shielding", "shielded", "approving", "approved",
];

function stellarOf(j: any): SolverStellarState | null {
  if (j === null || j === undefined) return null;
  if (typeof j !== "object" || !STELLAR_STAGES.includes(j.stage)) throw bad("stellar stage");
  const hash = (v: unknown) => (typeof v === "string" && v ? v : null);
  const txs = (j.txs ?? {}) as Record<string, unknown>;
  return {
    stage: j.stage,
    poolId: typeof j.poolId === "string" ? j.poolId : "",
    relayer: typeof j.relayer === "string" ? j.relayer : "",
    cctpFee: amountOf(j.cctpFee ?? "0", "stellar cctpFee"),
    serviceFee: amountOf(j.serviceFee ?? "0", "stellar serviceFee"),
    maxFee: amountOf(j.maxFee ?? "0", "stellar maxFee"),
    payoutAmount7: amountOf(j.payoutAmount7 ?? "0", "stellar payoutAmount7"),
    commitment0: typeof j.commitment0 === "string" ? j.commitment0 : "",
    commitment1: typeof j.commitment1 === "string" ? j.commitment1 : "",
    txs: {
      unshield: hash(txs.unshield), burn: hash(txs.burn), mint: hash(txs.mint),
      cctpShield: hash(txs.cctpShield), aspApprove: hash(txs.aspApprove),
    },
    depositId: j.depositId === null || j.depositId === undefined ? null : String(j.depositId),
    feeExecuted: j.feeExecuted === null || j.feeExecuted === undefined
      ? null : amountOf(j.feeExecuted, "stellar feeExecuted"),
  };
}

const ELYSIUM_STAGES: readonly string[] = ["quoted", "minting", "minted", "shielding", "shielded", "approving", "approved"];
function elysiumOf(j: any): SolverElysiumState | null {
  if (j === null || j === undefined) return null;
  if (typeof j !== "object" || !ELYSIUM_STAGES.includes(j.stage)) throw bad("elysium stage");
  const hash = (v: unknown) => (typeof v === "string" && v ? v : null);
  const txs = (j.txs ?? {}) as Record<string, unknown>;
  return {
    stage: j.stage,
    depositId: j.depositId === null || j.depositId === undefined ? null : String(j.depositId),
    txs: { mint: hash(txs.mint), shield: hash(txs.shield), aspApprove: hash(txs.aspApprove) },
  };
}

function quoteOf(j: any): SolverQuote {
  if (!j || typeof j !== "object") throw bad("quote");
  if (typeof j.id !== "string" || !j.id) throw bad("quote id");
  if (!QUOTE_STATUSES.includes(j.status)) throw bad("quote status");
  const mode: SolverQuoteMode = j.mode === undefined ? "public" : j.mode;
  if (mode !== "public" && mode !== "private-base" && mode !== "private-stellar" && mode !== "private-elysium" && mode !== "private-bnb" && mode !== "private-celo") throw bad("quote mode");
  // Private-stellar has no EVM chain id (chainId 0); every other mode needs one.
  if (!Number.isInteger(j.chainId) || (mode === "private-stellar" ? j.chainId !== 0 : j.chainId <= 0)) {
    throw bad("quote chainId");
  }
  if (mode === "private-base" || mode === "private-stellar" || mode === "private-elysium" || mode === "private-bnb" || mode === "private-celo") {
    // Destination is the receiver's own batin1 address; it must decode, or the
    // shielded note would be unspendable by anyone.
    if (typeof j.destinationAddress !== "string" || !j.destinationAddress.startsWith("batin1")) throw bad("destinationAddress");
    try { decodeAddress(j.destinationAddress); } catch { throw bad("destinationAddress checksum"); }
  } else if (typeof j.destinationAddress !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(j.destinationAddress)) {
    throw bad("destinationAddress");
  }
  if (typeof j.batinAddress !== "string" || !j.batinAddress.startsWith("batin1")) throw bad("batinAddress");
  // A quote whose receiving address does not decode must never be claimed into.
  try { decodeAddress(j.batinAddress); } catch { throw bad("batinAddress checksum"); }
  // assetId: absent = legacy USDC quote. Present must be a known stablecoin
  // id; anything else is a bad response, never folded into USDC.
  const assetId = j.assetId === undefined || j.assetId === null ? ASSET_USDC
    : (j.assetId === 2 || j.assetId === "2") ? 2n
    : (j.assetId === 3 || j.assetId === "3") ? 3n
    : (j.assetId === 4 || j.assetId === "4") ? 4n
    : (() => { throw bad("quote assetId"); })();
  // Money invariants, checked client-side: the solver (or a MITM/proxy in
  // front of it) must not be able to quote terms where the fee and payout do
  // not add up to the amount being claimed, or a payout of zero. The UI
  // shows fee/payout from these fields and the claim sends the full amount,
  // so inconsistent terms are refused before either happens.
  const amount = amountOf(j.amount, "amount");
  const fee = amountOf(j.fee, "fee");
  const payoutAmount = amountOf(j.payoutAmount, "payoutAmount");
  if (amount <= 0n) throw bad("amount not positive");
  if (fee > amount || payoutAmount <= 0n || fee + payoutAmount !== amount) {
    throw bad("fee + payoutAmount != amount");
  }
  if (typeof j.expiresAt !== "string" || !Number.isFinite(Date.parse(j.expiresAt))) {
    throw bad("expiresAt");
  }
  const payoutAmount7 = j.payoutAmount7 === null || j.payoutAmount7 === undefined
    ? (typeof j.stellar?.payoutAmount7 === "string" ? amountOf(j.stellar.payoutAmount7, "payoutAmount7") : null)
    : amountOf(j.payoutAmount7, "payoutAmount7");
  // 7-decimal Stellar payout must be the same money as the 6-decimal payout.
  if (payoutAmount7 !== null && payoutAmount7 !== payoutAmount * 10n) {
    throw bad("payoutAmount7 != payoutAmount * 10");
  }
  const commitment0 = typeof j.commitment0 === "string" ? j.commitment0
    : (typeof j.stellar?.commitment0 === "string" ? j.stellar.commitment0 : null);
  if (commitment0 !== null && commitment0 !== "" && !/^0x[0-9a-fA-F]{64}$/.test(commitment0)) {
    throw bad("commitment0 shape");
  }
  return {
    id: j.id,
    status: j.status,
    assetId,
    mode,
    chainId: j.chainId,
    destinationAddress: j.destinationAddress,
    destinationBatinAddress: mode === "private-base" || mode === "private-stellar" || mode === "private-elysium" || mode === "private-bnb" || mode === "private-celo"
      ? (typeof j.destinationBatinAddress === "string" ? j.destinationBatinAddress : j.destinationAddress)
      : null,
    cctp: cctpOf(j.cctp),
    stellar: stellarOf(j.stellar),
    elysium: elysiumOf(j.elysium),
    bnb: elysiumOf(j.bnb),
    celo: elysiumOf(j.celo),
    payoutAmount7,
    commitment0,
    trustDisclosure: typeof j.trustDisclosure === "string" ? j.trustDisclosure : null,
    amount,
    fee,
    payoutAmount,
    batinAddress: j.batinAddress,
    expiresAt: typeof j.expiresAt === "string" ? j.expiresAt : "",
    createdAt: typeof j.createdAt === "string" ? j.createdAt : "",
    payoutTxHash: typeof j.payoutTxHash === "string" && j.payoutTxHash ? j.payoutTxHash : null,
    explorerUrl: typeof j.explorerUrl === "string" && j.explorerUrl ? j.explorerUrl : null,
    payoutEvidenceVerified: false,
    raw: j,
  };
}

/** Chains the receiver can actually pick right now. */
export function availableSolverChains(chains: readonly SolverChain[]): SolverChain[] {
  return chains.filter((c) => c.enabled && c.available);
}

/** Chains offering private-Base claiming (no solver inventory involved). */
export function privateBaseChains(chains: readonly SolverChain[]): SolverChain[] {
  return chains.filter((c) => c.privateBaseAvailable);
}

/** True when the solver offers private-Stellar claiming (health/chains flag). */
export function privateStellarAvailable(chains: readonly SolverChain[]): boolean {
  return chains.some((c) => c.privateStellarAvailable);
}

/** Chains offering private-Elysium claiming (solver inventory MockUSDC). */
export function privateElysiumChains(chains: readonly SolverChain[]): SolverChain[] {
  return chains.filter((c) => c.privateElysiumAvailable);
}

/** Chains offering private-BNB claiming (solver inventory MockUSDC). */
export function privateBnbChains(chains: readonly SolverChain[]): SolverChain[] {
  return chains.filter((c) => c.privateBnbAvailable);
}

/** Chains offering private-Celo claiming (solver inventory USDC). */
export function privateCeloChains(chains: readonly SolverChain[]): SolverChain[] {
  return chains.filter((c) => c.privateCeloAvailable);
}

export function isSolverQuoteExpired(q: SolverQuote, now = Date.now()): boolean {
  if (q.status === "expired") return true;
  const t = Date.parse(q.expiresAt);
  return Number.isFinite(t) && t <= now;
}

/** Formats USDC base units for a person: 1437500000n -> "1,437.5". BigInt only, no floats. */
export function formatUsdcAmount(v: bigint): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const unit = 10n ** BigInt(SOLVER_USDC_DECIMALS);
  const whole = (abs / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % unit).toString().padStart(SOLVER_USDC_DECIMALS, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

// ------------------------------------------------------------------ client
export interface SolverClientOptions {
  /** Injectable for tests. Defaults to the global fetch. */
  fetch?: SolverFetch;
}

export interface CreateQuoteRequest {
  /** Asset to quote: 2n USDC (default), 3n USDG, 4n cNGN. Sent explicitly
   *  and checked against the returned quote — a solver that silently
   *  re-denominates the quote is refused. */
  assetId?: bigint | number;
  /** EVM destination chain. Private-stellar: 0 (or omit via createPrivateStellarQuote). */
  chainId: number;
  /** Public mode: destination EVM address. */
  destinationAddress?: string;
  /** Default "public". "private-base"/"private-stellar" shield into that pool instead. */
  mode?: SolverQuoteMode;
  /** Private modes: receiver batin1 address (their own; same seed every chain). */
  batinAddress?: string;
  /** Replay-safe quote creation: same key + same parameters returns the same quote. */
  idempotencyKey?: string;
  /** Link amount in USDC base units. */
  amount: bigint;
}

export interface PollQuoteOptions {
  /** How often to ask again. Default 3000 ms. */
  intervalMs?: number;
  /** Give up after this long. Default 10 minutes. The claim itself is already
   *  done by then; timing out only means this device stopped watching. */
  timeoutMs?: number;
  signal?: AbortSignal;
  onUpdate?: (quote: SolverQuote) => void;
  /** The quote the user accepted. Every polled update must match its terms
   *  (assertQuoteBinding) or polling fails closed instead of reporting a
   *  "paid" for different terms. Strongly recommended; claimLinkViaSolver
   *  always passes it. */
  accepted?: SolverQuote;
  /** On-chain payout check run before a "paid" update is saved/reported.
   *  Returning false (or {verified:false}) fails closed with
   *  payout_evidence_unverified and the paid quote never reaches onUpdate.
   *  Without it, paid is solver-reported only (payoutEvidenceVerified false). */
  verifyPayout?: (quote: SolverQuote) => Promise<boolean | PayoutEvidenceCheck>;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const QUOTE_ORDER: Record<SolverQuoteStatus, number> = {
  quoted: 0, claim_seen: 1, paying: 2, paid: 3, failed: 3, expired: 3,
};

/**
 * A polled quote must be the quote the user accepted: same id, mode, chain,
 * asset, amounts, destination and solver receiving address, and a status
 * that only moves forward. A "paid" must carry payout evidence (a tx hash,
 * or the approved stage for private modes) — a bare status flip from a
 * compromised solver must not make a merchant release goods. Throws
 * SolverError code "quote_binding_mismatch" on any drift.
 */
export function assertQuoteBinding(accepted: SolverQuote, polled: SolverQuote): void {
  const bad = (what: string) => {
    throw new SolverError(
      `The solver's quote update does not match the quote you accepted (${what}). It has not been marked paid. Check the destination balance directly before releasing anything.`,
      // Do not attach the mismatched quote: callers must never display it as
      // the accepted payout or its success state.
      { code: "quote_binding_mismatch" },
    );
  };
  if (polled.id !== accepted.id) bad("id");
  if (polled.mode !== accepted.mode) bad("mode");
  if (polled.chainId !== accepted.chainId) bad("chain");
  if ((polled.assetId ?? 2n) !== (accepted.assetId ?? 2n)) bad("asset");
  if (polled.amount !== accepted.amount) bad("amount");
  if (polled.fee !== accepted.fee) bad("fee");
  if (polled.payoutAmount !== accepted.payoutAmount) bad("payout amount");
  if (polled.destinationAddress !== accepted.destinationAddress) bad("destination");
  if ((polled.destinationBatinAddress ?? null) !== (accepted.destinationBatinAddress ?? null)) bad("destination");
  if (polled.batinAddress !== accepted.batinAddress) bad("solver receiving address");
  if (polled.expiresAt !== accepted.expiresAt) bad("expiry");
  if (QUOTE_ORDER[polled.status] < QUOTE_ORDER[accepted.status]) bad("status went backwards");
  if (polled.status === "paid") {
    const hash = polled.payoutTxHash
      ?? polled.cctp?.forwardTxHash ?? polled.stellar?.txs.cctpShield
      ?? polled.elysium?.txs.shield ?? polled.bnb?.txs.shield ?? polled.celo?.txs.shield;
    const approved = polled.cctp?.stage === "approved" || polled.stellar?.stage === "approved"
      || polled.elysium?.stage === "approved" || polled.bnb?.stage === "approved" || polled.celo?.stage === "approved";
    if (!approved && !(typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash))) {
      bad("paid without payout evidence");
    }
  }
}

export interface PayoutEvidenceCheck { verified: boolean; reason: string }

const ERC20_TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const POOL_SHIELDED = parseAbiItem("event Shielded(address indexed depositor, uint256 indexed assetId, uint256 amount, uint256 firstLeafIndex, uint256 outputCount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)");

/** Check solver-reported payout evidence on-chain (Duke smaller note).
 *  Public mode: receipt must contain an ERC-20 Transfer of exactly
 *  payoutAmount from the expected token to the destination. Private EVM
 *  modes: receipt must contain a Shielded log from the expected pool for
 *  exactly payoutAmount. Anything else is unverified, never assumed paid. */
export async function verifySolverPayoutEvidence(
  quote: SolverQuote,
  opts: { client: Pick<PublicClient, "getTransactionReceipt">; tokenAddress?: string; poolAddress?: string },
): Promise<PayoutEvidenceCheck> {
  const no = (reason: string): PayoutEvidenceCheck => ({ verified: false, reason });
  if (quote.status !== "paid") return no("quote is not paid");
  const hash = quote.payoutTxHash
    ?? quote.cctp?.forwardTxHash ?? quote.elysium?.txs.shield
    ?? quote.bnb?.txs.shield ?? quote.celo?.txs.shield;
  if (!hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return no("no EVM payout tx hash to verify");
  let receipt: any;
  try { receipt = await opts.client.getTransactionReceipt({ hash: hash as Hex }); }
  catch { return no("payout tx not found on-chain"); }
  if (receipt?.status !== "success") return no("payout tx did not succeed");
  const logs = Array.isArray(receipt.logs) ? receipt.logs : [];
  if (quote.mode === "public") {
    if (!opts.tokenAddress) return no("expected token address not supplied");
    const transfers = parseEventLogs({ abi: [ERC20_TRANSFER], logs, eventName: "Transfer" }) as any[];
    const hit = transfers.some((l) => String(l.address).toLowerCase() === opts.tokenAddress!.toLowerCase()
      && String(l.args.to).toLowerCase() === quote.destinationAddress.toLowerCase()
      && BigInt(l.args.value) === quote.payoutAmount);
    return hit ? { verified: true, reason: "ERC-20 transfer to destination verified on-chain" }
      : no("no matching ERC-20 transfer to destination in payout tx");
  }
  if (quote.mode === "private-stellar") return no("Stellar payout evidence is not EVM-verifiable here");
  if (!opts.poolAddress) return no("expected pool address not supplied");
  const shields = parseEventLogs({ abi: [POOL_SHIELDED], logs, eventName: "Shielded" }) as any[];
  const hit = shields.some((l) => String(l.address).toLowerCase() === opts.poolAddress!.toLowerCase()
    && BigInt(l.args.amount) === quote.payoutAmount);
  return hit ? { verified: true, reason: "pool Shielded log for payout amount verified on-chain" }
    : no("no matching pool Shielded log in payout tx");
}

export class SolverClient {
  baseUrl: string;
  private fetchFn: SolverFetch;

  constructor(baseUrl: string, opts: SolverClientOptions = {}) {
    if (!baseUrl) throw new TypeError("solver base URL is required");
    this.baseUrl = baseUrl.replace(/\/$/, "");
    const f = opts.fetch ?? (globalThis.fetch as SolverFetch | undefined);
    if (!f) throw new TypeError("no fetch available: pass one in SolverClientOptions");
    // Never store the bare fetch and call it as a method: in browsers,
    // window.fetch throws "Illegal invocation" unless `this` is the window.
    // Node's fetch tolerates any receiver, which hid this from server tests
    // while every browser call failed instantly. Always call it plainly.
    this.fetchFn = f.bind(globalThis) as SolverFetch;
  }

  private async request(path: string, init?: Parameters<SolverFetch>[1]): Promise<any> {
    let r: Awaited<ReturnType<SolverFetch>>;
    try {
      r = await this.fetchFn(`${this.baseUrl}${path}`, init);
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      throw new SolverError("The solver did not answer. Check your connection and try again.", { code: "unreachable" });
    }
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = typeof body?.error === "string" ? body.error
        : typeof body?.message === "string" ? body.message
        : `The solver refused the request (HTTP ${r.status}).`;
      throw new SolverError(msg, { code: typeof body?.code === "string" ? body.code : undefined, status: r.status });
    }
    return body;
  }

  /** Destination chains, with live availability and inventory. */
  async listChains(signal?: AbortSignal): Promise<SolverChain[]> {
    const body = await this.request("/chains", { signal });
    if (!Array.isArray(body?.chains)) throw bad("chains");
    return body.chains.map(chainOf);
  }

  /** Asks for a quote. Nothing is claimed yet; the quote can simply expire. */
  async createQuote(req: CreateQuoteRequest, signal?: AbortSignal): Promise<SolverQuote> {
    const mode: SolverQuoteMode = req.mode ?? "public";
    if (mode !== "public" && mode !== "private-base" && mode !== "private-stellar" && mode !== "private-elysium" && mode !== "private-bnb" && mode !== "private-celo") {
      throw new TypeError(`unknown quote mode: ${String(req.mode)}`);
    }
    if (mode === "private-stellar") {
      if (req.chainId !== 0) throw new TypeError("private-stellar quotes use chainId 0 (no EVM chain)");
    } else if (!Number.isInteger(req.chainId) || req.chainId <= 0) {
      throw new TypeError("chainId must be a positive integer");
    }
    if (mode === "private-base" || mode === "private-stellar" || mode === "private-elysium" || mode === "private-bnb" || mode === "private-celo") {
      if (typeof req.batinAddress !== "string" || !req.batinAddress.startsWith("batin1")) {
        throw new TypeError(`${mode} quotes need batinAddress (the receiver's batin1 address)`);
      }
      try { decodeAddress(req.batinAddress); } catch { throw new TypeError("batinAddress does not decode (bad checksum?)"); }
    } else if (!req.destinationAddress || !/^0x[0-9a-fA-F]{40}$/.test(req.destinationAddress)) {
      throw new TypeError("destinationAddress must be an EVM address (0x followed by 40 hex characters)");
    }
    if (req.amount <= 0n) throw new TypeError("amount must be above zero");
    const assetId = BigInt(req.assetId ?? ASSET_USDC);
    if (assetId !== 2n && assetId !== 3n && assetId !== 4n) {
      throw new TypeError("assetId must be 2 (USDC), 3 (USDG) or 4 (cNGN)");
    }
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (req.idempotencyKey) headers["idempotency-key"] = req.idempotencyKey;
    const body = await this.request("/quotes", {
      method: "POST",
      headers,
      body: JSON.stringify(mode === "public"
        ? { chainId: req.chainId, assetId: Number(assetId), destinationAddress: req.destinationAddress, amount: req.amount.toString() }
        : { chainId: req.chainId, assetId: Number(assetId), mode, batinAddress: req.batinAddress, amount: req.amount.toString() }),
      signal,
    });
    const quote = quoteOf(body?.quote ?? body);
    if (quote.assetId !== assetId) throw bad("quote assetId mismatch");
    if (quote.mode !== mode) throw bad("quote mode mismatch");
    // The quote must be for exactly what was asked: same chain, same amount,
    // same destination. Anything else is a solver/proxy substitution.
    if (quote.chainId !== req.chainId) throw bad("quote chainId mismatch");
    if (quote.amount !== req.amount) throw bad("quote amount mismatch");
    if (mode !== "public" && quote.destinationAddress !== req.batinAddress) throw bad("quote destination mismatch");
    if (mode === "public" && quote.destinationAddress.toLowerCase() !== req.destinationAddress!.toLowerCase()) {
      throw bad("quote destination mismatch");
    }
    return quote;
  }

  /** Private-Base quote: fee is the actual Circle forwarding cost, payout shields
   *  into the receiver's private Base balance. Pricing proves a shield server-side,
   *  so this can take ~20 seconds. Nothing is claimed by asking. */
  async createPrivateBaseQuote(req: { chainId?: number; batinAddress: string; amount: bigint }, signal?: AbortSignal): Promise<SolverQuote> {
    return this.createQuote({ chainId: req.chainId ?? 84532, mode: "private-base", batinAddress: req.batinAddress, amount: req.amount }, signal);
  }

  /** Private-Stellar quote: fee is the live Iris CCTP fee (16->27, capped)
   *  plus any solver service fee; payout shields into the receiver's private
   *  Stellar balance (payoutAmount7, 7-dec). The quote carries the trust
   *  disclosure the UI must show before confirming. Nothing is claimed by asking. */
  async createPrivateStellarQuote(
    req: { batinAddress: string; amount: bigint; idempotencyKey?: string },
    signal?: AbortSignal,
  ): Promise<SolverQuote> {
    return this.createQuote({
      chainId: 0, mode: "private-stellar", batinAddress: req.batinAddress,
      amount: req.amount, idempotencyKey: req.idempotencyKey,
    }, signal);
  }

  /** Private-Elysium quote: fee 0 testnet, payout shields MockUSDC inventory
   *  into the receiver's private Elysium balance (no CCTP on Elysium). The
   *  quote carries the trust disclosure the UI must show. Nothing claimed by asking. */
  async createPrivateElysiumQuote(
    req: { batinAddress: string; amount: bigint; idempotencyKey?: string },
    signal?: AbortSignal,
  ): Promise<SolverQuote> {
    return this.createQuote({
      chainId: 99801, mode: "private-elysium", batinAddress: req.batinAddress,
      amount: req.amount, idempotencyKey: req.idempotencyKey,
    }, signal);
  }

  /** Private-Bnb quote: fee 0 testnet, payout shields MockUSDC inventory
   *  into the receiver's private BNB balance (no CCTP on BNB). The
   *  quote carries the trust disclosure the UI must show. Nothing claimed by asking. */
  async createPrivateBnbQuote(
    req: { batinAddress: string; amount: bigint; idempotencyKey?: string },
    signal?: AbortSignal,
  ): Promise<SolverQuote> {
    return this.createQuote({
      chainId: 97, mode: "private-bnb", batinAddress: req.batinAddress,
      amount: req.amount, idempotencyKey: req.idempotencyKey,
    }, signal);
  }

  /** Private-Celo quote: fee 0 testnet, payout shields USDC inventory
   *  into the receiver's private Celo Sepolia balance. The quote carries
   *  the trust disclosure the UI must show. Nothing claimed by asking. */
  async createPrivateCeloQuote(
    req: { batinAddress: string; amount: bigint; idempotencyKey?: string },
    signal?: AbortSignal,
  ): Promise<SolverQuote> {
    return this.createQuote({
      chainId: 11142220, mode: "private-celo", batinAddress: req.batinAddress,
      amount: req.amount, idempotencyKey: req.idempotencyKey,
    }, signal);
  }

  async getQuote(id: string, signal?: AbortSignal): Promise<SolverQuote> {
    if (!id) throw new TypeError("quote id is required");
    const body = await this.request(`/quotes/${encodeURIComponent(id)}`, { signal });
    return quoteOf(body?.quote ?? body);
  }

  /**
   * Watches a quote until it is paid, failed or expired. A single failed poll
   * (a dropped connection) does not end the watch; only the timeout or the
   * caller's abort signal does.
   */
  async pollQuote(id: string, opts: PollQuoteOptions = {}): Promise<SolverQuote> {
    const intervalMs = opts.intervalMs ?? 3000;
    const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const deadline = Date.now() + timeoutMs;
    let last: SolverQuote | undefined;
    for (;;) {
      if (opts.signal?.aborted) throw new SolverError("Stopped watching the payout.", { code: "aborted", quote: last });
      try {
        const polled = await this.getQuote(id, opts.signal);
        // Validate before saving or notifying the UI. A mismatched quote must
        // never become `last`, reach onUpdate, or ride a later timeout error.
        if (opts.accepted) assertQuoteBinding(opts.accepted, polled);
        else if (polled.id !== id) throw new SolverError("The solver answered about a different quote. Nothing was marked paid.", { code: "quote_binding_mismatch" });
        if (polled.status === "paid" && opts.verifyPayout) {
          const check = await opts.verifyPayout(polled);
          const verified = typeof check === "boolean" ? check : check.verified;
          if (!verified) throw new SolverError(
            "The solver says this payout is paid, but the payout evidence could not be verified on-chain. It has not been marked paid here; check the destination balance directly.",
            { code: "payout_evidence_unverified" },
          );
          polled.payoutEvidenceVerified = true;
        }
        last = polled;
        opts.onUpdate?.(last);
        if (SOLVER_TERMINAL_STATUSES.includes(last.status)) return last;
      } catch (e: any) {
        if (e instanceof SolverError && (e.code === "quote_binding_mismatch" || e.code === "payout_evidence_unverified")) throw e;
        if (e?.name === "AbortError" || opts.signal?.aborted) {
          throw new SolverError("Stopped watching the payout.", { code: "aborted", quote: last });
        }
        // A quote the solver no longer knows will never be paid. Anything else
        // (network blip, 5xx) is worth another try until the deadline.
        if (e instanceof SolverError && e.status === 404) throw e;
        if (!last && Date.now() >= deadline) throw e;
      }
      if (Date.now() >= deadline) {
        throw new SolverError(
          "The payout is taking longer than expected. Your claim on Sei already landed; keep the quote id and check again later.",
          { code: "poll_timeout", quote: last },
        );
      }
      await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
    }
  }
}

// ------------------------------------------------------------------ claiming
/**
 * The claim plan with the output going to someone else's Batin address (the
 * solver's one-time address) instead of your own. Same shape as planClaim:
 * spend the link note, one real output, one zero output, no public amount.
 * The zero output still goes to `me`, so the transaction looks like any claim.
 */
export function planClaimToAddress(me: AccountKeys, link: Link, leafIndex: number, to: Address, relayer = ZERO_ADDRESS): TxPlan {
  const k = linkKeys(link.linkSecret);
  return {
    kind: "transfer", tokenId: link.tokenId,
    inputs: [{ note: linkNote(link), spendKey: k.spendKey, leafIndex }, dummyInput(link.tokenId)],
    outputs: [
      { amount: link.amount, to: { kind: "address", address: to } },
      { amount: 0n, to: { kind: "address", address: { ownerPub: me.ownerPub, viewPub: me.viewPub } } },
    ],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, recipient: ZERO_ADDRESS, relayer,
  };
}

export type SolverClaimResult =
  | { status: "claimed-to-solver"; hash: Hex; quote: SolverQuote }
  | { status: "already-claimed" } // someone (or the sender) spent the link first
  | { status: "not-found" } // the paying transfer has not landed yet
  | { status: "wrong-network" };

/**
 * Claims a USDC link into the solver's one-time address for `quote`, using the
 * same race handling as BatinWallet.claim. The link secret is used only here,
 * on this device, to build the proof; it is never sent to the solver.
 *
 * Unlike a normal claim there is no new note in your own balance to check
 * afterwards (the note belongs to the solver), so success is confirmed by the
 * output commitment appearing in the pool's leaf set after the receipt.
 */
export async function claimLinkToSolver(
  wallet: BatinWallet,
  urlOrLink: string | Link,
  quote: SolverQuote,
  submit: Submitter,
  relayer: string = ZERO_ADDRESS,
): Promise<SolverClaimResult> {
  const link = typeof urlOrLink === "string" ? parseLink(urlOrLink) : urlOrLink;
  // Hand-built/legacy quote objects may lack assetId: those are USDC.
  const quoteAssetId = quote.assetId ?? ASSET_USDC;
  if (link.tokenId !== quoteAssetId) {
    throw new SolverError("This link's asset does not match the quote's asset. Ask for a fresh quote for this asset, or claim the link into your Sei balance instead.", { code: "unsupported_asset" });
  }
  if (quoteAssetId !== ASSET_USDC) {
    throw new SolverError("Only USDC quotes can be claimed through the solver for now. Claim this link into your Sei balance instead.", { code: "unsupported_asset" });
  }
  if (quote.amount !== link.amount) {
    throw new SolverError("This quote is for a different amount than the link. Ask for a fresh quote.", { code: "quote_amount_mismatch" });
  }
  // Re-check the money invariants at claim time too: a quote object can reach
  // here without passing through quoteOf (restored state, hand-built).
  if (quote.payoutAmount <= 0n || quote.fee < 0n || quote.fee + quote.payoutAmount !== quote.amount) {
    throw new SolverError("This quote's fee and payout do not add up to the link amount. Ask for a fresh quote.", { code: "quote_terms_invalid", quote });
  }
  if (isSolverQuoteExpired(quote)) {
    throw new SolverError("This quote has expired. Ask for a fresh quote before claiming.", { code: "quote_expired", quote });
  }
  if (link.chainId !== wallet.chainId || link.pool.toLowerCase() !== wallet.pool.toLowerCase()) return { status: "wrong-network" };
  const to = decodeAddress(quote.batinAddress);

  const st = await wallet.sync(0n, { scan: false });
  const cm = linkCommitment(link);
  const leaf = findLeaf(st.leaves, cm);
  if (leaf < 0) return { status: "not-found" };
  const nf = nullifier(cm, BigInt(leaf), linkKeys(link.linkSecret).spendKey);
  if (await isSpent(wallet.client, nf, wallet.pool)) return { status: "already-claimed" };

  const plan = planClaimToAddress(wallet.keys, link, leaf, to, relayer);
  const built = buildTx(plan, wallet.keys, st.leaves, wallet.chainId, wallet.pool, wallet.depth);
  if (!(await isKnownRoot(wallet.client, built.root, wallet.pool))) throw new Error("local tree root unknown on-chain: resync");
  const tx = await proveTx(built, wallet.prover);

  if (await isSpent(wallet.client, nf, wallet.pool)) return { status: "already-claimed" };
  let hash: Hex;
  try {
    ({ hash } = await submit(tx));
  } catch (e: any) {
    if (/NullifierSpent/.test(String(e?.message ?? e) + String(e?.code ?? ""))) return { status: "already-claimed" };
    throw e;
  }
  const rc = await wallet.client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") {
    if (await isSpent(wallet.client, nf, wallet.pool)) return { status: "already-claimed" };
    throw new Error(`claim tx reverted: ${hash}`);
  }
  const after = await wallet.sync(rc.blockNumber, { scan: false });
  if (!after.leaves.includes(tx.commitments[0])) {
    throw new Error("claim tx landed but the solver output note is not in the pool view yet: check the quote status before retrying");
  }
  return { status: "claimed-to-solver", hash, quote };
}

/**
 * The whole flow in one call: claim into the solver's address, then watch the
 * quote until the destination payout lands (or fails). If the claim itself
 * does not go through, `quote` is the quote as passed in and nothing was paid.
 */
export async function claimLinkViaSolver(
  solver: SolverClient,
  wallet: BatinWallet,
  urlOrLink: string | Link,
  quote: SolverQuote,
  submit: Submitter,
  opts: PollQuoteOptions & { relayer?: string } = {},
): Promise<{ claim: SolverClaimResult; quote: SolverQuote }> {
  const claim = await claimLinkToSolver(wallet, urlOrLink, quote, submit, opts.relayer ?? ZERO_ADDRESS);
  if (claim.status !== "claimed-to-solver") return { claim, quote };
  const final = await solver.pollQuote(quote.id, { ...opts, accepted: opts.accepted ?? quote });
  return { claim, quote: final };
}

/**
 * Private-Base variant of claimLinkViaSolver: same Sei claim into the solver's
 * one-time address, then poll through the CCTP stages (unshield -> burn ->
 * Circle forwarding -> shield -> ASP approval) until the private Base balance
 * is spendable ("paid"). The receiver needs no Base wallet or ETH.
 */
export async function claimLinkPrivateBaseViaSolver(
  solver: SolverClient,
  wallet: BatinWallet,
  urlOrLink: string | Link,
  quote: SolverQuote,
  submit: Submitter,
  opts: PollQuoteOptions & { relayer?: string } = {},
): Promise<{ claim: SolverClaimResult; quote: SolverQuote }> {
  if (quote.mode !== "private-base") {
    throw new SolverError("This quote is not a private-Base quote. Ask for one with mode \"private-base\".", { code: "wrong_mode", quote });
  }
  return claimLinkViaSolver(solver, wallet, urlOrLink, quote, submit, opts);
}

/**
 * Private-Stellar variant of claimLinkViaSolver: same Sei claim into the
 * solver's one-time address (watcher intake, no open claim endpoint), then
 * poll through the Stellar stages (unshield -> burn -> attestation -> mint ->
 * cctp_shield -> ASP approval) until the private Stellar balance is spendable
 * ("paid"). The receiver needs no Stellar wallet or XLM.
 */
export async function claimLinkPrivateStellarViaSolver(
  solver: SolverClient,
  wallet: BatinWallet,
  urlOrLink: string | Link,
  quote: SolverQuote,
  submit: Submitter,
  opts: PollQuoteOptions & { relayer?: string } = {},
): Promise<{ claim: SolverClaimResult; quote: SolverQuote }> {
  if (quote.mode !== "private-stellar") {
    throw new SolverError("This quote is not a private-Stellar quote. Ask for one with mode \"private-stellar\".", { code: "wrong_mode", quote });
  }
  return claimLinkViaSolver(solver, wallet, urlOrLink, quote, submit, opts);
}

/**
 * Private-Elysium variant of claimLinkViaSolver: Sei claim into the solver's
 * one-time address, then poll while the solver shields MockUSDC inventory
 * into the receiver's private Elysium balance (no CCTP on Elysium).
 */
export async function claimLinkPrivateElysiumViaSolver(
  solver: SolverClient,
  wallet: BatinWallet,
  urlOrLink: string | Link,
  quote: SolverQuote,
  submit: Submitter,
  opts: PollQuoteOptions & { relayer?: string } = {},
): Promise<{ claim: SolverClaimResult; quote: SolverQuote }> {
  if (quote.mode !== "private-elysium") {
    throw new SolverError("This quote is not a private-Elysium quote. Ask for one with mode \"private-elysium\".", { code: "wrong_mode", quote });
  }
  return claimLinkViaSolver(solver, wallet, urlOrLink, quote, submit, opts);
}

/**
 * Private-Bnb variant of claimLinkViaSolver: Sei claim into the solver's
 * one-time address, then poll while the solver shields MockUSDC inventory
 * into the receiver's private BNB balance (no CCTP on BNB).
 */
export async function claimLinkPrivateBnbViaSolver(
  solver: SolverClient,
  wallet: BatinWallet,
  urlOrLink: string | Link,
  quote: SolverQuote,
  submit: Submitter,
  opts: PollQuoteOptions & { relayer?: string } = {},
): Promise<{ claim: SolverClaimResult; quote: SolverQuote }> {
  if (quote.mode !== "private-bnb") {
    throw new SolverError("This quote is not a private-Bnb quote. Ask for one with mode \"private-bnb\".", { code: "wrong_mode", quote });
  }
  return claimLinkViaSolver(solver, wallet, urlOrLink, quote, submit, opts);
}

/**
 * Private-Celo variant of claimLinkViaSolver: Sei claim into the solver's
 * one-time address, then poll while the solver shields USDC inventory
 * into the receiver's private Celo Sepolia balance.
 */
export async function claimLinkPrivateCeloViaSolver(
  solver: SolverClient,
  wallet: BatinWallet,
  urlOrLink: string | Link,
  quote: SolverQuote,
  submit: Submitter,
  opts: PollQuoteOptions & { relayer?: string } = {},
): Promise<{ claim: SolverClaimResult; quote: SolverQuote }> {
  if (quote.mode !== "private-celo") {
    throw new SolverError("This quote is not a private-Celo quote. Ask for one with mode \"private-celo\".", { code: "wrong_mode", quote });
  }
  return claimLinkViaSolver(solver, wallet, urlOrLink, quote, submit, opts);
}
