// An incremental, serialisable copy of the pool's events. A long-running server (an MCP server, a
// webhook watcher, an x402 seller) keeps one and only reads new blocks on each sync, instead of the
// whole history. It holds public chain data only: no keys, no plaintext.
//
// Archive trust (Dave #7, docs/archive-trust.md): loadArchive checks the
// leaves hash to a root the pool knows — that authenticates commitments +
// leaf indices ONLY. Ciphertexts, nullifiers and deposit metadata in an
// archive are unauthenticated: a poisoned entry can hide a note (garbage
// ciphertext / fake nullifier) or fake a pending deposit, though it cannot
// fake a spendable note (scan recomputes the commitment) or move funds
// (the pool checks nullifiers/roots on-chain). What we CAN do: never let
// first-write-wins silently keep a poisoned entry — any later copy of the
// same deposit/leaf/approval that disagrees is a hard error, in merge(),
// fromArchive() and fromJSON(), so archive-vs-RPC disagreement in the
// overlap window fails loud instead of persisting. Entries older than the
// overlap are never re-read, so a poisoned archive entry there remains
// possible until a full resync from RPC; that residual is documented.
//
// Audit H7 completion: archives are HINTS, never authority. (1) Every
// archive/cache input is size-bounded before allocation (leafIndex, event
// count, ciphertext/body size). (2) RPC is authoritative on the overlap
// window: cached entries inside the re-read window that RPC does not
// report are dropped (fake nullifiers/deposits included — no more
// union-merge), and same-key/different-content conflicts drop the whole
// cache and resync from RPC instead of failing sync forever or keeping
// the poison. (3) loadArchive additionally verifies every archived
// nullifier and non-instant deposit against the pool contract before
// adopting the hint; any mismatch drops the hint (RPC fallback).
import { encodeAbiParameters, keccak256, type PublicClient, type Hex } from "viem";
import { fetchPoolEvents, DEPLOYMENT, isSpent } from "./chain.ts";
import { assertPoolEventsBounded, poolEventPages, type PoolEvents } from "./scan.ts";
import { b64url, fromB64url, from0x } from "./bytes.ts";
import { fullTreeRoot } from "./merkle.ts";
import { MAX_ARCHIVE_BYTES, MAX_ARCHIVE_EVENTS, MAX_CIPHERTEXT_BYTES, MAX_POOL_LEAVES, TREE_DEPTH } from "./constants.ts";
import { isKnownRoot } from "./chain.ts";
import { BATIN_POOL_ABI } from "./abi.ts";

/** The Batin event archive: verified public pool events, kept because public RPC nodes prune old logs. */
export const ARCHIVE_URL = "https://batin.online/api/events/v1";
interface RawLog { k: string; b: number; i: number; e: string; a: Record<string, string>; tx: string }

const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
// Content fingerprints for conflict detection. Volatile fields excluded:
// deposit outputCount (absent in archive format) and commitment block.
const depositFp = (d: PoolEvents["deposits"][number]) =>
  [d.depositor.toLowerCase(), d.assetId, d.amount, d.c0, d.c1, hexOf(d.enc0), hexOf(d.enc1)].join(":");
const commitmentFp = (c: PoolEvents["commitments"][number]) => c.cm + ":" + hexOf(c.enc);

const MAX_ARG_CHARS = 2 * MAX_CIPHERTEXT_BYTES + 2;
/** Strict bounded decimal -> bigint for untrusted archive fields. */
function boundedBigInt(v: unknown, what: string): bigint {
  if (typeof v !== "string" || !/^-?\d{1,78}$/.test(v))
    throw new Error(`bad ${what} in event archive/cache (archive bound)`);
  return BigInt(v);
}
function boundedLeafIndex(v: unknown): number {
  const n = typeof v === "string" && /^\d{1,10}$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 0 || n >= MAX_POOL_LEAVES)
    throw new Error(`leaf index ${String(v)} out of bounds: refusing (archive bound)`);
  return n;
}
function boundedEncHex(v: unknown): Uint8Array {
  if (typeof v !== "string" || v.length > MAX_ARG_CHARS || !/^0x(?:[0-9a-fA-F]{2})*$/.test(v))
    throw new Error("bad ciphertext in event archive (archive bound)");
  return from0x(v);
}
const isConflict = (e: unknown) => /conflicting .*event sources disagree|conflicting .*event source inconsistent/.test(String((e as Error)?.message ?? e));

/** Throw if one event set contains two different copies of the same
 *  deposit / approval / leaf (Dave #7: no silent first/last-write-wins). */
function assertNoConflicts(ev: PoolEvents): void {
  const check = <T>(arr: T[], key: (x: T) => string, fp: (x: T) => string, what: string) => {
    const seen = new Map<string, string>();
    for (const x of arr) {
      const prior = seen.get(key(x));
      if (prior !== undefined && prior !== fp(x))
        throw new Error(`conflicting ${what} ${key(x)}: event source inconsistent`);
      seen.set(key(x), fp(x));
    }
  };
  check(ev.deposits, (d) => String(d.id), depositFp, "deposit");
  check(ev.approved, (a) => String(a.id), (a) => String(a.firstLeafIndex), "approval");
  check(ev.commitments, (c) => String(c.leafIndex), commitmentFp, "leaf");
}

export class PoolEventCache {
  /** Last block included; events are complete from the deploy block up to here. */
  to: bigint;
  events: PoolEvents;
  pool: Hex;
  fromBlock: bigint;
  constructor(pool: Hex = DEPLOYMENT.pool, fromBlock: bigint = DEPLOYMENT.deployBlock, events?: PoolEvents, to?: bigint) {
    this.pool = pool;
    this.fromBlock = fromBlock;
    this.events = events ?? { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] };
    this.to = to ?? fromBlock - 1n;
  }

  /** Reads blocks after `to` (up to the head, or at least minBlock) and appends them. */
  /**
   * Reads new blocks and appends them. Public RPCs are load-balanced and a node can lag, so the last
   * `overlap` blocks are always read again and merged without duplicates.
   */
  async update(client: PublicClient, minBlock = 0n, overlap = 30n, chunk = 2000n): Promise<PoolEvents> {
    let head = await client.getBlockNumber();
    for (let i = 0; head < minBlock && i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      head = await client.getBlockNumber();
    }
    // A cache claiming to cover far beyond the head is poisoned (or for
    // another chain): drop it and resync rather than trusting its events
    // with no RPC overlap at all (H7). Small tolerance = lagging node.
    if (this.to > head + 10_000n) this.clear();
    let from = this.to + 1n - overlap;
    if (from > head + 1n - overlap) from = head + 1n - overlap;
    if (from < this.fromBlock) from = this.fromBlock;
    if (head < from) return this.events;
    const fetchMerge = async (start: bigint) => {
      // Bounded block pages (Duke B-04): merge each RPC page before reading
      // the next, so a >100k-event history syncs page by page.
      for (let a = start; a <= head; a += chunk) {
        const b = a + chunk - 1n > head ? head : a + chunk - 1n;
        this.merge(await fetchPoolEvents(client, this.pool, a, chunk, 0n, b), a);
      }
    };
    try {
      await fetchMerge(from);
    } catch (e) {
      if (!isConflict(e)) throw e;
      // Conflict = one source lied about history. Drop the whole cache
      // (archive hint included) and resync from RPC alone; if RPC cannot
      // cover the history (pruned), that error surfaces and the cache
      // stays empty — fail closed, never serve the conflicted copy (H7).
      this.clear();
      await fetchMerge(this.fromBlock);
    }
    this.to = head;
    return this.events;
  }

  /** Forget all cached events (lock/forget, or a poisoned cache). The next
   *  update() resyncs from the deploy block / archive hint. */
  clear(): void {
    this.events = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [], nullifierBlocks: new Map() };
    this.to = this.fromBlock - 1n;
  }

  /** Drops the newest blocks so the next update reads them again (after a lagging node). */
  rewind(blocks = 200n) {
    const to = this.to - blocks;
    this.to = to < this.fromBlock - 1n ? this.fromBlock - 1n : to;
  }

  private merge(f: PoolEvents, windowFrom?: bigint) {
    assertNoConflicts(f);
    for (const page of poolEventPages(f)) assertPoolEventsBounded(page, { untrustedPage: true });
    const e = this.events;
    // RPC is authoritative on the overlap window [windowFrom, head]:
    // a cached entry whose block lies in the window but which RPC does
    // not report is fake or reorged away — drop it, for every category
    // including nullifiers (previously union-merged forever, so one fake
    // archived nullifier hid a note permanently). Entries with no known
    // block (legacy cache JSON) and entries older than the window are
    // kept: that older-than-overlap residual is documented in
    // docs/archive-trust.md and loadArchive now checks nullifiers and
    // deposits on-chain before adopting a hint at all.
    if (windowFrom !== undefined) {
      const dropAbsent = <T extends { block?: bigint }>(arr: T[], fresh: T[], key: (x: T) => string): T[] => {
        const freshKeys = new Set(fresh.map(key));
        return arr.filter((x) => x.block === undefined || x.block < windowFrom || freshKeys.has(key(x)));
      };
      e.deposits = dropAbsent(e.deposits, f.deposits, (d) => String(d.id));
      e.approved = dropAbsent(e.approved, f.approved, (a) => String(a.id));
      e.refunded = dropAbsent(e.refunded, f.refunded, (r) => String(r.id));
      e.commitments = dropAbsent(e.commitments, f.commitments, (c) => String(c.leafIndex));
      const freshNfs = new Set(f.nullifiers.map(String));
      e.nullifiers = e.nullifiers.filter((n) => {
        const b = e.nullifierBlocks?.get(n);
        return b === undefined || b < windowFrom || freshNfs.has(String(n));
      });
      if (e.nullifierBlocks) {
        const kept = new Set(e.nullifiers.map(String));
        for (const n of [...e.nullifierBlocks.keys()]) if (!kept.has(String(n))) e.nullifierBlocks.delete(n);
      }
    }
    // Same key + same content = duplicate, dropped. Same key + different
    // content = sources disagree about history (e.g. poisoned archive entry
    // vs the RPC overlap re-read): throw, never first-write-wins (Dave #7).
    // update() catches this, drops the cache and resyncs from RPC (H7).
    const add = <T>(arr: T[], fresh: T[], key: (x: T) => string, fp: (x: T) => string, what: string) => {
      const seen = new Map(arr.map((x) => [key(x), fp(x)]));
      for (const x of fresh) {
        const prior = seen.get(key(x));
        if (prior !== undefined) {
          if (prior !== fp(x)) throw new Error(`conflicting ${what} ${key(x)}: event sources disagree (drop the cache and resync from RPC)`);
          continue;
        }
        arr.push(x); seen.set(key(x), fp(x));
      }
    };
    add(e.deposits, f.deposits, (d) => String(d.id), depositFp, "deposit");
    add(e.approved, f.approved, (d) => String(d.id), (a) => String(a.firstLeafIndex), "approval");
    add(e.refunded, f.refunded, (d) => String(d.id), () => "", "refund");
    add(e.commitments, f.commitments, (c) => String(c.leafIndex), commitmentFp, "leaf");
    const nfs = new Set(e.nullifiers.map(String));
    e.nullifierBlocks ??= new Map();
    for (const n of f.nullifiers) {
      if (!nfs.has(String(n))) { e.nullifiers.push(n); nfs.add(String(n)); }
      const b = f.nullifierBlocks?.get(n);
      if (b !== undefined) e.nullifierBlocks.set(n, b);
    }
    assertPoolEventsBounded(e);
  }

  toJSON(): string {
    const hx = (b: Uint8Array) => b64url(b);
    const e = this.events;
    const blk = (b?: bigint) => (b === undefined ? null : String(b));
    return JSON.stringify({
      v: 1, pool: this.pool, fromBlock: this.fromBlock.toString(), to: this.to.toString(),
      deposits: e.deposits.map((d) => [...[d.id, d.depositor, d.assetId, d.amount, d.c0, d.c1, hx(d.enc0), hx(d.enc1)].map(String), blk(d.block), d.instant ? 1 : 0]),
      approved: e.approved.map((a) => [String(a.id), String(a.firstLeafIndex), blk(a.block)]),
      refunded: e.refunded.map((r) => [String(r.id), blk(r.block)]),
      commitments: e.commitments.map((c) => [String(c.cm), c.leafIndex, hx(c.enc), blk(c.block)]),
      nullifiers: e.nullifiers.map(String),
      nullifierBlocks: [...(e.nullifierBlocks ?? [])].map(([n, b]) => [String(n), String(b)]),
    });
  }

  static fromJSON(s: string): PoolEventCache {
    if (typeof s !== "string" || s.length > MAX_ARCHIVE_BYTES)
      throw new Error("cache too large: refusing (archive bound)");
    const j = JSON.parse(s);
    if (j?.v !== 1) throw new Error("unknown cache version");
    for (const k of ["deposits", "approved", "refunded", "commitments", "nullifiers"])
      if (!Array.isArray(j[k]))
        throw new Error(`bad cache ${k}: refusing (archive bound)`);
    // Total may exceed one page (B-04); the 48MiB body cap bounds this
    // payload and validation below runs page by page.
    const blk = (v: unknown) => (v === null || v === undefined ? undefined : boundedBigInt(v, "block"));
    const enc = (v: unknown) => {
      if (typeof v !== "string" || v.length > 2 * MAX_CIPHERTEXT_BYTES)
        throw new Error("bad ciphertext in cache (archive bound)");
      const b = fromB64url(v);
      if (b.length > MAX_CIPHERTEXT_BYTES) throw new Error("ciphertext too large in cache (archive bound)");
      return b;
    };
    const ev: PoolEvents = {
      deposits: j.deposits.map((d: any[]) => ({ id: boundedBigInt(d[0], "deposit id"), depositor: String(d[1]).slice(0, 64), assetId: boundedBigInt(d[2], "asset id"), amount: boundedBigInt(d[3], "amount"), c0: boundedBigInt(d[4], "commitment"), c1: boundedBigInt(d[5], "commitment"), enc0: enc(d[6]), enc1: enc(d[7]), block: blk(d[8]), instant: d[9] === 1 || d[9] === "1" })),
      approved: j.approved.map((a: any[]) => ({ id: boundedBigInt(a[0], "approval id"), firstLeafIndex: boundedBigInt(a[1], "first leaf index"), block: blk(a[2]) })),
      // Legacy refunded entries are bare id strings (no block known).
      refunded: j.refunded.map((r: any) => Array.isArray(r)
        ? { id: boundedBigInt(r[0], "refund id"), block: blk(r[1]) }
        : { id: boundedBigInt(r, "refund id") }),
      commitments: j.commitments.map((c: any[]) => ({ cm: boundedBigInt(c[0], "commitment"), leafIndex: boundedLeafIndex(String(c[1])), enc: enc(c[2]), block: blk(c[3]) })),
      nullifiers: j.nullifiers.map((n: string) => boundedBigInt(n, "nullifier")),
      nullifierBlocks: new Map(
        (Array.isArray(j.nullifierBlocks) ? j.nullifierBlocks : [])
          .map((x: any[]) => [boundedBigInt(x[0], "nullifier"), boundedBigInt(x[1], "block")] as [bigint, bigint])),
    };
    assertNoConflicts(ev);
    for (const page of poolEventPages(ev)) assertPoolEventsBounded(page, { untrustedPage: true });
    return new PoolEventCache(j.pool, boundedBigInt(j.fromBlock, "fromBlock"), ev, boundedBigInt(j.to, "to"));
  }

  /** Reads the archive format (the web app's cache format). Not verified: use loadArchive. */
  static fromArchive(a: { v: number; pool: string; to: number; logs: RawLog[] }, fromBlock: bigint = DEPLOYMENT.deployBlock): PoolEventCache {
    if (a?.v !== 1 || !Array.isArray(a.logs) || a.logs.length > MAX_ARCHIVE_EVENTS
      || !Number.isInteger(a.to) || a.to < 0 || typeof a.pool !== "string" || a.pool.length > 64)
      throw new Error("not a Batin event archive (or over the archive bound)");
    const ev: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [], nullifierBlocks: new Map() };
    const seen = new Map<string, string>();
    for (const l of a.logs) {
      if (!l || typeof l.k !== "string" || l.k.length > 32 || !Number.isInteger(l.b) || l.b < 0
        || !Number.isInteger(l.i) || l.i < 0 || l.i > 100_000 || typeof l.e !== "string" || l.e.length > 32
        || typeof l.tx !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(l.tx)
        || !l.a || typeof l.a !== "object"
        || Object.values(l.a).some((v) => typeof v !== "string" || v.length > MAX_ARG_CHARS))
        throw new Error("malformed archive log: refusing (archive bound)");
      // Same log key + same content = duplicate, dropped. Same key +
      // different content = poisoned/inconsistent archive: refuse (Dave #7).
      const fp = JSON.stringify([l.b, l.i, l.e, l.a, l.tx]);
      const prior = seen.get(l.k);
      if (prior !== undefined) {
        if (prior !== fp) throw new Error(`conflicting archive log ${l.k}: archive sources disagree`);
        continue;
      }
      seen.set(l.k, fp);
      const x = l.a;
      const block = BigInt(l.b);
      switch (l.e) {
        case "DepositPending": ev.deposits.push({ id: boundedBigInt(x.id, "deposit id"), depositor: String(x.depositor).slice(0, 64), assetId: boundedBigInt(x.assetId, "asset id"), amount: boundedBigInt(x.amount, "amount"), c0: boundedBigInt(x.commitment0, "commitment"), c1: boundedBigInt(x.commitment1, "commitment"), enc0: boundedEncHex(x.encryptedOutput0), enc1: boundedEncHex(x.encryptedOutput1), block }); break;
        case "Shielded": {
          const first = boundedBigInt(x.firstLeafIndex, "first leaf index");
          ev.deposits.push({ id: first, depositor: String(x.depositor).slice(0, 64), assetId: boundedBigInt(x.assetId, "asset id"), amount: boundedBigInt(x.amount, "amount"), c0: boundedBigInt(x.commitment0, "commitment"), c1: boundedBigInt(x.commitment1, "commitment"), enc0: boundedEncHex(x.encryptedOutput0), enc1: boundedEncHex(x.encryptedOutput1), outputCount: x.outputCount === undefined ? undefined : boundedBigInt(x.outputCount, "output count"), block, instant: true });
          ev.approved.push({ id: first, firstLeafIndex: first, block });
          break;
        }
        case "DepositApproved": ev.approved.push({ id: boundedBigInt(x.id, "approval id"), firstLeafIndex: boundedBigInt(x.firstLeafIndex, "first leaf index"), block }); break;
        case "DepositRefunded": ev.refunded.push({ id: boundedBigInt(x.id, "refund id"), block }); break;
        case "NewCommitment": ev.commitments.push({ cm: boundedBigInt(x.commitment, "commitment"), leafIndex: boundedLeafIndex(x.leafIndex), enc: boundedEncHex(x.encryptedOutput), block }); break;
        case "NewNullifier": {
          const nf = boundedBigInt(x.nullifier, "nullifier");
          ev.nullifiers.push(nf);
          ev.nullifierBlocks!.set(nf, block);
          break;
        }
      }
    }
    assertNoConflicts(ev);
    assertPoolEventsBounded(ev);
    return new PoolEventCache(a.pool as Hex, fromBlock, ev, BigInt(a.to));
  }

  /** The archive hint, kept only if (a) its leaves hash to a root the pool
   *  knows, (b) every archived nullifier is spent on-chain, and (c) every
   *  non-instant deposit/approval/refund matches the pool's deposit record.
   *  Any failure drops the hint (null) and the caller resyncs from RPC.
   *  NOTE: ciphertexts stay unauthenticated (docs/archive-trust.md) — a
   *  poisoned ciphertext can hide a note until an RPC overlap/full resync
   *  replaces it; it cannot fake a spendable note or move funds. */
  static async loadArchive(client: PublicClient, url = ARCHIVE_URL, pool: Hex = DEPLOYMENT.pool, depth: number = TREE_DEPTH): Promise<PoolEventCache | null> {
    try {
      const r = await fetch(url, { cache: "no-store" } as RequestInit);
      if (!r.ok) return null;
      const body = await r.text();
      if (body.length > MAX_ARCHIVE_BYTES) return null;
      const c = PoolEventCache.fromArchive(JSON.parse(body));
      if (c.pool.toLowerCase() !== pool.toLowerCase()) return null;
      const byIndex = new Map(c.events.commitments.map((x) => [x.leafIndex, x.cm]));
      const leaves: bigint[] = [];
      for (let i = 0; i < byIndex.size; i++) {
        const cm = byIndex.get(i);
        if (cm === undefined) return null;
        leaves.push(cm);
      }
      if (!leaves.length || !(await isKnownRoot(client, fullTreeRoot(leaves, depth), pool))) return null;
      if (!(await verifyArchiveState(client, c.events, pool))) return null;
      c.pool = pool;
      return c;
    } catch {
      return null;
    }
  }
}

const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;

/** On-chain checks for the unauthenticated-by-root archive fields that CAN
 *  be checked cheaply: nullifiers spent, deposit records match. Batched;
 *  any mismatch or RPC failure = hint refused. */
async function verifyArchiveState(client: PublicClient, ev: PoolEvents, pool: Hex): Promise<boolean> {
  const checks: (() => Promise<boolean>)[] = [];
  for (const nf of new Set(ev.nullifiers))
    checks.push(async () => isSpent(client, nf, pool));
  const instantIds = new Set(ev.deposits.filter((d) => d.instant).map((d) => String(d.id)));
  const byId = new Map<string, { dep?: PoolEvents["deposits"][number]; approved: boolean; refunded: boolean }>();
  for (const d of ev.deposits) if (!d.instant) byId.set(String(d.id), { dep: d, approved: false, refunded: false });
  for (const a of ev.approved) if (!instantIds.has(String(a.id))) {
    const e = byId.get(String(a.id)) ?? { approved: false, refunded: false };
    e.approved = true; byId.set(String(a.id), e);
  }
  for (const r of ev.refunded) {
    const e = byId.get(String(r.id)) ?? { approved: false, refunded: false };
    e.refunded = true; byId.set(String(r.id), e);
  }
  for (const [id, e] of byId) checks.push(async () => {
    const d = (await client.readContract({ address: pool, abi: BATIN_POOL_ABI, functionName: "deposits", args: [BigInt(id)] })) as any;
    const arr = Array.isArray(d) ? d : [d.commitmentsHash, d.depositor, d.assetId, d.state, d.amount];
    if (e.dep) {
      const hash = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [h32(e.dep.c0), h32(e.dep.c1)]));
      if (hash.toLowerCase() !== String(arr[0]).toLowerCase()
        || e.dep.amount !== BigInt(arr[4]) || e.dep.assetId !== BigInt(arr[2])
        || e.dep.depositor.toLowerCase() !== String(arr[1]).toLowerCase()) return false;
    }
    const state = Number(arr[3]);
    if (e.approved && state !== 2) return false;
    if (e.refunded && state !== 3) return false;
    return true;
  });
  for (let i = 0; i < checks.length; i += 16) {
    const r = await Promise.all(checks.slice(i, i + 16).map((f) => f().catch(() => false)));
    if (r.some((x) => !x)) return false;
  }
  return true;
}
