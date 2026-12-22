// Private Base claiming via CCTP V2 (phase 2). TESTNET ONLY, unaudited.
//
// Flow: receiver claims a Sei USDC link into the solver's one-time Batin address (existing
// flow). The solver then, with no destination inventory and no public payout address:
//   1. unshields the note on Sei to its own EVM address (solver-signed: the relayer
//      requires a >=0.05 USDC fee for unshields, which would double the claim fee, so
//      the solver keeps a small SEI gas float instead),
//   2. proves a Base-pool shield of (amountIn - forwardingFee) to the receiver's batin1
//      address (SDK planShieldTo; the receiver never signs on Base),
//   3. burns on Sei via TokenMessengerWithFees.depositForBurnWithHookAndFees, paying the
//      Circle Forwarding Service fee upfront in USDC (a destination-deducted fee is never
//      forwarded to a wrapper), mintRecipient = destinationCaller = CctpShieldWrapper,
//      hookData = cctp-forward frame + batin-shield frame carrying the shield proof,
//   4. Circle forwards wrapper.execute(message, attestation) on Base Sepolia: the wrapper
//      mints and shields atomically, creating a PENDING pool deposit,
//   5. the solver (ASP poster on testnet) approves the deposit; the receiver's private
//      Base balance is live and scannable with their view key.
//
// Fee: the quote fee is the actual Circle forwarding cost from a signed-quote request
// (Circle simulates wrapper.execute to price it), iterated to a fixed point because the
// shield amount depends on the fee. It is capped (CCTP_FEE_CAP_USDC, default 0.50 USDC);
// there is no percentage fee in this mode. The signed quote expires in ~2 minutes, so the
// burn re-quotes; small drift between quote and burn is absorbed by the solver (recorded
// as cctp.feePaid), never taken from the receiver's payout.
//
// Recovery, honestly labelled:
//   - Forwarding fails/times out after attestation: the solver self-relays by calling
//     wrapper.execute(message, attestation) itself (fetching both from Iris). Mint+shield
//     stays atomic inside the wrapper; the solver only pays Base gas and never holds the
//     funds. This is the fallback, and it needs no trust beyond liveness.
//   - Wrapper shield skipped/failed (minted != shield amount, pool revert): funds sit in
//     the wrapper; the owner (solver wallet) rescues them and re-issues the claim manually.
//     The quote parks in `paying` with needsReconciliation instead of pretending success.
//   - Crash anywhere: quote.cctp persists each stage/tx hash; execute() resumes from it
//     (spent note + solver balance, existing burn hash, existing deposit) without redoing
//     a step that already moved money.
//
// Trust: the solver is trusted to unshield and burn correctly after the Sei claim (same
// as the v1 solver leg). CCTP removes destination inventory and the public payout address;
// it does not make the solver trustless. Circle sees burn/mint amount and timing; the
// shield amount is public on Base, the commitment hides the receiver.
//
// CCTP facts (Circle docs, checked 2026-12-15): Sei domain 16, Base domain 6; testnet
// TokenMessengerV2 0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA, TokenMessengerWithFees
// 0x8745D906D67C346E5eb1aEEED38Eb87F34DF0C0A, MessageTransmitterV2
// 0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275 (same on Sei Testnet and Base Sepolia,
// verified on-chain). Iris sandbox: https://iris-api-sandbox.circle.com.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, decodeEventLog, encodeAbiParameters, encodeFunctionData, http,
  parseAbi, parseAbiParameters, type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ATLANTIC_2, ASSET_USDC, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, BATIN_POOL_ABI,
  BatinWallet, DEPLOYMENT, PoolEventCache, callArgs, decodeAddress,
  relayerSubmitter, type ProvedTx, type Prover,
} from "../../sdk/src/index.ts";
import { invoiceKeys } from "../../sdk/src/invoice.ts";
import { quoteRef } from "./seiWatcher.ts";
import { approveBaseSepoliaDeposits, baseSepoliaChain } from "./aspApprove.ts";
import { readLeafFeeWei, transactValue } from "./leafFee.ts";
import type { CctpState, PrivateBaseAdapter, Quote } from "./types.ts";

export const SEI_DOMAIN = 16;
export const BASE_DOMAIN = 6;
export const TOKEN_MESSENGER_V2 = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA" as Hex;
export const TOKEN_MESSENGER_WITH_FEES = "0x8745D906D67C346E5eb1aEEED38Eb87F34DF0C0A" as Hex;
export const MESSAGE_TRANSMITTER_V2 = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275" as Hex;
export const SEI_USDC = DEPLOYMENT.usdc;
export const BASE_USDC = BASE_SEPOLIA_DEPLOYMENT.usdc;
export const BASE_POOL = BASE_SEPOLIA_DEPLOYMENT.pool;

/** sha256 pins: legacy depth-20 circuit (Sei pool) and depth-27
 *  shield-dummy-only circuit (redeployed Base Sepolia pool, packages/
 *  circuits/build). Refuse to prove with anything else. */
export const CIRCUIT_WASM_SHA256 = "e6b020ae70bc3a12c5ec70653ef1f08f43b9d441d263fd39203d75d3c8770ee4";
export const CIRCUIT_ZKEY_SHA256 = "a1a6e0bc0bea479075095c831d6eb08c01f0f7477ca14a2e0df55c1448f74d4a";
export const BASE_CIRCUIT_WASM_SHA256 = "7c26260c970cf3f33cfdf66965ce172d0741ac68d779d6d24a8af7df1e387618";
export const BASE_CIRCUIT_ZKEY_SHA256 = "150be03d53c9420ad632aaf8bf251d7bfc8f9b68bf6e72329d88ea8660a7faab";

const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
]);

export const TOKEN_MESSENGER_WITH_FEES_ABI = parseAbi([
  "function depositForBurnWithHookAndFees(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, bytes hookData, (bytes signedQuote, address refundAddress) claim) payable",
]);

export const WRAPPER_ABI = parseAbi([
  "function execute(bytes message, bytes attestation) returns (bool)",
  "function rescue(address token, uint256 amount)",
  "event Shielded(uint256 indexed depositId, uint256 amount, bytes32 commitment0, bytes32 commitment1)",
  "event ShieldSkipped(uint256 minted, int256 shieldAmount, bytes32 reason)",
  "event ShieldFailed(uint256 amount, bytes errorData)",
  "event MintedZero(int256 shieldAmount)",
]);

const SHIELDED_ABI = parseAbi([
  "event Shielded(address indexed depositor, uint256 indexed assetId, uint256 amount, uint256 firstLeafIndex, uint256 outputCount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)",
]);

export type FetchFn = (url: string, init?: {
  method?: string; headers?: Record<string, string>; body?: string;
}) => Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Deterministic burn idempotency key (H1): binds quote, payout,
 *  destination and the exact shield commitments. Persisted with the
 *  burn intent; reconciliation and any re-send reuse it + the nonce. */
export function burnIdempotencyKey(
  quote: { id: string; payoutAmount: string; destinationAddress: string },
  commitments: readonly string[],
): string {
  return createHash("sha256")
    .update([quote.id, quote.payoutAmount, quote.destinationAddress, ...commitments].join("|"))
    .digest("hex");
}
const h32 = (x: bigint): Hex => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
export const addressToBytes32 = (a: string): Hex =>
  ("0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0")) as Hex;

// ------------------------------------------------------------------ hook data

/** One v1 composable hook frame: bytes24 name (right zero-padded), uint32 version=1,
 *  uint32 payload length, payload. Circle forwarding-service hook format. */
export function encodeHookFrame(name: string, payload: Uint8Array): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  if (nameBytes.length === 0 || nameBytes.length > 24) throw new Error(`bad hook frame name: ${name}`);
  const out = new Uint8Array(32 + payload.length);
  out.set(nameBytes, 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(24, 1);
  dv.setUint32(28, payload.length);
  out.set(payload, 32);
  return out;
}

export function parseHookFrames(hookData: Uint8Array): { name: string; version: number; payload: Uint8Array }[] {
  const frames = [];
  let off = 0;
  const dv = new DataView(hookData.buffer, hookData.byteOffset, hookData.byteLength);
  while (off < hookData.length) {
    if (hookData.length - off < 32) throw new Error("truncated hook frame header");
    const rawName = hookData.subarray(off, off + 24);
    const end = rawName.indexOf(0);
    const name = new TextDecoder().decode(end === -1 ? rawName : rawName.subarray(0, end));
    const version = dv.getUint32(off + 24);
    const len = dv.getUint32(off + 28);
    if (hookData.length - off - 32 < len) throw new Error("truncated hook frame payload");
    frames.push({ name, version, payload: hookData.subarray(off + 32, off + 32 + len) });
    off += 32 + len;
  }
  return frames;
}

const SHIELD_PAYLOAD_PARAMS = parseAbiParameters(
  "(uint256[2],uint256[2][2],uint256[2]),(bytes32,bytes32[2],bytes32[2],int256,uint256,uint256,uint256),(address,address,bytes,bytes)",
);

/** abi.encode(BatinPool.Proof, BatinPool.TxArgs, BatinPool.ExtData) for a proved shield —
 *  exactly what CctpShieldWrapper abi.decodes from the batin-shield frame. */
export function shieldPayloadFromProvedTx(tx: ProvedTx): Hex {
  return encodeAbiParameters(SHIELD_PAYLOAD_PARAMS, [
    [tx.proof.a, tx.proof.b, tx.proof.c],
    [h32(tx.publicSignals[0]), tx.nullifiers.map(h32) as [Hex, Hex],
      tx.commitments.map(h32) as [Hex, Hex], tx.extAmount, tx.fee, tx.publicAssetId,
      BigInt(tx.outputCount ?? 2)],
    [tx.ext.recipient as Hex, tx.ext.relayer as Hex, tx.ext.encryptedOutput0Hex, tx.ext.encryptedOutput1Hex],
  ] as any);
}

export function buildHookData(shieldPayload: Hex): Hex {
  const payload = Uint8Array.from(Buffer.from(shieldPayload.slice(2), "hex"));
  const frames = Buffer.concat([
    encodeHookFrame("cctp-forward", new Uint8Array(0)),
    encodeHookFrame("batin-shield", payload),
  ]);
  return ("0x" + frames.toString("hex")) as Hex;
}

// ------------------------------------------------------------------ Iris API

export interface ForwardQuote {
  fee: bigint;
  signedQuote: Hex;
  expiresAt: number | null;
}

/** Signed upfront-fee quote for forwarding to the wrapper. Circle simulates
 *  wrapper.execute with this exact hookData to price it, so the hook must carry a real
 *  shield proof for `amount`. */
export async function requestForwardQuote(opts: {
  irisUrl: string;
  amount: bigint;
  hookData: Hex;
  wrapper: string;
  fetchFn?: FetchFn;
}): Promise<ForwardQuote> {
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchFn);
  const r = await fetchFn(`${opts.irisUrl.replace(/\/$/, "")}/v2/quote/burn/usdc/${SEI_DOMAIN}/${BASE_DOMAIN}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      amount: opts.amount.toString(),
      feeToken: SEI_USDC,
      requests: [{ type: "FORWARD", params: { destinationCaller: opts.wrapper, hookData: opts.hookData } }],
    }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(`Iris forward quote failed (HTTP ${r.status}): ${body?.error ?? body?.errorCode ?? "unknown"}`);
  }
  if (typeof body.signedQuote !== "string" || !/^\d+$/.test(String(body.feeTotalAmount))) {
    throw new Error("Iris forward quote response is missing signedQuote/feeTotalAmount");
  }
  return {
    fee: BigInt(body.feeTotalAmount),
    signedQuote: body.signedQuote as Hex,
    expiresAt: typeof body.expiry?.expiresAt === "number" ? body.expiry.expiresAt : null,
  };
}

/** Generic forwarding-fee estimate (no wrapper simulation) — the fixed-point seed. */
export async function estimateForwardFee(opts: { irisUrl: string; fetchFn?: FetchFn }): Promise<bigint> {
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchFn);
  const r = await fetchFn(
    `${opts.irisUrl.replace(/\/$/, "")}/v2/burn/USDC/fees/${SEI_DOMAIN}/${BASE_DOMAIN}?forward=true`,
  );
  const body = await r.json().catch(() => null);
  if (!r.ok || !Array.isArray(body)) throw new Error(`Iris fee estimate failed (HTTP ${r.status})`);
  const std = body.find((f: any) => f.finalityThreshold === 2000) ?? body[0];
  const med = std?.forwardFee?.med;
  if (typeof med !== "number" || !(med > 0)) throw new Error("Iris fee estimate has no forwardFee.med");
  return BigInt(Math.ceil(med));
}

export interface IrisMessage {
  status: string;
  message: Hex | null;
  attestation: Hex | null;
  forwardState: string | null;
  forwardTxHash: Hex | null;
}

export async function fetchIrisMessage(opts: {
  irisUrl: string; burnTxHash: string; fetchFn?: FetchFn;
}): Promise<IrisMessage | null> {
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchFn);
  const r = await fetchFn(
    `${opts.irisUrl.replace(/\/$/, "")}/v2/messages/${SEI_DOMAIN}?transactionHash=${opts.burnTxHash}`,
  );
  if (r.status === 404) return null;
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`Iris messages failed (HTTP ${r.status})`);
  const m = body?.messages?.[0];
  if (!m) return null;
  const hexOrNull = (v: unknown): Hex | null =>
    typeof v === "string" && v.startsWith("0x") && v.length > 2 ? (v as Hex) : null;
  return {
    status: String(m.status ?? "unknown"),
    message: hexOrNull(m.message),
    attestation: hexOrNull(m.attestation),
    forwardState: typeof m.forwardState === "string" ? m.forwardState : null,
    forwardTxHash: hexOrNull(m.forwardTxHash),
  };
}

// ------------------------------------------------------------------ prover

/** snarkjs prover over the circuit build files, hash-pinned to the web-served files.
 *  snarkjs is a solver dependency (same version as @batin/e2e); the SDK itself stays
 *  snarkjs-free and takes this as its injected Prover. */
export function createSnarkjsProver(opts: {
  wasmPath: string; zkeyPath: string; wasmSha256?: string; zkeySha256?: string;
}): Prover {
  for (const [path, want, label] of [
    [opts.wasmPath, opts.wasmSha256 ?? CIRCUIT_WASM_SHA256, "wasm"],
    [opts.zkeyPath, opts.zkeySha256 ?? CIRCUIT_ZKEY_SHA256, "zkey"],
  ] as const) {
    const got = createHash("sha256").update(readFileSync(path)).digest("hex");
    if (got !== want) {
      throw new Error(`circuit ${label} at ${path} hashes to ${got}, expected ${want}; refusing to prove`);
    }
  }
  let snarkjs: any = null;
  return async (input: Record<string, unknown>) => {
    snarkjs ??= (await import("snarkjs" as any)).default ?? (await import("snarkjs" as any));
    return snarkjs.groth16.fullProve(input, opts.wasmPath, opts.zkeyPath);
  };
}

// ------------------------------------------------------------------ executor

export interface CctpExecutorOptions {
  /** Solver Batin seed (one-time receiving keys derive from it). Never logged. */
  seed: Uint8Array;
  /** CCTP role key: Sei unshield recipient + burn + wrapper.execute self-relay.
   *  NOT the ASP poster and NOT the wrapper rescue owner (cold, offline). Never logged. */
  evmPrivateKey: Hex;
  wrapper: string;
  irisUrl: string;
  seiRpcUrl: string;
  baseRpcUrl: string;
  /** Batin gas sponsor; tops up solver SEI when low (requires >= 0.5 USDC held).
   *  Optional if the operator keeps a SEI gas float on the solver wallet. */
  sponsorUrl?: string;
  /** Batin relayer; only used for the low-SEI-gas unshield fallback (min fee applies). */
  relayerUrl: string;
  feeCapUsdc: string;
  /** Depth-27 prover for the Base pool shield. */
  prover: Prover;
  /** Legacy depth-20 prover for the Sei unshield. Defaults to prover (tests). */
  seiProver?: Prover;
  fetchFn?: FetchFn;
  pollMs?: number;
  /** How long to wait for Circle forwarding before self-relaying execute(). */
  forwardTimeoutMs?: number;
  /** Receipt wait cap (serverless ticks pass a short value; stage state
   *  is persisted before each wait, so a timeout resumes, never re-burns). */
  receiptTimeoutMs?: number;
  log?: (msg: string) => void;
  /** Injectable for tests. Defaults to the real ASP approval helper. */
  approveDeposits?: typeof approveBaseSepoliaDeposits;
  /** How long a signed-quote fee stays reusable for pricing new quotes. Default 3 min. */
  feeCacheTtlMs?: number;
}

type StagePatch = Partial<CctpState>;

export class CctpPrivateBaseExecutor implements PrivateBaseAdapter {
  #o: Required<Omit<CctpExecutorOptions, "fetchFn" | "approveDeposits">> & CctpExecutorOptions;
  #account: ReturnType<typeof privateKeyToAccount>;
  #seiCache: PoolEventCache | null = null;
  #baseCache: PoolEventCache | null = null;
  /** Last exact signed-quote forwarding fee. The fee prices wrapper.execute gas and
   *  barely moves minute to minute or with amount, so it is safe to price new quotes
   *  from it briefly; the burn always re-quotes signed and drift is solver-absorbed. */
  #feeCache: { fee: bigint; at: number } | null = null;

  constructor(opts: CctpExecutorOptions) {
    this.#o = {
      pollMs: 5000,
      forwardTimeoutMs: 15 * 60_000,
      log: (m: string) => console.log(new Date().toISOString(), m),
      ...opts,
    } as any;
    this.#account = privateKeyToAccount(opts.evmPrivateKey);
  }

  get solverAddress(): string {
    return this.#account.address;
  }

  #sei(): PublicClient {
    return createPublicClient({ chain: ATLANTIC_2, transport: http(this.#o.seiRpcUrl, { timeout: 30_000, retryCount: 2 }) }) as PublicClient;
  }

  #base(): PublicClient {
    return createPublicClient({ chain: BASE_SEPOLIA, transport: http(this.#o.baseRpcUrl, { timeout: 30_000, retryCount: 2 }) }) as PublicClient;
  }

  async #seiWallet(keys: ReturnType<typeof invoiceKeys>): Promise<BatinWallet> {
    this.#seiCache ??= (await PoolEventCache.loadArchive(this.#sei()).catch(() => null)) ?? new PoolEventCache();
    return new BatinWallet(keys, { client: this.#sei(), prover: this.#o.seiProver ?? this.#o.prover, cache: this.#seiCache });
  }

  #baseWallet(keys: ReturnType<typeof invoiceKeys>): BatinWallet {
    this.#baseCache ??= new PoolEventCache(BASE_POOL, BASE_SEPOLIA_DEPLOYMENT.deployBlock);
    return new BatinWallet(keys, {
      client: this.#base(), prover: this.#o.prover, cache: this.#baseCache,
      pool: BASE_POOL, chainId: BASE_SEPOLIA_DEPLOYMENT.chainId,
      fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock, allowOtherPool: true,
      depth: 27, variableOutputs: true,
      useArchive: false, logChunk: 2000n,
    });
  }

  /** Builds the Base shield proof + hook for `payout` to the receiver. `me` is the quote's
   *  one-time keys (zero padding output); only the receiver can scan/spend the real note. */
  async #buildShieldHook(
    me: ReturnType<typeof invoiceKeys>, receiverBatinAddress: string, payout: bigint,
  ): Promise<{ hookData: Hex; commitments: [Hex, Hex]; proveMs: number }> {
    const wallet = this.#baseWallet(me);
    await wallet.sync();
    const tx = await wallet.shieldTo(ASSET_USDC, payout, decodeAddress(receiverBatinAddress));
    return {
      hookData: buildHookData(shieldPayloadFromProvedTx(tx)),
      commitments: tx.commitments.map(h32) as [Hex, Hex],
      proveMs: tx.proveMs,
    };
  }

  async quoteFee(input: {
    quoteId: string; invoiceRef: string | null; amountIn: string; receiverBatinAddress: string;
  }): Promise<{ fee: string; payoutAmount: string }> {
    const amountIn = BigInt(input.amountIn);
    const cap = BigInt(this.#o.feeCapUsdc);
    decodeAddress(input.receiverBatinAddress); // throws on a bad batin1 address
    // Fast path (was 17-51s): pricing a quote used to iterate Base wallet sync +
    // Groth16 shield proof + Circle signed quote up to 3x. None of that is needed to
    // price: the forwarding fee is wrapper-gas-driven and stable over minutes. Use
    // the cached exact signed fee when fresh; cold, use Circle's generic estimate
    // with a 15% buffer (observed: estimate 52169 vs signed wrapper fee 57110, so
    // the buffer stays conservative). Exact signed fees observed at burn time
    // refill the cache. (No background proof refresh: proving blocked the
    // solver event loop and slowed every other request.)
    // The burn always re-quotes signed; small drift is absorbed by the solver,
    // never taken from the receiver's payout.
    const ttl = this.#o.feeCacheTtlMs ?? 180_000;
    let fee: bigint;
    if (this.#feeCache && Date.now() - this.#feeCache.at < ttl) {
      fee = this.#feeCache.fee;
    } else {
      const estimate = await estimateForwardFee({ irisUrl: this.#o.irisUrl, fetchFn: this.#o.fetchFn });
      fee = (estimate * 115n + 99n) / 100n;
    }
    if (fee > cap) {
      throw new Error(`forwarding fee ${fee} exceeds the cap ${cap} USDC base units; refusing to quote`);
    }
    const payout = amountIn - fee;
    if (payout <= 0n) throw new Error("forwarding fee would eat the whole claim");
    return { fee: fee.toString(), payoutAmount: payout.toString() };
  }

  async execute(quote: Quote, onStage: (patch: StagePatch) => void | Promise<void>): Promise<{ txHash: string }> {
    const amountIn = BigInt(quote.amountIn);
    const payout = BigInt(quote.payoutAmount);
    const state: CctpState = quote.cctp ?? {
      stage: "quoted", unshieldTxHash: null, burnTxHash: null, forwardTxHash: null,
      selfRelayed: false, depositId: null, commitments: null, feePaid: null,
      intent: null, unshieldNonce: null, burnNonce: null, forwardNonce: null,
      burnIdempotencyKey: null, intentBlock: null,
    };
    const patch = async (p: StagePatch): Promise<void> => { Object.assign(state, p); await onStage(p); };
    const me = invoiceKeys(this.#o.seed, quote.invoiceRef ?? quoteRef(quote.id));
    let movedMoney = Boolean(state.unshieldTxHash || state.burnTxHash);
    try {
      // Intent-without-hash reconciliation (H1) before anything re-sends.
      await this.#reconcileIntent(quote, state, patch);
      movedMoney = Boolean(state.unshieldTxHash || state.burnTxHash);
      if (state.burnTxHash) {
        // A recorded burn that reverted on-chain (e.g. out of gas) moved nothing:
        // clear it and re-burn instead of waiting forever for a shield.
        const rc = await this.#sei().getTransactionReceipt({ hash: state.burnTxHash as Hex }).catch(() => null);
        if (rc && rc.status !== "success") {
          this.#o.log(`cctp ${quote.id}: recorded burn ${state.burnTxHash} reverted; re-burning`);
          // Reverted burn consumed its nonce; next burn takes a fresh one.
          await patch({ stage: "unshielded", burnTxHash: null, feePaid: null, intent: null, burnNonce: null });
        } else if (rc && rc.status === "success") {
          // Chain + Iris reconciliation for a recorded burn (H1).
          const iris = await fetchIrisMessage({
            irisUrl: this.#o.irisUrl, burnTxHash: state.burnTxHash, fetchFn: this.#o.fetchFn,
          }).catch(() => null);
          this.#o.log(`cctp ${quote.id}: burn ${state.burnTxHash} confirmed; Iris status ${iris?.status ?? "unknown"} forward ${iris?.forwardState ?? "unknown"}`);
        }
      }
      if (!state.burnTxHash) {
        await this.#unshield(quote, me, amountIn, state, patch);
        movedMoney = true;
        await this.#burn(quote, me, payout, state, patch);
      }
      const forwardTxHash = await this.#awaitShield(quote, state, patch);
      await this.#approve(quote, state, patch);
      return { txHash: forwardTxHash };
    } catch (err) {
      const e = err as Error & { definiteFailure?: boolean };
      // Before the unshield, a failure definitely moved nothing and the quote can fail
      // cleanly. After it, funds are in the solver/wrapper/CCTP pipeline: park the quote
      // for reconciliation/recovery instead of marking it failed (see header).
      if (!movedMoney && !state.unshieldTxHash && !state.burnTxHash) e.definiteFailure = true;
      throw e;
    }
  }


  /** Reconcile an intent-without-hash money step by deterministic nonce
   *  (H1). Outcomes: adopt the landed tx hash; prove the nonce is still
   *  unused (safe to re-send reusing the SAME nonce, so only one tx can
   *  ever land); or park (nonce consumed by an unfindable tx / no nonce
   *  recorded for a direct send). Never blind re-sends. */
  async #reconcileIntent(
    quote: Quote, state: CctpState, patch: (p: StagePatch) => Promise<void>,
  ): Promise<void> {
    const stage = state.intent?.stage;
    if (!stage) return;
    const spec = stage === "unshielding"
      ? { hash: state.unshieldTxHash, nonce: state.unshieldNonce, client: this.#sei(), hashField: "unshieldTxHash" as const }
      : stage === "burning"
        ? { hash: state.burnTxHash, nonce: state.burnNonce, client: this.#sei(), hashField: "burnTxHash" as const }
        : stage === "forwarding"
          ? { hash: state.forwardTxHash, nonce: state.forwardNonce, client: this.#base(), hashField: "forwardTxHash" as const }
          : null;
    if (!spec || spec.hash) {
      if (spec?.hash) await patch({ intent: null });
      return;
    }
    if (spec.nonce === null || spec.nonce === undefined) {
      // Relayer-submitted unshield: the note nullifier is the guard; the
      // unshield step itself checks spent-note + balance before re-acting.
      if (stage === "unshielding") { await patch({ intent: null }); return; }
      throw new Error(
        `private-Base ${stage} intent with no tx hash and no nonce for quote ${quote.id}; parked for manual reconciliation`,
      );
    }
    const client = spec.client as PublicClient;
    const head = await client.getBlockNumber();
    const from = state.intentBlock ? BigInt(state.intentBlock) : (head > 2000n ? head - 2000n : 0n);
    const scanFrom = head - from > 5000n ? head - 5000n : from;
    for (let start = scanFrom; start <= head; start += 20n) {
      const blocks = await Promise.all(
        Array.from({ length: 20 }, (_, i) => start + BigInt(i))
          .filter((n) => n <= head)
          .map((n) => client.getBlock({ blockNumber: n, includeTransactions: true }).catch(() => null)),
      );
      for (const block of blocks) {
        for (const tx of (block?.transactions ?? []) as any[]) {
          if (typeof tx === "object" && tx.from?.toLowerCase() === this.#account.address.toLowerCase()
            && Number(tx.nonce) === spec.nonce) {
            this.#o.log(`cctp ${quote.id}: reconciled ${stage} intent to landed tx ${tx.hash} (nonce ${spec.nonce})`);
            await patch({ [spec.hashField]: tx.hash, intent: null } as StagePatch);
            if (stage === "burning") {
              const iris = await fetchIrisMessage({
                irisUrl: this.#o.irisUrl, burnTxHash: tx.hash, fetchFn: this.#o.fetchFn,
              }).catch(() => null);
              this.#o.log(`cctp ${quote.id}: Iris for reconciled burn: ${iris?.status ?? "unknown"}`);
            }
            return;
          }
        }
      }
    }
    const count = await client.getTransactionCount({ address: this.#account.address });
    if (count <= spec.nonce) {
      // Nonce unused: the send never landed. Re-send reusing this nonce.
      this.#o.log(`cctp ${quote.id}: ${stage} nonce ${spec.nonce} unused on-chain; safe to re-send with same nonce`);
      await patch({ intent: null });
      return;
    }
    throw new Error(
      `private-Base ${stage} intent for quote ${quote.id}: nonce ${spec.nonce} consumed but tx not found in scan range; parked for manual reconciliation (not re-sent)`,
    );
  }

  async #unshield(
    quote: Quote, me: ReturnType<typeof invoiceKeys>, amountIn: bigint,
    state: CctpState, patch: (p: StagePatch) => Promise<void>,
  ): Promise<void> {
    const sei = this.#sei();
    const balanceOf = () => sei.readContract({
      address: SEI_USDC, abi: ERC20_ABI, functionName: "balanceOf", args: [this.#account.address],
    }) as Promise<bigint>;
    const wallet = await this.#seiWallet(me);
    await wallet.sync();
    const note = wallet.state!.notes.find(
      (n) => n.kind === "note" && n.note.tokenId === ASSET_USDC && n.note.amount === amountIn && !n.spent,
    );
    if (!note) {
      // Restart after the unshield landed: the note is spent and the USDC sits with the
      // solver. Only proceed if the balance actually covers payout + fee cap.
      const bal = await balanceOf();
      const need = BigInt(quote.payoutAmount) + BigInt(this.#o.feeCapUsdc);
      if (state.unshieldTxHash || bal >= need) {
        this.#o.log(`cctp ${quote.id}: one-time note already spent, solver Sei USDC ${bal}; skipping unshield`);
        await patch({ stage: "unshielded" });
        return;
      }
      throw new Error(`one-time note of ${amountIn} USDC not found unspent on Sei for quote ${quote.id}`);
    }
    await patch({
      stage: "unshielding",
      intent: { stage: "unshielding", at: new Date().toISOString() },
      intentBlock: (await sei.getBlockNumber().catch(() => 0n)).toString(),
    });
    const before = await balanceOf();
    const seiBal = await sei.getBalance({ address: this.#account.address });
    let hash: Hex | null = null;
    let expectedDelta = amountIn;
    // Solver-signed unshield when the SEI float plausibly covers it (~700k gas
    // at 55 gwei is ~0.04 SEI; the burn leg re-tops-up via the sponsor once
    // the unshielded USDC is held). The estimate guard below is authoritative:
    // if the real cost would drain the float, fall through to the relayer.
    if (seiBal >= 42_000_000_000_000_000n) {
      const tx = await wallet.unshield(ASSET_USDC, amountIn, this.#account.address);
      const w = createWalletClient({ account: this.#account, chain: ATLANTIC_2, transport: http(this.#o.seiRpcUrl) });
      // transact charges the pool leaf fee as msg.value; front it + gas.
      const leafFeeWei = transactValue("transact", await readLeafFeeWei(sei as never, DEPLOYMENT.pool));
      const { request } = await sei.simulateContract({
        address: DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "transact",
        args: callArgs(tx) as any, account: this.#account, value: leafFeeWei,
      });
      const gas = await sei.estimateContractGas({ ...(request as any), account: this.#account });
      const feeParams = await this.#seiFeeParams((gas * 115n) / 100n);
      if (feeParams.gas * feeParams.maxFeePerGas + leafFeeWei <= seiBal) {
        const nonce = state.unshieldNonce
          ?? await sei.getTransactionCount({ address: this.#account.address });
        await patch({ unshieldNonce: nonce });
        hash = await w.writeContract({ ...request, ...feeParams, nonce } as any);
      } else {
        this.#o.log(`cctp ${quote.id}: direct unshield gas estimate exceeds SEI float ${seiBal}; using relayer fallback`);
      }
    }
    if (!hash) {
      // Low SEI gas fallback: relayer submits, taking its minimum unshield fee from the
      // note. The solver must already hold that fee in USDC (operator top-up) so the
      // payout + forwarding fee still add up; the burn balance check enforces it.
      const fetchFn = this.#o.fetchFn ?? (fetch as unknown as FetchFn);
      const info = await fetchFn(`${this.#o.relayerUrl.replace(/\/$/, "")}/v1/info`)
        .then((r) => r.json()).catch(() => null);
      const relayer = typeof info?.relayer === "string" ? info.relayer : null;
      const minFee = BigInt(info?.minUnshieldFee?.["2"] ?? "50000");
      if (!relayer) throw new Error("solver Sei gas too low for direct unshield and relayer info unavailable");
      if (before < minFee) {
        throw new Error(
          `solver Sei gas ${seiBal} wei too low for direct unshield and solver USDC ${before} ` +
          `does not cover the relayer unshield fee ${minFee}; top up SEI or USDC and retry`,
        );
      }
      expectedDelta = amountIn - minFee;
      const tx = await wallet.unshield(ASSET_USDC, expectedDelta, this.#account.address, minFee, relayer);
      ({ hash } = await relayerSubmitter(this.#o.relayerUrl)(tx));
      this.#o.log(`cctp ${quote.id}: relayer unshield fallback, fee ${minFee}`);
    }
    await patch({ unshieldTxHash: hash, intent: null });
    const rc = await sei.waitForTransactionReceipt({ hash, timeout: this.#o.receiptTimeoutMs ?? 180_000 });
    if (rc.status !== "success") throw new Error(`Sei unshield reverted: ${hash}`);
    const after = await balanceOf();
    if (after - before < expectedDelta) {
      throw new Error(`Sei unshield ${hash} landed but solver USDC only rose by ${after - before}`);
    }
    await patch({ stage: "unshielded" });
    this.#o.log(`cctp ${quote.id}: unshielded ${amountIn} USDC on Sei (${hash})`);
  }

  async #burn(
    quote: Quote, me: ReturnType<typeof invoiceKeys>, payout: bigint,
    state: CctpState, patch: (p: StagePatch) => Promise<void>,
  ): Promise<void> {
    const { hookData, commitments } = await this.#buildShieldHook(me, quote.destinationAddress, payout);
    const cap = BigInt(this.#o.feeCapUsdc);
    const sei = this.#sei();
    // Approve payout + fee cap first; the signed quote expires in ~1-2 minutes, so it
    // is requested only right before the burn simulate/send below.
    const need = payout + cap;
    const bal = (await sei.readContract({
      address: SEI_USDC, abi: ERC20_ABI, functionName: "balanceOf", args: [this.#account.address],
    })) as bigint;
    if (bal <= payout) {
      throw new Error(`solver Sei USDC ${bal} does not cover payout ${payout} + forwarding fee for quote ${quote.id}`);
    }
    // Burn needs ~1.15M gas; the sponsor drip tops the float to ~0.064 SEI at
    // current prices, so ask for nearly that much or the burn cannot be sent.
    await this.#ensureSeiGas(quote, 62_000_000_000_000_000n);
    const wallet = createWalletClient({ account: this.#account, chain: ATLANTIC_2, transport: http(this.#o.seiRpcUrl) });
    const allowance = (await sei.readContract({
      address: SEI_USDC, abi: ERC20_ABI, functionName: "allowance",
      args: [this.#account.address, TOKEN_MESSENGER_WITH_FEES],
    })) as bigint;
    if (allowance < need) {
      const h = await wallet.writeContract({
        address: SEI_USDC, abi: ERC20_ABI, functionName: "approve", args: [TOKEN_MESSENGER_WITH_FEES, need],
        ...(await this.#seiFeeParams(150_000n)),
      } as any);
      const rc = await sei.waitForTransactionReceipt({ hash: h, timeout: this.#o.receiptTimeoutMs ?? 180_000 });
      if (rc.status !== "success") throw new Error(`Sei USDC approve reverted: ${h}`);
    }
    const burnNonce = state.burnNonce
      ?? await sei.getTransactionCount({ address: this.#account.address });
    await patch({
      stage: "burning", commitments, burnNonce,
      burnIdempotencyKey: burnIdempotencyKey(quote, commitments),
      intent: { stage: "burning", at: new Date().toISOString() },
      intentBlock: (await sei.getBlockNumber().catch(() => 0n)).toString(),
    });
    // Fresh signed quote per attempt: quotes expire in ~1-2 minutes and a bare revert
    // (expiry or RPC lag on the allowance) must not burn the whole window. Preflight is
    // a raw eth_call: simulateContract/estimateGas against this RPC hang on this call.
    let quoted: ForwardQuote | null = null;
    let hash: Hex | null = null;
    for (let attempt = 0; ; attempt++) {
      quoted = await requestForwardQuote({
        irisUrl: this.#o.irisUrl, amount: payout, hookData, wrapper: this.#o.wrapper, fetchFn: this.#o.fetchFn,
      });
      this.#feeCache = { fee: quoted.fee, at: Date.now() };
      if (quoted.fee > cap || payout + quoted.fee > bal) {
        throw new Error(`forwarding fee ${quoted.fee} exceeds cap ${cap} or solver balance ${bal} at burn time; funds held by solver, re-issue manually`);
      }
      const args = [
        payout, BASE_DOMAIN, addressToBytes32(this.#o.wrapper), SEI_USDC,
        addressToBytes32(this.#o.wrapper), hookData,
        { signedQuote: quoted.signedQuote, refundAddress: this.#account.address },
      ] as const;
      try {
        const data = encodeFunctionData({
          abi: TOKEN_MESSENGER_WITH_FEES_ABI, functionName: "depositForBurnWithHookAndFees", args: args as any,
        });
        await sei.call({ to: TOKEN_MESSENGER_WITH_FEES, data, account: this.#account.address });
        this.#o.log(`cctp ${quote.id}: burn preflight ok, fee ${quoted.fee}, sending`);
        hash = await wallet.writeContract({
          address: TOKEN_MESSENGER_WITH_FEES, abi: TOKEN_MESSENGER_WITH_FEES_ABI,
          functionName: "depositForBurnWithHookAndFees", args: args as any,
          nonce: burnNonce, // deterministic: retries/re-sends reuse it (H1)
          ...(await this.#seiFeeParams(1_220_000n)), // actual burn ~1.146M gas; cap tight so the sponsor-sized float covers gas*maxFee upfront
        } as any);
        break;
      } catch (e: any) {
        this.#o.log(`cctp ${quote.id}: burn attempt ${attempt} failed data=${e?.cause?.data ?? e?.data ?? "none"} msg=${String(e?.shortMessage ?? e?.message).slice(0, 160)}`);
        if (attempt >= 4) throw e;
        await sleep(2000);
      }
    }
    await patch({ stage: "burned", burnTxHash: hash, feePaid: quoted.fee.toString(), intent: null });
    const rc = await sei.waitForTransactionReceipt({ hash, timeout: this.#o.receiptTimeoutMs ?? 180_000 });
    if (rc.status !== "success") throw new Error(`CCTP burn reverted: ${hash}`);
    this.#o.log(
      `cctp ${quote.id}: burned ${payout} USDC on Sei, upfront fee ${quoted.fee} (quoted ${quote.fee}), burn ${hash}`,
    );
  }

  /** Explicit gas + fee cap for Sei txs: viem's default maxFeePerGas (2x base fee)
   *  makes the allowance check reject txs the balance can actually pay for. */
  async #seiFeeParams(gasCap: bigint): Promise<{ gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    const sei = this.#sei();
    const gasPrice = await sei.getGasPrice();
    // Effective price on Atlantic-2 is the base fee (50 gwei; gasPrice quotes
    // 55). Capping maxFee near base fee keeps gas*maxFee within the small SEI
    // float the sponsor drip provides, instead of rejecting sendable txs.
    let maxFeePerGas = gasPrice;
    try {
      const block = await sei.getBlock();
      if (block.baseFeePerGas) {
        const nearBase = block.baseFeePerGas + 2_000_000_000n;
        if (nearBase < maxFeePerGas) maxFeePerGas = nearBase;
      }
    } catch { /* fall back to gasPrice */ }
    return { gas: gasCap, maxFeePerGas, maxPriorityFeePerGas: 0n };
  }

  /** Unshield + burn are solver-signed on Sei, so the solver needs SEI gas. If it is
   *  low, ask the Batin sponsor (it requires the address to hold >= 0.5 USDC, true
   *  after an unshield or from a previous claim; otherwise keep a SEI float). */
  async #ensureSeiGas(quote: Quote, needWei: bigint): Promise<void> {
    const sei = this.#sei();
    const bal = await sei.getBalance({ address: this.#account.address });
    if (bal >= needWei) return;
    if (!this.#o.sponsorUrl) {
      throw new Error(`solver Sei gas ${bal} wei is too low to burn for quote ${quote.id} and no sponsorUrl configured`);
    }
    const fetchFn = this.#o.fetchFn ?? (fetch as unknown as FetchFn);
    const r = await fetchFn(this.#o.sponsorUrl, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: this.#account.address }),
    });
    const body = await r.json().catch(() => ({}));
    this.#o.log(`cctp ${quote.id}: sponsor gas http ${r.status} code ${body?.code ?? "?"} tx ${body?.hash ?? "none"}`);
    for (let i = 0; i < 30; i++) {
      if ((await sei.getBalance({ address: this.#account.address })) >= needWei) return;
      await sleep(2000);
    }
    throw new Error(`sponsor did not top up solver Sei gas for quote ${quote.id}`);
  }

  /** Waits for the wrapper shield to land on Base. Authoritative signal is the pool's
   *  DepositPending with our commitments from the wrapper; Iris forwardState is the
   *  progress signal. Falls back to self-relaying wrapper.execute (see header). */
  async #awaitShield(quote: Quote, state: CctpState, patch: (p: StagePatch) => Promise<void>): Promise<string> {
    if (state.depositId && state.forwardTxHash) return state.forwardTxHash;
    const base = this.#base();
    const deadline = Date.now() + this.#o.forwardTimeoutMs;
    let selfRelayed = state.selfRelayed;
    for (;;) {
      const deposit = await this.#findDeposit(state);
      if (deposit) {
        const iris = state.burnTxHash
          ? await fetchIrisMessage({ irisUrl: this.#o.irisUrl, burnTxHash: state.burnTxHash, fetchFn: this.#o.fetchFn }).catch(() => null)
          : null;
        const txHash = state.forwardTxHash ?? iris?.forwardTxHash ?? deposit.txHash;
        await patch({ stage: "forwarded", depositId: deposit.id.toString(), forwardTxHash: txHash, selfRelayed });
        this.#o.log(`cctp ${quote.id}: shielded on Base, pending deposit ${deposit.id}, forward tx ${txHash}`);
        return txHash;
      }
      const iris = state.burnTxHash
        ? await fetchIrisMessage({ irisUrl: this.#o.irisUrl, burnTxHash: state.burnTxHash, fetchFn: this.#o.fetchFn }).catch(() => null)
        : null;
      const attested = iris?.status === "complete" && iris.message && iris.attestation;
      const forwardingFailed = iris?.forwardState === "FAILED";
      if (attested && (forwardingFailed || Date.now() > deadline) && !selfRelayed) {
        this.#o.log(
          `cctp ${quote.id}: forwarding ${forwardingFailed ? "FAILED" : "timed out"}; self-relaying wrapper.execute`,
        );
        const base = this.#base();
        const forwardNonce = state.forwardNonce
          ?? await base.getTransactionCount({ address: this.#account.address });
        await patch({
          forwardNonce,
          intent: { stage: "forwarding", at: new Date().toISOString() },
          intentBlock: (await base.getBlockNumber().catch(() => 0n)).toString(),
        });
        const hash = await this.#selfRelay(iris!.message!, iris!.attestation!, forwardNonce);
        selfRelayed = true;
        await patch({ forwardTxHash: hash, selfRelayed: true, intent: null });
        continue; // loop back and confirm the deposit landed
      }
      if (Date.now() > deadline && !attested) {
        throw new Error(
          `CCTP attestation/forwarding did not complete for burn ${state.burnTxHash} within ${this.#o.forwardTimeoutMs}ms; ` +
          `retry execute() to resume, or self-relay wrapper.execute with the Iris message+attestation`,
        );
      }
      if (Date.now() > deadline && selfRelayed) {
        throw new Error(
          `wrapper shield did not land for quote ${quote.id} after self-relay; check ShieldSkipped/ShieldFailed ` +
          `events on wrapper ${this.#o.wrapper} and rescue+re-issue if funds are held there`,
        );
      }
      await sleep(this.#o.pollMs);
    }
  }

  async #findDeposit(state: CctpState): Promise<{ id: bigint; txHash: Hex } | null> {
    if (!state.commitments) return null;
    const base = this.#base();
    const head = await base.getBlockNumber();
    // Scan recent pool logs in 200-block chunks (public RPC cap), newest first. The
    // deposit lands minutes after the burn, so a bounded lookback is enough; on restart
    // after a long outage the persisted depositId short-circuits this entirely.
    const lookback = 200n * 60n;
    const from = head > lookback + BASE_SEPOLIA_DEPLOYMENT.deployBlock
      ? head - lookback
      : BASE_SEPOLIA_DEPLOYMENT.deployBlock;
    for (let hi = head; hi >= from; hi -= 200n) {
      const lo = hi - 199n > from ? hi - 199n : from;
      const logs = await base.getLogs({
        address: BASE_POOL, event: SHIELDED_ABI[0], fromBlock: lo, toBlock: hi,
      }).catch(() => []);
      for (const log of logs as any[]) {
        if (
          String(log.args.depositor).toLowerCase() === this.#o.wrapper.toLowerCase() &&
          String(log.args.commitment0).toLowerCase() === state.commitments[0].toLowerCase() &&
          String(log.args.commitment1).toLowerCase() === state.commitments[1].toLowerCase()
        ) {
          return { id: log.args.firstLeafIndex as bigint, txHash: log.transactionHash as Hex };
        }
      }
      if (lo === from) break;
    }
    return null;
  }

  /** Self-relay fallback: solver calls wrapper.execute itself. Atomic mint+shield inside
   *  the wrapper; solver pays Base gas, never holds the USDC. */
  async #selfRelay(message: Hex, attestation: Hex, nonce?: number): Promise<Hex> {
    const base = this.#base();
    const wallet = createWalletClient({ account: this.#account, chain: baseSepoliaChain, transport: http(this.#o.baseRpcUrl) });
    const { request } = await base.simulateContract({
      address: this.#o.wrapper as Hex, abi: WRAPPER_ABI, functionName: "execute",
      args: [message, attestation], account: this.#account,
    });
    const hash = await wallet.writeContract(
      (nonce === undefined ? request : { ...request, nonce }) as never);
    const rc = await base.waitForTransactionReceipt({ hash, timeout: this.#o.receiptTimeoutMs ?? 180_000 });
    if (rc.status !== "success") throw new Error(`wrapper.execute self-relay reverted: ${hash}`);
    for (const log of rc.logs) {
      if (log.address.toLowerCase() !== this.#o.wrapper.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: WRAPPER_ABI, data: log.data, topics: log.topics }) as any;
        if (ev.eventName === "ShieldSkipped" || ev.eventName === "ShieldFailed" || ev.eventName === "MintedZero") {
          throw new Error(
            `wrapper ${ev.eventName} in self-relay ${hash}; funds held by wrapper for owner rescue + re-issue`,
          );
        }
      } catch (e) {
        if (e instanceof Error && e.message.includes("funds held")) throw e;
      }
    }
    return hash;
  }

  /** Operator recovery: fetch the attested message for a burn and call wrapper.execute.
   *  Safe to call repeatedly; an already-executed message reverts in receiveMessage. */
  async recoverExecute(burnTxHash: string): Promise<Hex> {
    const iris = await fetchIrisMessage({ irisUrl: this.#o.irisUrl, burnTxHash, fetchFn: this.#o.fetchFn });
    if (!iris?.message || !iris.attestation || iris.status !== "complete") {
      throw new Error(`Iris has no complete attestation for burn ${burnTxHash} yet (status ${iris?.status ?? "none"})`);
    }
    return this.#selfRelay(iris.message, iris.attestation);
  }

  async #approve(quote: Quote, state: CctpState, patch: (p: StagePatch) => Promise<void>): Promise<void> {
    // Instant-shield pool (2026-12-21 redeploy): leaves inserted in the
    // wrapper shield tx; there is no ASP approval stage on Base anymore.
    if (state.stage === "approved") return;
    if (!state.depositId || !state.commitments) throw new Error(`no Base shield to confirm for quote ${quote.id}`);
    this.#o.log(`cctp ${quote.id}: Base shield instant, firstLeafIndex ${state.depositId}`);
    await patch({ stage: "approved" });
  }
}

/** Demo-mode stand-in: fixed near-zero fee, pretend execution. Never with real funds;
 *  buildSolver refuses demo mode with real payouts, and this adapter moves nothing. */
export class MockPrivateBaseAdapter implements PrivateBaseAdapter {
  async quoteFee(input: { amountIn: string }): Promise<{ fee: string; payoutAmount: string }> {
    const fee = 57227n; // observed wrapper forwarding fee, for a realistic demo quote
    const payout = BigInt(input.amountIn) - fee;
    if (payout <= 0n) throw new Error("forwarding fee would eat the whole claim");
    return { fee: fee.toString(), payoutAmount: payout.toString() };
  }

  async execute(quote: Quote, onStage: (patch: StagePatch) => void | Promise<void>): Promise<{ txHash: string }> {
    await onStage({
      stage: "approved", selfRelayed: false, depositId: "0", intent: null,
      forwardTxHash: "0x" + "00".repeat(32), feePaid: quote.fee,
    });
    return { txHash: "0x" + "00".repeat(32) };
  }
}
