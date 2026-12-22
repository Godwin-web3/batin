// High-level Stellar wallet: event-scan sync, shield, private transfer,
// claim links (create / claim / reclaim), unshield. Mirrors the EVM SDK
// BatinWallet API where the chains allow; differences:
//  - submission is direct Soroban invoke by a Stellar signer Keypair (no
//    relayer service yet; signer pays XLM fees, proof is the authorization
//    for transact, so the signer need not be the note owner);
//  - shield lands PENDING and needs ASP approval before it is spendable
//    (pass aspPoster to auto-approve in the MVP single-operator setup, or
//    call approveDeposits from the ASP operator);
//  - amounts are 7-decimal SAC units; asset 1 = XLM, 2 = USDC.
// Same seed -> same keys -> same batin1 address as the EVM wallet.
import { deriveKeys, encodeAddress, type AccountKeys, type Address } from "../keys.ts";
import { linkKeys } from "../link.ts";
import { nullifier } from "../poseidon.ts";
import { findLeaf, type OwnedNote } from "../scan.ts";
import type { Prover } from "../tx.ts";
import { resolveStellarConfig, stellarAssetConfig, type StellarConfig } from "./config.ts";
import { fetchStellarPoolEvents, stellarPoolEventsFromRaw, type StellarPoolEvents } from "./events.ts";
import { syncStellarPoolEvents } from "../stellar-archive/index.ts";
import { stellarProvedTxToJSON } from "./relay.ts";
import {
  buildStellarTx, normalizeBatinAddress, planStellarClaim, planStellarPay,
  planStellarShield, planStellarShieldTo, planStellarShieldToLink, planStellarUnshield,
  proveStellarTx, type StellarBuiltTx, type StellarProvedTx, type StellarTxPlan,
} from "./joinsplit.ts";
import {
  formatStellarLink, newStellarLink, parseStellarLink, stellarLinkCommitment,
  type StellarLink,
} from "./link.ts";
import { StellarPoolClient, type StellarKeypair, type StellarRpcServer } from "./pool.ts";
import { scanStellarEvents, type StellarScanResult } from "./scan.ts";

export interface BatinStellarWalletOptions {
  /** resolveStellarConfig overrides (pool, rpcUrl, deployLedger...). Testnet only. */
  config?: Partial<StellarConfig>;
  /** Required for writes: injected Groth16 prover, like the EVM SDK. */
  prover?: Prover & { verify?: (proof: never, publicSignals: bigint[]) => Promise<boolean> };
  /** Default Stellar Keypair submitting txs / paying XLM fees. */
  signer?: StellarKeypair;
  /** Keypair; if set, shield auto-approves (MVP operator setup). Keep the ASP
   *  key separate from any relayer key in a real deployment. */
  aspPoster?: StellarKeypair;
  /** Injectable Soroban RPC server (tests). */
  rpcServer?: StellarRpcServer;
  /** Archive API URL (/api/stellar-events/v1): sync = archive + RPC tail,
   *  so balance works after deploy ledger leaves RPC retention (~7 days). */
  archiveUrl?: string;
  /** Funded G... used only as simulation source for view calls (relayer). */
  viewSource?: string;
  /** Sponsored submission: receives stellarProvedTxToJSON, returns hash.
   *  When set, transact needs no signer (solver pays XLM, fee 0 in proof). */
  submitter?: (txJson: unknown) => Promise<{ hash: string; ledger?: number | null }>;
}

export type StellarClaimResult =
  | { status: "claimed"; hash: string; ledger: number | null; note: OwnedNote }
  | { status: "already-claimed" }
  | { status: "not-found" }
  | { status: "wrong-network" };

export class BatinStellarWallet {
  keys: AccountKeys;
  cfg: StellarConfig;
  prover: BatinStellarWalletOptions["prover"];
  signer: StellarKeypair | undefined;
  aspPoster: StellarKeypair | undefined;
  pool: StellarPoolClient;
  archiveUrl?: string;
  viewSource?: string;
  submitter?: BatinStellarWalletOptions["submitter"];
  state: StellarScanResult | null = null; // last scan result
  events: StellarPoolEvents | null = null; // last fetch result

  constructor(seedOrKeys: Uint8Array | AccountKeys, opts: BatinStellarWalletOptions = {}) {
    this.keys = seedOrKeys instanceof Uint8Array ? deriveKeys(seedOrKeys) : seedOrKeys;
    this.cfg = resolveStellarConfig(opts.config);
    this.prover = opts.prover;
    this.signer = opts.signer;
    this.aspPoster = opts.aspPoster;
    this.pool = new StellarPoolClient(this.cfg, { rpcServer: opts.rpcServer });
    this.archiveUrl = opts.archiveUrl;
    this.viewSource = opts.viewSource;
    this.submitter = opts.submitter;
  }

  /** Same batin1 address as the EVM wallet for the same seed. */
  get address(): string {
    return encodeAddress(this.keys);
  }

  private signerOrThrow(explicit?: StellarKeypair): StellarKeypair {
    const kp = explicit ?? this.signer;
    if (!kp) throw new Error("no Stellar signer: pass { signer } to the wallet or the call");
    return kp;
  }

  private proverOrThrow(): NonNullable<BatinStellarWalletOptions["prover"]> {
    if (!this.prover) throw new Error("no prover: pass { prover } (injected Groth16 prover, as in the EVM SDK)");
    return this.prover;
  }

  /**
   * Sync from pool events alone (getEvents from deployLedger): rebuild leaves,
   * trial-decrypt notes, compute balances. Verifies the event tree against
   * the pool's next_index/current_root when a signer is available for views.
   * Throws EventRetentionError when the deploy ledger ages out of RPC
   * retention (~7 days) rather than returning a partial balance.
   *
   * Fail closed on archive trust (audit H7): an archive is only a hint and
   * a forged one is self-consistent (its root_added comes from itself), so
   * syncing from an archive WITHOUT a view source to check the computed
   * root against the pool is refused. Pass signer/viewSource, or explicitly
   * opt out with verifyViews:false (tests/scripts only — balances from an
   * unverified archive must not be acted on).
   */
  async sync(opts: { fromLedger?: number; verifyViews?: boolean } = {}): Promise<StellarScanResult> {
    const binding = this.pool.localBinding();
    const view = this.signer ?? this.viewSource;
    if (this.archiveUrl && opts.fromLedger === undefined && !view && opts.verifyViews !== false)
      throw new Error(
        "Stellar archive sync needs a view source to verify the archive root against the pool " +
        "(pass signer/viewSource); refusing to trust an unverified archive");
    // RPC lag: retry briefly until events cover every leaf the pool reports.
    for (let attempt = 0; ; attempt++) {
      if (this.archiveUrl && opts.fromLedger === undefined) {
        const synced = await syncStellarPoolEvents({
          pool: this.cfg.pool, deployLedger: this.cfg.deployLedger,
          rpcUrl: this.cfg.rpcUrl, archiveUrl: this.archiveUrl,
        });
        this.events = stellarPoolEventsFromRaw(synced.events, synced.fromLedger, synced.latestLedger);
      } else {
        this.events = await fetchStellarPoolEvents(this.cfg, this.pool.rpc, { fromLedger: opts.fromLedger });
      }
      this.state = scanStellarEvents(this.events, this.keys, binding);
      if (opts.verifyViews === false || !view) return this.state;
      const [nextIndex, root] = await Promise.all([
        this.pool.nextIndex(view), this.pool.currentRoot(view),
      ]);
      if (BigInt(this.state.leaves.length) >= nextIndex) {
        if (this.state.root !== root) {
          throw new Error("event-scan root != pool current_root: event source inconsistent, refusing");
        }
        return this.state;
      }
      if (attempt >= 10) throw new Error("event index is behind the pool: retry sync later");
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  balance(tokenId: bigint): bigint {
    return this.state?.balances[BigInt(tokenId).toString()] ?? 0n;
  }
  balances(): Record<string, bigint> {
    return { ...(this.state?.balances ?? {}) };
  }

  private async prove(
    plan: StellarTxPlan, signerKp: StellarKeypair | string,
  ): Promise<{ built: StellarBuiltTx; proved: StellarProvedTx }> {
    const st = this.state ?? (await this.sync());
    const binding = this.pool.localBinding();
    const built = buildStellarTx(plan, this.keys, st.leaves, binding);
    // Local binding is deterministic from pool+passphrase; still cross-check
    // extDataHash/root on-chain when a view source is available.
    if (signerKp) {
      await this.pool.assertExtDataHash(signerKp, built);
      if (!(await this.pool.isKnownRoot(signerKp, built.root))) {
        throw new Error("local tree root unknown on-chain (root ring is 100): resync and retry");
      }
    }
    const proved = await proveStellarTx(built, this.proverOrThrow() as never);
    return { built, proved };
  }

  private async transact(plan: StellarTxPlan, signerKp: StellarKeypair | null, label: string) {
    const view = signerKp ?? this.viewSource ?? "";
    const { built, proved } = await this.prove(plan, view);
    let r: { hash: string; ledger: number | null; firstLeaf?: bigint | null };
    if (this.submitter && !signerKp) {
      const out = await this.submitter(stellarProvedTxToJSON(built, proved));
      r = { hash: out.hash, ledger: out.ledger ?? null, firstLeaf: null };
    } else if (signerKp) {
      r = await this.pool.transact(signerKp, built, proved, label);
    } else {
      throw new Error("no Stellar signer or sponsored submitter configured");
    }
    await this.sync();
    return { ...r, commitments: built.witness.commitments, proveMs: proved.proveMs };
  }
  private transactSigner(opts: { signer?: StellarKeypair }): StellarKeypair | null {
    if (opts.signer) return opts.signer;
    if (this.submitter) return null; // sponsored: solver pays XLM
    return this.signerOrThrow();
  }

  /**
   * Shield public SAC funds into own private balance. Signer = depositor.
   * With aspPoster configured (or passed), approves immediately and the note
   * is spendable on return; otherwise returns { depositId, pending: true }.
   */
  async shield(tokenId: bigint, amount: bigint, opts: { signer?: StellarKeypair; aspPoster?: StellarKeypair } = {}) {
    stellarAssetConfig(this.cfg, tokenId);
    const kp = this.signerOrThrow(opts.signer);
    await this.sync();
    const { built, proved } = await this.prove(planStellarShield(this.keys, tokenId, amount), kp);
    const r = await this.pool.shield(kp, built, proved);
    const asp = opts.aspPoster ?? this.aspPoster;
    if (!asp || r.depositId === null) {
      await this.sync();
      return { ...r, pending: true as const, commitments: built.witness.commitments };
    }
    const approval = await this.approveDeposits([r.depositId], { signer: asp });
    return { ...r, pending: false as const, approveTx: approval.hash, firstLeaf: approval.firstLeaf, commitments: built.witness.commitments };
  }

  /** Shield into someone else's Batin address. Same ASP semantics as shield(). */
  async shieldTo(
    tokenId: bigint, amount: bigint, to: string | Address,
    opts: { signer?: StellarKeypair; aspPoster?: StellarKeypair } = {},
  ) {
    stellarAssetConfig(this.cfg, tokenId);
    const kp = this.signerOrThrow(opts.signer);
    await this.sync();
    const { built, proved } = await this.prove(
      planStellarShieldTo(this.keys, tokenId, amount, normalizeBatinAddress(to)), kp);
    const r = await this.pool.shield(kp, built, proved);
    const asp = opts.aspPoster ?? this.aspPoster;
    if (!asp || r.depositId === null) {
      await this.sync();
      return { ...r, pending: true as const, commitments: built.witness.commitments };
    }
    const approval = await this.approveDeposits([r.depositId], { signer: asp });
    return { ...r, pending: false as const, approveTx: approval.hash, firstLeaf: approval.firstLeaf, commitments: built.witness.commitments };
  }

  /** ASP operator: approve pending deposits (commitments read from events). */
  async approveDeposits(depositIds: bigint[], opts: { signer?: StellarKeypair } = {}) {
    const kp = this.signerOrThrow(opts.signer);
    const ev = await fetchStellarPoolEvents(this.cfg, this.pool.rpc, {});
    const pairs = depositIds.map((id) => {
      const d = ev.deposits.find((x) => x.id === BigInt(id));
      if (!d) throw new Error(`deposit ${id} not found in pool events`);
      return [d.c0, d.c1] as [bigint, bigint];
    });
    const r = await this.pool.approve(kp, depositIds.map(BigInt), pairs);
    await this.sync();
    return r;
  }

  /** Refund own still-pending deposit. Signer = depositor. */
  async refund(depositId: bigint, opts: { signer?: StellarKeypair } = {}) {
    const r = await this.pool.refund(this.signerOrThrow(opts.signer), BigInt(depositId));
    await this.sync();
    return r;
  }

  /** Private transfer to a Batin address (batin1... or {ownerPub, viewPub}). */
  async transfer(
    tokenId: bigint, amount: bigint, to: string | Address,
    opts: { signer?: StellarKeypair; relayer?: string | null } = {},
  ) {
    stellarAssetConfig(this.cfg, tokenId);
    const kp = this.transactSigner(opts);
    const st = await this.sync();
    return this.transact(
      planStellarPay(this.keys, st.notes, tokenId, amount,
        { kind: "address", address: normalizeBatinAddress(to) }, opts.relayer ?? null),
      kp, "pool transact (private transfer)");
  }

  /**
   * Create a claim link funded from private balance (private transfer to a
   * link note). Returns { url, link, hash, ... }. The URL fragment is the
   * bearer secret — share it privately, never log it.
   */
  async createClaimLink(
    tokenId: bigint, amount: bigint,
    opts: { signer?: StellarKeypair; origin?: string; relayer?: string | null } = {},
  ) {
    stellarAssetConfig(this.cfg, tokenId);
    const kp = this.transactSigner(opts);
    const st = await this.sync();
    const link = newStellarLink(this.cfg.pool, tokenId, amount, this.cfg.network);
    const r = await this.transact(
      planStellarPay(this.keys, st.notes, tokenId, amount, { kind: "link", link }, opts.relayer ?? null),
      kp, "pool transact (create claim link)");
    const leaf = findLeaf(this.state!.leaves, stellarLinkCommitment(link));
    if (leaf < 0) throw new Error("claim-link tx landed but link leaf not found in scan");
    return { url: formatStellarLink(link, opts.origin), link, leafIndex: leaf, ...r };
  }

  /** Create a claim link funded directly from public SAC balance (shield to
   *  link note; claimable after ASP approval — auto-approves if aspPoster set). */
  async shieldToClaimLink(
    tokenId: bigint, amount: bigint,
    opts: { signer?: StellarKeypair; aspPoster?: StellarKeypair; origin?: string } = {},
  ) {
    stellarAssetConfig(this.cfg, tokenId);
    const kp = this.signerOrThrow(opts.signer);
    await this.sync();
    const link = newStellarLink(this.cfg.pool, tokenId, amount, this.cfg.network);
    const { built, proved } = await this.prove(planStellarShieldToLink(this.keys, link), kp);
    const r = await this.pool.shield(kp, built, proved);
    const asp = opts.aspPoster ?? this.aspPoster;
    let approval: Awaited<ReturnType<BatinStellarWallet["approveDeposits"]>> | null = null;
    if (asp && r.depositId !== null) {
      approval = await this.approveDeposits([r.depositId], { signer: asp });
    } else {
      await this.sync();
    }
    return {
      url: formatStellarLink(link, opts.origin), link, ...r,
      pending: !approval, approveTx: approval?.hash ?? null,
    };
  }

  /**
   * Claim a Stellar claim link into own private balance (also sender reclaim).
   * Returns { status: "claimed", hash, note } | { status: "already-claimed" }
   * | { status: "not-found" } | { status: "wrong-network" }.
   */
  async claim(
    urlOrLink: string | StellarLink,
    opts: { signer?: StellarKeypair; relayer?: string | null } = {},
  ): Promise<StellarClaimResult> {
    const link = typeof urlOrLink === "string" ? parseStellarLink(urlOrLink) : urlOrLink;
    if (link.network !== this.cfg.network || link.pool !== this.cfg.pool) {
      return { status: "wrong-network" };
    }
    stellarAssetConfig(this.cfg, link.tokenId);
    const kp = this.transactSigner(opts);
    const view = kp ?? this.viewSource;
    const st = await this.sync();
    const cm = stellarLinkCommitment(link);
    const leaf = findLeaf(st.leaves, cm);
    if (leaf < 0) return { status: "not-found" };
    const nf = nullifier(cm, BigInt(leaf), linkKeys(link.linkSecret).spendKey);
    if (view && await this.pool.isSpent(view, nf)) return { status: "already-claimed" };
    let r: Awaited<ReturnType<BatinStellarWallet["transact"]>>;
    try {
      r = await this.transact(planStellarClaim(this.keys, link, leaf, opts.relayer ?? null), kp,
        "pool transact (claim link)");
    } catch (e) {
      if (view && await this.pool.isSpent(view, nf).catch(() => false)) return { status: "already-claimed" };
      throw e;
    }
    const note = this.state!.notes.find(
      (n) => n.commitment === r.commitments[0] && n.kind === "note" && !n.spent);
    if (!note) throw new Error("claim tx landed but scanner did not accept the output note");
    return { status: "claimed", hash: r.hash, ledger: r.ledger, note };
  }

  /** Unshield to a Stellar recipient (G.../C...). Recipient needs a trustline
   *  for USDC. Optional fee to relayer (relayer must be the signer, see pool.ts). */
  async unshield(
    tokenId: bigint, amount: bigint, recipient: string,
    opts: { signer?: StellarKeypair; fee?: bigint; relayer?: string | null } = {},
  ) {
    stellarAssetConfig(this.cfg, tokenId);
    const kp = this.transactSigner(opts);
    const st = await this.sync();
    return this.transact(
      planStellarUnshield(this.keys, st.notes, tokenId, amount, recipient,
        opts.fee ?? 0n, opts.relayer ?? null),
      kp, "pool transact (unshield)");
  }
}
