// Private Stellar claiming via CCTP (Sei Atlantic-2 -> Stellar testnet pool).
// TESTNET ONLY, unaudited. Mirrors the private-Base executor (src/cctp.ts)
// stage-for-stage; ported from the phase-2 spike route, proven live
// 2026-12-15 (0.5 USDC Sei burn -> mint_and_forward -> cctp_shield -> ASP
// approve -> receiver note decrypted exact).
//
// Flow: receiver claims a Sei USDC link into the solver's one-time Batin
// address (existing watcher intake — there is NO open claim endpoint). The
// solver then, with no destination inventory and no public payout address:
//   1. unshields the note on Sei to its own EVM address (watcher claim_seen
//      is the intake; same leg as private-Base),
//   2. burns on Sei via depositForBurnWithHook: mintRecipient =
//      destinationCaller = Circle CctpForwarder, hook carries the relayer
//      strkey + commitment0, maxFee = quoted CCTP fee exactly,
//   3. polls Iris, verifies the attested message against the signed quote
//      BEFORE minting (domains, forwarder pins, amount, maxFee, hook
//      recipient + commitment, mint >= payout),
//   4. mint_and_forward to the relayer's Stellar account, cctp_shield into
//      the pool (PENDING deposit, note encrypted to the receiver), then the
//      ASP poster (separate key) approves; the receiver's private Stellar
//      balance is live under the same seed/batin1 address.
//
// Recovery: quote.stellar persists every stage/tx hash/intent marker before
// and after each external tx. A crash with an intent marker but no tx hash
// at burn/mint/shield parks the quote in needsReconciliation instead of
// retrying blindly (a blind cctp_shield retry could double-deposit).
// Attestation timeout is resumable, never failed, never re-burns. Note
// blindings derive from the solver seed + quote id; nothing secret is
// persisted. Relayer and ASP poster are separate Stellar keys/accounts.

import { keccak_256 } from "@noble/hashes/sha3.js";
import fs from "node:fs";
import {
  createPublicClient, createWalletClient, http, parseAbi,
  type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as StellarSdk from "@stellar/stellar-sdk";
import {
  ASSET_USDC, ATLANTIC_2, BATIN_POOL_ABI, BatinWallet, DEPLOYMENT,
  PoolEventCache, callArgs, relayerSubmitter,
  type Prover,
} from "../../sdk/src/index.ts";
import { invoiceKeys } from "../../sdk/src/invoice.ts";
import {
  resolveStellarConfig, STELLAR_TESTNET,
} from "../../sdk/src/stellar/config.ts";
import {
  StellarPoolClient, type StellarKeypair,
} from "../../sdk/src/stellar/pool.ts";
import { quoteRef } from "./seiWatcher.ts";
import { SolverError } from "./errors.ts";
import { readLeafFeeWei, transactValue } from "./leafFee.ts";
import {
  buildStellarBurnArgs, computeStellarQuote, encryptStellarNotes,
  stellarNoteMaterial, verifyStellarMessageForQuote,
  SEI_TOKEN_MESSENGER_V2, STELLAR_TRUST_DISCLOSURE,
  type StellarRouteConfig,
} from "./stellarRoute.ts";
import type {
  PrivateStellarAdapter, Quote, StellarState,
} from "./types.ts";
import type { FetchFn } from "./cctp.ts";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Thrown when a quote must park for manual reconciliation (never auto-retry). */
export class StellarParkedError extends Error {
  needsReconciliation = true;
  constructor(message: string) {
    super(message);
    this.name = "StellarParkedError";
  }
}

/** External legs, injected so tests use mocks and production uses
 *  makeStellarRouteAdapters below. onBroadcast fires as soon as a tx hash
 *  exists so the executor persists it before confirmation. */
export interface StellarRouteAdapters {
  quoteFeeBps(): Promise<number>;
  unshield(quote: Quote, onBroadcast: (hash: string) => void | Promise<void>): Promise<{ txHash: string }>;
  burn(quote: Quote, onBroadcast: (hash: string) => void | Promise<void>): Promise<{ txHash: string }>;
  fetchAttestation(burnTxHash: string): Promise<{ message: string; attestation: string } | null>;
  mint(quote: Quote, onBroadcast: (hash: string) => void | Promise<void>): Promise<{ txHash: string; ledger?: number | null }>;
  shield(
    quote: Quote, enc: { enc0: Uint8Array; enc1: Uint8Array; messageHash: string },
    onBroadcast: (hash: string) => void | Promise<void>,
  ): Promise<{ txHash: string; depositId: bigint | string | null }>;
  approve(
    quote: Quote, onBroadcast: (hash: string) => void | Promise<void>,
  ): Promise<{ txHash: string | null; firstLeaf?: bigint | string | null }>;
  depositState?(depositId: string): Promise<number>;
}

export interface PrivateStellarExecutorOptions {
  /** Solver Batin seed (one-time receiving keys + note blindings derive from it). Never logged. */
  seed: Uint8Array;
  adapters: StellarRouteAdapters;
  poolId: string;
  /** Public relayer/ASP accounts (G...), for quotes/health. Keys live in adapters. */
  relayer: string;
  aspPoster: string;
  routeConfig: StellarRouteConfig;
  pollMs?: number;
  attestationTimeoutMs?: number;
  log?: (msg: string) => void;
}

type StagePatch = Partial<StellarState>;

export class PrivateStellarExecutor implements PrivateStellarAdapter {
  #o: PrivateStellarExecutorOptions;

  constructor(opts: PrivateStellarExecutorOptions) {
    // opts.relayer is the CCTP forward recipient (pool cctp_relayer). On the
    // deployed testnet pool that equals asp_poster (immutable constructor
    // config); key-file separation (sponsor/mint submitter vs operator) is
    // enforced in server.ts buildSolver, not here.
    this.#o = opts;
  }

  info(): Record<string, unknown> {
    return {
      privateStellarAvailable: true,
      network: "stellar-testnet",
      poolId: this.#o.poolId,
      relayer: this.#o.relayer,
      aspPoster: this.#o.aspPoster,
      cctpDomain: 27,
      sourceDomain: 16,
      minClaim: this.#o.routeConfig.minClaim6.toString(),
      maxClaim: this.#o.routeConfig.maxClaim6.toString(),
      serviceFee: this.#o.routeConfig.serviceFee6.toString(),
      trustDisclosure: STELLAR_TRUST_DISCLOSURE,
    };
  }

  async quoteFee(input: {
    quoteId: string; invoiceRef: string | null; amountIn: string; receiverBatinAddress: string;
  }): Promise<Awaited<ReturnType<PrivateStellarAdapter["quoteFee"]>>> {
    const minimumFeeBps = await this.#o.adapters.quoteFeeBps();
    const priced = computeStellarQuote({
      amount6: BigInt(input.amountIn), minimumFeeBps, config: this.#o.routeConfig,
    });
    // Note fixed at quote time; commitment0 rides in the CCTP hook.
    const note = stellarNoteMaterial({
      seed: this.#o.seed, quoteId: input.quoteId,
      receiverBatinAddress: input.receiverBatinAddress, payout7: priced.payout7,
    });
    return {
      fee: priced.fee6.toString(),
      payoutAmount: priced.payout6.toString(),
      payoutAmount7: priced.payout7.toString(),
      cctpFee: priced.cctpFee6.toString(),
      serviceFee: priced.serviceFee6.toString(),
      maxFee: priced.maxFee6.toString(),
      minimumFeeBps,
      commitment0: note.commitment0,
      commitment1: note.commitment1,
      poolId: this.#o.poolId,
      relayer: this.#o.relayer,
      aspPoster: this.#o.aspPoster,
      trustDisclosure: STELLAR_TRUST_DISCLOSURE,
    };
  }

  async execute(quote: Quote, onStage: (patch: StagePatch) => void | Promise<void>): Promise<{ txHash: string }> {
    const state = quote.stellar;
    if (!state) throw new Error("private-stellar quote has no stellar state; refusing to pay");
    const patch = async (p: StagePatch): Promise<void> => { Object.assign(state, p); await onStage(p); };
    const log = this.#o.log ?? ((m: string) => console.log(new Date().toISOString(), m));
    const pollMs = this.#o.pollMs ?? 5000;
    const attestationTimeoutMs = this.#o.attestationTimeoutMs ?? 30 * 60_000;
    const now = (): string => new Date().toISOString();
    const park = async (stage: string, message: string): Promise<never> => {
      await patch({ intent: state.intent }); // persist current state before parking
      log(`stellar ${quote.id} PARKED at ${stage}: ${message}`);
      throw new StellarParkedError(message);
    };

    try {
      // ---- watcher intake leg: unshield the one-time Sei note.
      // Idempotent by construction (adapter re-scans: spent note + balance
      // covers the burn = already unshielded), so a crash here resumes.
      if (state.stage === "quoted" || state.stage === "unshielding") {
        await patch({ stage: "unshielding", intent: { stage: "unshielding", at: now() } });
        const r = await this.#o.adapters.unshield(quote, async (hash) => {
          await patch({ txs: { ...state.txs, unshield: hash } });
        });
        await patch({
          stage: "unshielded", intent: null,
          txs: { ...state.txs, unshield: r.txHash },
        });
        log(`stellar ${quote.id}: unshielded on Sei (${r.txHash})`);
      }

      // ---- burn on Sei (solver wallet holds the unshielded USDC)
      if (state.stage === "unshielded" || state.stage === "burning") {
        if (state.intent?.stage === "burning" && !state.txs.burn) {
          await park("burning",
            "Crash after burn intent with no tx hash; check Sei wallet/allowance before retrying.");
        }
        await patch({ stage: "burning", intent: { stage: "burning", at: now() } });
        const r = await this.#o.adapters.burn(quote, async (hash) => {
          await patch({ txs: { ...state.txs, burn: hash } });
        });
        await patch({ stage: "burned", intent: null, txs: { ...state.txs, burn: r.txHash } });
        log(`stellar ${quote.id}: burned on Sei (${r.txHash})`);
      }

      // ---- Iris attestation (timeout = resumable, never failed, never re-burn)
      if (state.stage === "burned") {
        const deadline = Date.now() + attestationTimeoutMs;
        for (;;) {
          const att = await this.#o.adapters.fetchAttestation(state.txs.burn!);
          if (att?.message && att?.attestation) {
            // Verify BEFORE minting; mismatch aborts pre-mint.
            const verified = verifyStellarMessageForQuote(att.message, {
              amountIn: quote.amountIn, stellar: state,
            });
            await patch({
              stage: "attested",
              attestation: att,
              feeExecuted: verified.feeExecuted6.toString(),
              mintAmount7: verified.mint7.toString(),
              // Pool cctp_shield message_hash = keccak256(message) (spike proof).
              messageHash: "0x" + Buffer.from(
                keccak_256(Buffer.from(att.message.replace(/^0x/, ""), "hex")),
              ).toString("hex"),
            });
            break;
          }
          if (Date.now() > deadline) {
            throw new SolverError(
              "ATTESTATION_TIMEOUT",
              "Circle attestation not complete yet; execution resumes from the persisted burn (no re-burn).",
              503,
            );
          }
          await sleep(pollMs);
        }
      }

      // ---- mint_and_forward to the relayer
      if (state.stage === "attested" || state.stage === "minting") {
        if (state.intent?.stage === "minting" && !state.txs.mint) {
          await park("minting",
            "Crash after mint intent with no tx hash; check relayer USDC balance / message nonce before retrying.");
        }
        await patch({ stage: "minting", intent: { stage: "minting", at: now() } });
        const r = await this.#o.adapters.mint(quote, async (hash) => {
          await patch({ txs: { ...state.txs, mint: hash } });
        });
        await patch({ stage: "minted", intent: null, txs: { ...state.txs, mint: r.txHash } });
        log(`stellar ${quote.id}: minted to relayer (${r.txHash})`);
      }

      // ---- cctp_shield (relayer pulls payout7 into the pool, PENDING)
      if (state.stage === "minted" || state.stage === "shielding") {
        if (state.intent?.stage === "shielding" && !state.txs.cctpShield) {
          await park("shielding",
            "Crash after shield intent with no tx hash; a blind retry could double-deposit. Reconcile against pool deposit records / relayer balance first.");
        }
        await patch({ stage: "shielding", intent: { stage: "shielding", at: now() } });
        const { enc0, enc1 } = encryptStellarNotes({
          seed: this.#o.seed, quoteId: quote.id,
          receiverBatinAddress: quote.destinationAddress,
          payout7: BigInt(state.payoutAmount7), poolId: state.poolId,
          commitment0: state.commitment0, commitment1: state.commitment1,
        });
        const r = await this.#o.adapters.shield(
          quote, { enc0, enc1, messageHash: state.messageHash! },
          async (hash) => { await patch({ txs: { ...state.txs, cctpShield: hash } }); },
        );
        const depositId = r.depositId?.toString() ?? null;
        await patch({ txs: { ...state.txs, cctpShield: r.txHash }, depositId });
        if (depositId === null) {
          await park("shielding",
            "cctp_shield succeeded but returned no deposit id; reconcile from pool events before approving.");
        }
        await patch({ stage: "shielded", intent: null });
        log(`stellar ${quote.id}: shielded deposit=${depositId} (${r.txHash})`);
      }

      // ---- ASP approve (separate key; idempotent via deposit_state)
      if (state.stage === "shielded" || state.stage === "approving") {
        if (this.#o.adapters.depositState && state.depositId) {
          const depositState = await this.#o.adapters.depositState(state.depositId);
          if (depositState === 2) { // already approved (crash after approve tx)
            await patch({ stage: "approved", intent: null });
            return { txHash: state.txs.aspApprove ?? state.txs.cctpShield! };
          }
          if (depositState !== 1) {
            await park("approving",
              `Deposit ${state.depositId} state=${depositState} (expected 1 pending); not approving.`);
          }
        }
        await patch({ stage: "approving", intent: { stage: "approving", at: now() } });
        const r = await this.#o.adapters.approve(quote, async (hash) => {
          await patch({ txs: { ...state.txs, aspApprove: hash } });
        });
        await patch({
          stage: "approved", intent: null,
          txs: { ...state.txs, aspApprove: r.txHash ?? state.txs.aspApprove },
          firstLeaf: r.firstLeaf?.toString() ?? state.firstLeaf,
        });
        log(`stellar ${quote.id}: ASP approved firstLeaf=${state.firstLeaf} (${r.txHash})`);
      }

      if (state.stage === "approved") {
        return { txHash: state.txs.aspApprove ?? state.txs.cctpShield! };
      }
      throw new Error(`private-stellar execute ended at unexpected stage ${state.stage}`);
    } catch (err) {
      const e = err as Error & { definiteFailure?: boolean };
      // Before the unshield/burn, a failure definitely moved nothing and the
      // quote can fail cleanly. After money moved (or a park/timeout), the
      // solver keeps it in `paying` + needsReconciliation instead.
      const movedMoney = Boolean(state.txs.unshield || state.txs.burn || state.txs.mint || state.txs.cctpShield);
      if (!movedMoney && !(err instanceof StellarParkedError) &&
          !(err instanceof SolverError && err.code === "ATTESTATION_TIMEOUT")) {
        e.definiteFailure = true;
      }
      throw e;
    }
  }
}


/** Demo-mode stand-in: zero fee, pretend execution. Never with real funds;
 *  buildSolver refuses demo mode with real payouts, and this moves nothing. */
export class MockPrivateStellarAdapter implements PrivateStellarAdapter {
  #seed = new Uint8Array(32); // demo only: commitments are pretend
  async quoteFee(input: {
    quoteId: string; amountIn: string; receiverBatinAddress: string;
  }): Promise<Awaited<ReturnType<PrivateStellarAdapter["quoteFee"]>>> {
    const priced = computeStellarQuote({ amount6: BigInt(input.amountIn), minimumFeeBps: 0 });
    const note = stellarNoteMaterial({
      seed: this.#seed, quoteId: input.quoteId,
      receiverBatinAddress: input.receiverBatinAddress, payout7: priced.payout7,
    });
    return {
      fee: "0", payoutAmount: priced.payout6.toString(),
      payoutAmount7: priced.payout7.toString(), cctpFee: "0", serviceFee: "0",
      maxFee: "0", minimumFeeBps: 0,
      commitment0: note.commitment0, commitment1: note.commitment1,
      poolId: STELLAR_TESTNET.pool,
      relayer: "GDN2NMB3QIJARRLVVGDRYUCZ5T3PR6IWXJOAQHWFHFSLN3IUYD6NMRFE",
      aspPoster: "GDXWMAD535HQZNBCHEXNZOHSGOE3KSWF4F3SZ7NYRBRBBX3ENDLGDUVZ",
      trustDisclosure: STELLAR_TRUST_DISCLOSURE,
    };
  }
  async execute(
    quote: Quote, onStage: (patch: StagePatch) => void | Promise<void>,
  ): Promise<{ txHash: string }> {
    const zero = "00".repeat(32);
    await onStage({
      stage: "approved", intent: null, depositId: "0", firstLeaf: "0",
      feeExecuted: "0", mintAmount7: quote.stellar?.payoutAmount7 ?? null,
      txs: {
        unshield: "0x" + zero, burn: "0x" + zero, mint: zero,
        cctpShield: zero, aspApprove: zero,
      },
    });
    return { txHash: zero };
  }
  info(): Record<string, unknown> {
    return {
      privateStellarAvailable: true, demo: true, network: "stellar-testnet",
      poolId: STELLAR_TESTNET.pool, trustDisclosure: STELLAR_TRUST_DISCLOSURE,
    };
  }
}

// ------------------------------------------------------------ secret loading
/** Load a Stellar keypair from an env secret or a 0600 key file OUTSIDE the
 *  repo. File forms: bare S... seed, JSON {secret|stellarSecret}, or
 *  env-style KEY=S... lines. Refuses group/world-readable key files.
 *  The secret is never logged; only the public key may be. */
export function loadStellarKeypair(opts: {
  secret: string | null;
  keyFile: string | null;
  label: string;
  envNames: string[];
}): StellarKeypair {
  let raw: string | null = opts.secret?.trim() || null;
  if (!raw && opts.keyFile) {
    const mode = fs.statSync(opts.keyFile).mode & 0o777;
    if (mode & 0o077) {
      throw new Error(
        `${opts.label} key file ${opts.keyFile} is mode ${mode.toString(8)}; ` +
        "chmod 600 it (secrets live in 0600 files outside the repo). Refusing to start.",
      );
    }
    const text = fs.readFileSync(opts.keyFile, "utf8").trim();
    try {
      const j = JSON.parse(text) as Record<string, unknown>;
      raw = String(j.secret ?? j.stellarSecret ?? "");
    } catch {
      raw = text;
      for (const line of text.split("\n")) {
        const m = /^([A-Z0-9_]+)\s*=\s*(S[A-Z2-7]{55})\s*$/.exec(line.trim());
        if (m && opts.envNames.includes(m[1])) raw = m[2];
      }
    }
  }
  if (!raw || !/^S[A-Z2-7]{55}$/.test(raw)) {
    throw new Error(
      `${opts.label} needs ${opts.envNames[0]} or its key-file env var ` +
      "(Stellar testnet S... secret, 0600 file outside the repo). Refusing to start.",
    );
  }
  return StellarSdk.Keypair.fromSecret(raw);
}

// ------------------------------------------------------------ real adapters
const ERC20_ABI = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
]);
const MESSENGER_ABI = parseAbi([
  "function depositForBurnWithHook(uint256,uint32,bytes32,address,bytes32,uint256,uint32,bytes)",
]);

export interface StellarRealAdapterOptions {
  seed: Uint8Array;
  evmPrivateKey: Hex;
  irisUrl: string;
  seiRpcUrl: string;
  stellarRpcUrl: string;
  stellarHorizonUrl: string;
  poolId: string;
  forwarderId: string;
  relayerKp: StellarKeypair;
  aspKp: StellarKeypair;
  prover: Prover;
  sponsorUrl?: string;
  relayerUrl: string;
  feeCapUsdc: string;
  fetchFn?: FetchFn;
  log?: (msg: string) => void;
  /** Sei receipt wait cap (serverless ticks pass a short value). */
  receiptTimeoutMs?: number;
}

/**
 * Production adapters: Sei unshield/burn with the solver EVM wallet.
 * Key split vs immutable pool config: the deployed pool's asp_poster and
 * cctp_relayer are the SAME operator account (constructor-fixed, no setter),
 * so cctp_shield + ASP approve must sign with that operator/ASP key, and the
 * CCTP mint forwards to it. The separate relayer key submits mint_and_forward
 * and sponsors user transacts (stellarRelay.ts) and never holds the payout.
 * True on-chain role separation needs a pool redeploy (would orphan existing
 * testnet balances/links + archive) — documented limit, not done here.
 * Pool config is checked before shield/approve so a wrong key fails loudly.
 */
export function makeStellarRouteAdapters(
  opts: StellarRealAdapterOptions,
): StellarRouteAdapters {
  const log = opts.log ?? ((m: string) => console.log(new Date().toISOString(), m));
  const account = privateKeyToAccount(opts.evmPrivateKey);
  const cfg = resolveStellarConfig({
    pool: opts.poolId, rpcUrl: opts.stellarRpcUrl, horizonUrl: opts.stellarHorizonUrl,
  });
  const pool = new StellarPoolClient(cfg);
  const horizon = new StellarSdk.Horizon.Server(opts.stellarHorizonUrl);
  const relayer = opts.relayerKp.publicKey();
  const forwardRecipient = opts.aspKp.publicKey(); // pool cctp_relayer (see above)
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchFn);
  let seiCache: PoolEventCache | null = null;

  const sei = (): PublicClient =>
    createPublicClient({ chain: ATLANTIC_2, transport: http(opts.seiRpcUrl, { timeout: 30_000, retryCount: 2 }) }) as PublicClient;

  async function seiFeeParams(gasCap: bigint): Promise<{ gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }> {
    const client = sei();
    const gasPrice = await client.getGasPrice();
    let maxFeePerGas = gasPrice;
    try {
      const block = await client.getBlock();
      if (block.baseFeePerGas) {
        const nearBase = block.baseFeePerGas + 2_000_000_000n;
        if (nearBase < maxFeePerGas) maxFeePerGas = nearBase;
      }
    } catch { /* fall back to gasPrice */ }
    return { gas: gasCap, maxFeePerGas, maxPriorityFeePerGas: 0n };
  }

  async function ensureSeiGas(needWei: bigint, quoteId: string): Promise<void> {
    const client = sei();
    if ((await client.getBalance({ address: account.address })) >= needWei) return;
    if (!opts.sponsorUrl) {
      throw new Error(`solver Sei gas too low for quote ${quoteId} and no sponsorUrl configured`);
    }
    const r = await fetchFn(opts.sponsorUrl, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: account.address }),
    });
    const body = await r.json().catch(() => ({}));
    log(`stellar ${quoteId}: sponsor gas http ${r.status} code ${body?.code ?? "?"}`);
    for (let i = 0; i < 30; i++) {
      if ((await client.getBalance({ address: account.address })) >= needWei) return;
      await sleep(2000);
    }
    throw new Error(`sponsor did not top up solver Sei gas for quote ${quoteId}`);
  }

  async function poolConfigField(field: string): Promise<string | null> {
    try {
      const native = await pool.config(opts.relayerKp) as Record<string, unknown> | null;
      const v = native?.[field];
      return typeof v === "string" ? v : null;
    } catch {
      return null;
    }
  }

  return {
    async quoteFeeBps(): Promise<number> {
      const r = await fetchFn(`${opts.irisUrl.replace(/\/$/, "")}/v2/burn/USDC/fees/16/27`);
      if (!r.ok) throw new SolverError("IRIS_FEES", `Iris fee fetch HTTP ${r.status}`, 502);
      const fees = await r.json() as { finalityThreshold?: number; minimumFee?: number }[];
      const row = Array.isArray(fees)
        ? (fees.find((f) => f.finalityThreshold === 1000) ?? fees[0])
        : null;
      if (!row || typeof row.minimumFee !== "number") {
        throw new SolverError("IRIS_FEES", "Iris fee response missing minimumFee", 502);
      }
      return row.minimumFee;
    },

    // Watcher intake leg, mirroring private-Base: unshield the one-time
    // note to the solver EVM address. Idempotent: spent note + balance
    // covering the burn means a previous run already unshielded.
    async unshield(quote, onBroadcast) {
      const amountIn = BigInt(quote.amountIn);
      const client = sei();
      const balanceOf = (): Promise<bigint> => client.readContract({
        address: DEPLOYMENT.usdc, abi: ERC20_ABI, functionName: "balanceOf",
        args: [account.address],
      }) as Promise<bigint>;
      const me = invoiceKeys(opts.seed, quote.invoiceRef ?? quoteRef(quote.id));
      seiCache ??= (await PoolEventCache.loadArchive(client).catch(() => null)) ?? new PoolEventCache();
      const wallet = new BatinWallet(me, { client, prover: opts.prover, cache: seiCache });
      await wallet.sync();
      const note = wallet.state!.notes.find(
        (n) => n.kind === "note" && n.note.tokenId === ASSET_USDC &&
          n.note.amount === amountIn && !n.spent,
      );
      if (!note) {
        const bal = await balanceOf();
        const need = amountIn; // full amount burns; fee is destination-deducted
        if (quote.stellar?.txs.unshield || bal >= need) {
          log(`stellar ${quote.id}: one-time note already spent, solver Sei USDC ${bal}; skipping unshield`);
          return { txHash: quote.stellar?.txs.unshield ?? "" };
        }
        throw new Error(`one-time note of ${amountIn} USDC not found unspent on Sei for quote ${quote.id}`);
      }
      const before = await balanceOf();
      const seiBal = await client.getBalance({ address: account.address });
      let hash: Hex | null = null;
      let expectedDelta = amountIn;
      if (seiBal >= 42_000_000_000_000_000n) {
        const tx = await wallet.unshield(ASSET_USDC, amountIn, account.address);
        // transact charges the pool leaf fee as msg.value; front it + gas.
        const leafFeeWei = transactValue("transact", await readLeafFeeWei(client as never, DEPLOYMENT.pool));
        const { request } = await client.simulateContract({
          address: DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "transact",
          args: callArgs(tx) as never, account, value: leafFeeWei,
        } as never);
        const gas = await client.estimateContractGas({ ...(request as object), account } as never);
        const feeParams = await seiFeeParams((gas * 115n) / 100n);
        if (feeParams.gas * feeParams.maxFeePerGas + leafFeeWei <= seiBal) {
          const w = createWalletClient({ account, chain: ATLANTIC_2, transport: http(opts.seiRpcUrl) });
          hash = await w.writeContract({ ...request, ...feeParams } as never);
        } else {
          log(`stellar ${quote.id}: direct unshield gas exceeds SEI float; using relayer fallback`);
        }
      }
      if (!hash) {
        const info = await fetchFn(`${opts.relayerUrl.replace(/\/$/, "")}/v1/info`)
          .then((r) => r.json()).catch(() => null);
        const relayerAddr = typeof info?.relayer === "string" ? info.relayer : null;
        const minFee = BigInt(info?.minUnshieldFee?.["2"] ?? "50000");
        if (!relayerAddr) throw new Error("solver Sei gas too low for direct unshield and relayer info unavailable");
        if (before < minFee) {
          throw new Error(
            `solver Sei gas too low for direct unshield and solver USDC ${before} ` +
            `does not cover the relayer unshield fee ${minFee}; top up SEI or USDC and retry`,
          );
        }
        expectedDelta = amountIn - minFee;
        const tx = await wallet.unshield(ASSET_USDC, expectedDelta, account.address, minFee, relayerAddr);
        ({ hash } = await relayerSubmitter(opts.relayerUrl)(tx));
        log(`stellar ${quote.id}: relayer unshield fallback, fee ${minFee}`);
      }
      await onBroadcast(hash);
      const rc = await client.waitForTransactionReceipt({ hash, timeout: opts.receiptTimeoutMs ?? 180_000 });
      if (rc.status !== "success") throw new Error(`Sei unshield reverted: ${hash}`);
      const after = await balanceOf();
      if (after - before < expectedDelta) {
        throw new Error(`Sei unshield ${hash} landed but solver USDC only rose by ${after - before}`);
      }
      return { txHash: hash };
    },

    async burn(quote, onBroadcast) {
      const state = quote.stellar!;
      const amount6 = BigInt(quote.amountIn);
      const client = sei();
      if ((await client.getChainId()) !== 1328) throw new Error("not Sei Atlantic-2");
      const args = buildStellarBurnArgs({
        amount6, forwardRecipient, commitment: state.commitment0,
        maxFee6: BigInt(state.maxFee), minFinalityThreshold: 1000,
        forwarderId: opts.forwarderId, burnToken: DEPLOYMENT.usdc,
      });
      const bal = await client.readContract({
        address: DEPLOYMENT.usdc, abi: ERC20_ABI, functionName: "balanceOf",
        args: [account.address],
      }) as bigint;
      if (bal < amount6) {
        throw new SolverError(
          "INSUFFICIENT_SEI_USDC",
          `Solver holds ${bal} Sei USDC, quote needs ${amount6} to burn.`, 503,
        );
      }
      await ensureSeiGas(35_000_000_000_000_000n, quote.id); // approve 150k + burn 400k gas at ~55gwei ~= 0.03 SEI
      const wallet = createWalletClient({ account, chain: ATLANTIC_2, transport: http(opts.seiRpcUrl) });
      const allowance = await client.readContract({
        address: DEPLOYMENT.usdc, abi: ERC20_ABI, functionName: "allowance",
        args: [account.address, SEI_TOKEN_MESSENGER_V2 as Hex],
      }) as bigint;
      if (allowance < amount6) {
        const h = await wallet.writeContract({
          address: DEPLOYMENT.usdc, abi: ERC20_ABI, functionName: "approve",
          args: [SEI_TOKEN_MESSENGER_V2 as Hex, amount6],
          ...(await seiFeeParams(150_000n)),
        } as never);
        const rc = await client.waitForTransactionReceipt({ hash: h, timeout: opts.receiptTimeoutMs ?? 180_000 });
        if (rc.status !== "success") throw new Error(`Sei USDC approve reverted: ${h}`);
      }
      const { request } = await client.simulateContract({
        account, address: SEI_TOKEN_MESSENGER_V2 as Hex, abi: MESSENGER_ABI,
        functionName: "depositForBurnWithHook",
        args: [args.amount, args.destinationDomain, args.mintRecipient as Hex,
          args.burnToken as Hex, args.destinationCaller as Hex, args.maxFee,
          args.minFinalityThreshold, args.hookData as Hex],
      });
      const hash = await wallet.writeContract({
        ...request, account, chain: ATLANTIC_2, ...(await seiFeeParams(400_000n)),
      } as never);
      await onBroadcast(hash);
      const rc = await client.waitForTransactionReceipt({ hash, timeout: opts.receiptTimeoutMs ?? 180_000 });
      if (rc.status !== "success") throw new Error(`CCTP burn reverted: ${hash}`);
      log(`stellar ${quote.id}: burn ${hash} block=${rc.blockNumber} gas=${rc.gasUsed}`);
      return { txHash: hash };
    },

    async fetchAttestation(burnTxHash) {
      const r = await fetchFn(
        `${opts.irisUrl.replace(/\/$/, "")}/v2/messages/16?transactionHash=${burnTxHash}`,
      );
      if (r.status === 404) return null;
      if (!r.ok) throw new SolverError("IRIS_MESSAGES", `Iris messages HTTP ${r.status}`, 502);
      const j = await r.json().catch(() => ({}));
      const m = j.messages?.[0];
      if (m?.status === "complete" && m.attestation && m.attestation !== "PENDING") {
        return { message: m.message, attestation: m.attestation };
      }
      return null;
    },

    async mint(quote, onBroadcast) {
      const state = quote.stellar!;
      // Forward recipient (operator) needs a USDC trustline before mint lands.
      const acct = await horizon.loadAccount(forwardRecipient);
      const issuer = STELLAR_TESTNET.assets["2"].issuer!;
      const hasTrustline = (acct.balances as { asset_code?: string; asset_issuer?: string }[])
        .some((b) => b.asset_code === "USDC" && b.asset_issuer === issuer);
      if (!hasTrustline) {
        const tx = new StellarSdk.TransactionBuilder(acct, {
          fee: StellarSdk.BASE_FEE, networkPassphrase: StellarSdk.Networks.TESTNET,
        }).addOperation(StellarSdk.Operation.changeTrust({
          asset: new StellarSdk.Asset("USDC", issuer),
        })).setTimeout(120).build();
        tx.sign(opts.aspKp);
        await horizon.submitTransaction(tx);
        log(`stellar ${quote.id}: forward-recipient USDC trustline created`);
      }
      const r = await pool.invoke(opts.relayerKp, opts.forwarderId, "mint_and_forward", [
        StellarSdk.nativeToScVal(
          Buffer.from(state.attestation!.message.replace(/^0x/, ""), "hex"), { type: "bytes" }),
        StellarSdk.nativeToScVal(
          Buffer.from(state.attestation!.attestation.replace(/^0x/, ""), "hex"), { type: "bytes" }),
      ], "CctpForwarder mint_and_forward -> operator");
      await onBroadcast(r.hash);
      return { txHash: r.hash, ledger: r.ledger };
    },

    async shield(quote, enc, onBroadcast) {
      const state = quote.stellar!;
      const cctpRelayer = await poolConfigField("cctp_relayer");
      if (cctpRelayer && cctpRelayer !== forwardRecipient) {
        throw new Error(`pool cctp_relayer is ${cctpRelayer}, operator/ASP key is ${forwardRecipient}; refusing to shield`);
      }
      const r = await pool.cctpShield(opts.aspKp, {
        commitment0: BigInt(state.commitment0),
        commitment1: BigInt(state.commitment1),
        amount: BigInt(state.payoutAmount7),
        messageHash: Buffer.from(enc.messageHash.replace(/^0x/, ""), "hex"),
        enc0: enc.enc0, enc1: enc.enc1,
      });
      await onBroadcast(r.hash);
      return { txHash: r.hash, depositId: r.depositId };
    },

    async approve(quote, onBroadcast) {
      const state = quote.stellar!;
      const aspPoster = await poolConfigField("asp_poster");
      if (aspPoster && aspPoster !== opts.aspKp.publicKey()) {
        throw new Error(
          `pool asp_poster is ${aspPoster}, ASP key is ${opts.aspKp.publicKey()}; approve needs the ASP key`,
        );
      }
      const r = await pool.approve(
        opts.aspKp, [BigInt(state.depositId!)],
        [[BigInt(state.commitment0), BigInt(state.commitment1)]],
      );
      await onBroadcast(r.hash);
      return { txHash: r.hash, firstLeaf: r.firstLeaf };
    },

    async depositState(depositId) {
      return pool.depositState(opts.relayerKp, BigInt(depositId));
    },
  };
}

