// High-level wallet: sync by scan, pay via link, claim with race handling (Spec 10.2), unshield.
import type { PublicClient, Hex } from "viem";
import { PoolEventCache, ARCHIVE_URL } from "./cache.ts";
import { fetchPoolEvents, isKnownRoot, isSpent, DEPLOYMENT, RELAYER_URL } from "./chain.ts";
import { LEGACY_TREE_DEPTH } from "./constants.ts";
import { BATIN_POOL_ABI } from "./abi.ts";
import { scanEvents, scanEventsAsync, leavesOfEvents, findLeaf, type ScanResult, type OwnedNote } from "./scan.ts";
import { buildTx, proveTx, planShield, planShieldTo, planPay, planClaim, planUnshield, planExit, ZERO_ADDRESS, type OutputCountOpts, type Prover, type ProvedTx, type TxPlan } from "./tx.ts";
import { newLink, formatLink, parseLink, linkCommitment, linkKeys, type Link } from "./link.ts";
import { formatRequest, requestFor, type PaymentRequest } from "./request.ts";
import { nullifier } from "./poseidon.ts";
import type { AccountKeys, Address } from "./keys.ts";

/** Sends a proved tx somewhere (relayer HTTP or a direct wallet) and returns the tx hash. */
export type Submitter = (tx: ProvedTx) => Promise<{ hash: Hex }>;

// ------------------------------------------------------------------ wire format
export function provedTxToJSON(t: ProvedTx): any {
  return JSON.parse(JSON.stringify(t, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
}
export function provedTxFromJSON(j: any): ProvedTx {
  const B = (x: any) => BigInt(x);
  return {
    kind: j.kind,
    ...(j.outputCount === undefined ? {} : { outputCount: Number(j.outputCount) as 0 | 1 | 2 }),
    proof: { a: j.proof.a.map(B), b: j.proof.b.map((r: any[]) => r.map(B)), c: j.proof.c.map(B) },
    publicSignals: j.publicSignals.map(B), nullifiers: j.nullifiers.map(B), commitments: j.commitments.map(B),
    extAmount: B(j.extAmount), fee: B(j.fee), publicAssetId: B(j.publicAssetId),
    ext: j.ext, proveMs: Number(j.proveMs ?? 0),
  };
}

export function relayerSubmitter(baseUrl: string): Submitter {
  return async (tx) => {
    const r = await fetch(`${baseUrl.replace(/\/$/, "")}/v1/transact`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(provedTxToJSON(tx)),
    });
    const body: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new RelayerError(body.error ?? `relayer HTTP ${r.status}`, body.code);
    return { hash: body.hash };
  };
}

/** The relayer of the shared pool. Use this rather than standing up another. */
export function batinSubmitter(): Submitter {
  return relayerSubmitter(RELAYER_URL);
}
export class RelayerError extends Error {
  code?: string;
  constructor(msg: string, code?: string) {
    super(msg);
    this.code = code;
  }
}

export type ClaimResult =
  | { status: "claimed"; hash: Hex; note: OwnedNote }
  | { status: "already-claimed" } // R1/R2/R4: someone (sender or another device) spent it first
  | { status: "not-found" } // the paying transfer hasn't landed (or wrong pool)
  | { status: "wrong-network" };

export interface WalletOptions {
  client: PublicClient;
  prover: Prover;
  pool?: Hex;
  chainId?: bigint;
  fromBlock?: bigint;
  /** A different pool is a different anonymity set. Only a local test should set this. */
  allowOtherPool?: boolean;
  /** Keep events between syncs (servers). Without it every sync reads the whole history. */
  cache?: PoolEventCache;
  /** Start from the Batin event archive when there is no cache (default: true for the shared pool). */
  useArchive?: boolean;
  /** eth_getLogs block range per request (default 2000). Base Sepolia's public RPC caps it at 200. */
  logChunk?: bigint;
  /** Pool Merkle depth. Default: the shared Sei pool's depth
   *  (DEPLOYMENT.treeDepth, 27 since the 2026-12-24 redeploy); pass 20
   *  explicitly for a legacy depth-20 pool, with matching prover artifacts. */
  depth?: number;
  /** 12-input-circuit pool (outputCount / variable insertion / emergency exit).
   *  Default: true at depth 27, false at legacy depth 20. */
  variableOutputs?: boolean;
  /** Keep the uniform two-leaf shape for exact private payments/claims
   *  (default true). False saves a leaf and leaks the exact-spend shape bit. */
  padOutputs?: boolean;
}

function assertSharedPool(pool: string, chainId: bigint, allowOtherPool: boolean | undefined) {
  if (allowOtherPool) return;
  if (pool.toLowerCase() !== DEPLOYMENT.pool.toLowerCase() || chainId !== DEPLOYMENT.chainId) {
    throw new Error(`This SDK uses the Batin pool ${DEPLOYMENT.pool} on chain ${DEPLOYMENT.chainId}. Another pool is a separate anonymity set. Pass allowOtherPool only for a local test.`);
  }
}

/** The shared pool holds these two assets. 0 is "no public asset" inside a proof, not a balance. */
function assertAsset(tokenId: bigint) {
  // Registry assets only; whether THIS pool allowlists the id is enforced
  // on-chain (BadAsset) and by the caller's per-chain registry config.
  if (tokenId < 1n || tokenId > 4n) throw new Error("Asset must be native (1), USDC (2), USDG (3) or cNGN (4).");
}

export class BatinWallet {
  keys: AccountKeys;
  client: PublicClient;
  prover: Prover;
  pool: Hex;
  chainId: bigint;
  fromBlock: bigint;
  state?: ScanResult;
  cache?: PoolEventCache;
  useArchive: boolean;
  logChunk?: bigint;
  depth: number;
  variableOutputs: boolean;
  padOutputs: boolean;

  constructor(keys: AccountKeys, o: WalletOptions) {
    this.keys = keys;
    this.client = o.client;
    this.prover = o.prover;
    this.pool = o.pool ?? DEPLOYMENT.pool;
    this.chainId = o.chainId ?? DEPLOYMENT.chainId;
    this.fromBlock = o.fromBlock ?? DEPLOYMENT.deployBlock;
    this.cache = o.cache;
    this.useArchive = o.useArchive ?? (!o.allowOtherPool && o.fromBlock === undefined);
    this.logChunk = o.logChunk;
    this.depth = o.depth ?? (this.pool.toLowerCase() === DEPLOYMENT.pool.toLowerCase() ? DEPLOYMENT.treeDepth : LEGACY_TREE_DEPTH);
    this.variableOutputs = o.variableOutputs ?? this.depth === 27;
    this.padOutputs = o.padOutputs ?? true;
    assertSharedPool(this.pool, this.chainId, o.allowOtherPool);
  }

  get address(): Address {
    return { ownerPub: this.keys.ownerPub, viewPub: this.keys.viewPub };
  }

  /**
   * Recovery and refresh: view-key scan of the pool's events (memoised, so
   * repeat syncs only decrypt new leaves). With scan:false only the leaf
   * list is refreshed — finding a claim link needs no decryption at all,
   * and a fresh receiver should not trial-decrypt the whole pool to claim.
   */
  async sync(minBlock = 0n, opts: { scan?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<ScanResult> {
    // Public RPCs are load-balanced: a node can lag the one that returned our receipt. Retry until
    // the node has seen minBlock AND the events cover every leaf the pool reports (nextIndex).
    for (let attempt = 0; ; attempt++) {
      // Public nodes prune old logs, so the shared pool starts from the verified Batin archive.
      if (!this.cache && this.useArchive) this.cache = (await PoolEventCache.loadArchive(this.client, ARCHIVE_URL, this.pool, this.depth)) ?? undefined;
      const ev = this.cache ? await this.cache.update(this.client, minBlock, 30n, this.logChunk ?? 2000n) : await fetchPoolEvents(this.client, this.pool, this.fromBlock, this.logChunk, minBlock);
      const nextIndex = (await this.client.readContract({ address: this.pool, abi: BATIN_POOL_ABI, functionName: "nextIndex" })) as bigint;
      if (BigInt(ev.commitments.length) >= nextIndex || attempt >= 20) {
        if (BigInt(ev.commitments.length) < nextIndex) throw new Error("event index is behind the pool: retry sync later");
        if (opts.scan === false) {
          const leaves = leavesOfEvents(ev);
          this.state = this.state && this.state.leaves.length <= leaves.length
            ? { ...this.state, leaves }
            : { leaves, notes: [], deposits: [], balances: {}, scanned: 0 };
        } else {
          this.state = opts.onProgress
            ? await scanEventsAsync(ev, this.keys, this.chainId, this.pool, opts.onProgress)
            : scanEvents(ev, this.keys, this.chainId, this.pool);
        }
        return this.state;
      }
      this.cache?.rewind();
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  balance(tokenId: bigint): bigint {
    return this.state?.balances[tokenId.toString()] ?? 0n;
  }

  private outputOpts(): OutputCountOpts {
    return { variableOutputs: this.variableOutputs, padOutputs: this.padOutputs };
  }

  private async prove(plan: TxPlan): Promise<ProvedTx> {
    const st = this.state ?? (await this.sync());
    const built = buildTx(plan, this.keys, st.leaves, this.chainId, this.pool, this.depth);
    if (!(await isKnownRoot(this.client, built.root, this.pool))) throw new Error("local tree root unknown on-chain: resync");
    return proveTx(built, this.prover);
  }

  async shield(tokenId: bigint, amount: bigint): Promise<ProvedTx> {
    assertAsset(tokenId);
    return this.prove(planShield(this.keys, tokenId, amount, this.outputOpts()));
  }

  /** Shield public funds into someone else's Batin address (they never sign). The caller
   *  still pays the public amount; only `to` can scan and spend the resulting note. */
  async shieldTo(tokenId: bigint, amount: bigint, to: Address, blinding?: bigint): Promise<ProvedTx> {
    assertAsset(tokenId);
    return this.prove(planShieldTo(this.keys, tokenId, amount, to, blinding, this.outputOpts()));
  }

  /** Creates a claim link and the private transfer that funds it. Share the URL via the share sheet. */
  async createPaymentLink(tokenId: bigint, amount: bigint, relayer = ZERO_ADDRESS, origin?: string): Promise<{ url: string; link: Link; tx: ProvedTx }> {
    assertAsset(tokenId);
    const st = this.state ?? (await this.sync());
    const link = newLink(this.chainId, this.pool, tokenId, amount);
    const tx = await this.prove(planPay(this.keys, st.notes, tokenId, amount, { kind: "link", link }, relayer, this.outputOpts()));
    return { url: formatLink(link, origin), link, tx };
  }

  /** A request link. Nothing is proved and nothing moves; the payer does that later. */
  paymentRequest(opts: { tokenId?: bigint; amount?: bigint; label?: string } = {}, origin?: string): { url: string; request: PaymentRequest } {
    const request = requestFor(this.address, this.chainId, this.pool, opts);
    return { url: formatRequest(request, origin), request };
  }

  async payAddress(tokenId: bigint, amount: bigint, to: Address, relayer = ZERO_ADDRESS): Promise<ProvedTx> {
    assertAsset(tokenId);
    const st = this.state ?? (await this.sync());
    return this.prove(planPay(this.keys, st.notes, tokenId, amount, { kind: "address", address: to }, relayer, this.outputOpts()));
  }

  async unshield(tokenId: bigint, amount: bigint, recipient: Hex, fee = 0n, relayer: string = ZERO_ADDRESS): Promise<ProvedTx> {
    assertAsset(tokenId);
    const st = this.state ?? (await this.sync());
    return this.prove(planUnshield(this.keys, st.notes, tokenId, amount, recipient, fee, relayer, this.outputOpts()));
  }

  /**
   * Emergency exit: sweep up to two notes out inserting no leaves. Works even
   * if the tree is full. 12-input pools only; submit the result to the pool's
   * emergencyExit() (poolFunctionName routes it), never transact(). The exit
   * amount is the swept notes' total minus `fee`; repeat to exit more notes.
   */
  async emergencyExit(tokenId: bigint, recipient: Hex, fee = 0n, relayer: string = ZERO_ADDRESS): Promise<ProvedTx> {
    assertAsset(tokenId);
    if (!this.variableOutputs) throw new Error("emergency exit needs a 12-input pool (variableOutputs)");
    const st = this.state ?? (await this.sync());
    return this.prove(planExit(this.keys, st.notes, tokenId, recipient, fee, relayer));
  }

  /**
   * Claim (or, for the sender, reclaim) a link. Race handling per Spec 10.2:
   *  - nullifier already spent (event or on-chain read) -> "already-claimed", never a balance (R1, R2, R4)
   *  - a revert with NullifierSpent at submission -> "already-claimed"
   *  - proofs use the latest local root; old roots stay valid on-chain, so a stale root still lands (R5)
   *  - a copied proof can only land with identical effects, or fails (R3; bound relayer + extDataHash)
   *  - "claimed" is returned only after a fresh scan ACCEPTS the new note.
   */
  async claim(urlOrLink: string | Link, submit: Submitter, relayer = ZERO_ADDRESS): Promise<ClaimResult> {
    const link = typeof urlOrLink === "string" ? parseLink(urlOrLink) : urlOrLink;
    if (link.chainId !== this.chainId || link.pool.toLowerCase() !== this.pool.toLowerCase()) return { status: "wrong-network" };
    assertAsset(link.tokenId);
    const st = await this.sync(0n, { scan: false });
    const cm = linkCommitment(link);
    const leaf = findLeaf(st.leaves, cm);
    if (leaf < 0) return { status: "not-found" };
    const nf = nullifier(cm, BigInt(leaf), linkKeys(link.linkSecret).spendKey);
    if (await isSpent(this.client, nf, this.pool)) return { status: "already-claimed" };
    const tx = await this.prove(planClaim(this.keys, link, leaf, relayer, this.outputOpts()));
    if (await isSpent(this.client, nf, this.pool)) return { status: "already-claimed" };
    let hash: Hex;
    try {
      ({ hash } = await submit(tx));
    } catch (e: any) {
      if (/NullifierSpent/.test(String(e?.message ?? e) + String(e?.code ?? ""))) return { status: "already-claimed" };
      throw e;
    }
    const rc = await this.client.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") {
      if (await isSpent(this.client, nf, this.pool)) return { status: "already-claimed" };
      throw new Error(`claim tx reverted: ${hash}`);
    }
    const after = await this.sync(rc.blockNumber);
    const mine = after.notes.find((n) => n.commitment === tx.commitments[0] && n.kind === "note");
    if (!mine) throw new Error("claim tx landed but the scanner did not accept the output note");
    return { status: "claimed", hash, note: mine };
  }
}
