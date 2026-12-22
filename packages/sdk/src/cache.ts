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
import type { PublicClient, Hex } from "viem";
import { fetchPoolEvents, DEPLOYMENT } from "./chain.ts";
import type { PoolEvents } from "./scan.ts";
import { b64url, fromB64url, from0x } from "./bytes.ts";
import { fullTreeRoot } from "./merkle.ts";
import { TREE_DEPTH } from "./constants.ts";
import { isKnownRoot } from "./chain.ts";

/** The Batin event archive: verified public pool events, kept because public RPC nodes prune old logs. */
export const ARCHIVE_URL = "https://batin.online/api/events/v1";
interface RawLog { k: string; b: number; i: number; e: string; a: Record<string, string>; tx: string }

const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
// Content fingerprints for conflict detection. Volatile fields excluded:
// deposit outputCount (absent in archive format) and commitment block.
const depositFp = (d: PoolEvents["deposits"][number]) =>
  [d.depositor.toLowerCase(), d.assetId, d.amount, d.c0, d.c1, hexOf(d.enc0), hexOf(d.enc1)].join(":");
const commitmentFp = (c: PoolEvents["commitments"][number]) => c.cm + ":" + hexOf(c.enc);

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
    let from = this.to + 1n - overlap;
    if (from < this.fromBlock) from = this.fromBlock;
    if (head < from) return this.events;
    this.merge(await fetchPoolEvents(client, this.pool, from, chunk, 0n, head));
    if (head > this.to) this.to = head;
    return this.events;
  }

  /** Drops the newest blocks so the next update reads them again (after a lagging node). */
  rewind(blocks = 200n) {
    const to = this.to - blocks;
    this.to = to < this.fromBlock - 1n ? this.fromBlock - 1n : to;
  }

  private merge(f: PoolEvents) {
    assertNoConflicts(this.events);
    const e = this.events;
    // Same key + same content = duplicate, dropped. Same key + different
    // content = sources disagree about history (e.g. poisoned archive entry
    // vs the RPC overlap re-read): throw, never first-write-wins (Dave #7).
    // Recovery is a full resync (drop the cache), which re-reads from RPC.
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
    for (const n of f.nullifiers) if (!nfs.has(String(n))) { e.nullifiers.push(n); nfs.add(String(n)); }
  }

  toJSON(): string {
    const hx = (b: Uint8Array) => b64url(b);
    const e = this.events;
    return JSON.stringify({
      v: 1, pool: this.pool, fromBlock: this.fromBlock.toString(), to: this.to.toString(),
      deposits: e.deposits.map((d) => [d.id, d.depositor, d.assetId, d.amount, d.c0, d.c1, hx(d.enc0), hx(d.enc1)].map(String)),
      approved: e.approved.map((a) => [String(a.id), String(a.firstLeafIndex)]),
      refunded: e.refunded.map((r) => String(r.id)),
      commitments: e.commitments.map((c) => [String(c.cm), c.leafIndex, hx(c.enc), c.block === undefined ? null : String(c.block)]),
      nullifiers: e.nullifiers.map(String),
    });
  }

  static fromJSON(s: string): PoolEventCache {
    const j = JSON.parse(s);
    if (j?.v !== 1) throw new Error("unknown cache version");
    const ev: PoolEvents = {
      deposits: j.deposits.map((d: string[]) => ({ id: BigInt(d[0]), depositor: d[1], assetId: BigInt(d[2]), amount: BigInt(d[3]), c0: BigInt(d[4]), c1: BigInt(d[5]), enc0: fromB64url(d[6]), enc1: fromB64url(d[7]) })),
      approved: j.approved.map((a: string[]) => ({ id: BigInt(a[0]), firstLeafIndex: BigInt(a[1]) })),
      refunded: j.refunded.map((r: string) => ({ id: BigInt(r) })),
      commitments: j.commitments.map((c: any[]) => ({ cm: BigInt(c[0]), leafIndex: Number(c[1]), enc: fromB64url(c[2]), block: c[3] === null ? undefined : BigInt(c[3]) })),
      nullifiers: j.nullifiers.map((n: string) => BigInt(n)),
    };
    assertNoConflicts(ev);
    return new PoolEventCache(j.pool, BigInt(j.fromBlock), ev, BigInt(j.to));
  }

  /** Reads the archive format (the web app's cache format). Not verified: use loadArchive. */
  static fromArchive(a: { v: number; pool: string; to: number; logs: RawLog[] }, fromBlock: bigint = DEPLOYMENT.deployBlock): PoolEventCache {
    if (a?.v !== 1 || !Array.isArray(a.logs)) throw new Error("not a Batin event archive");
    const ev: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] };
    const seen = new Map<string, string>();
    for (const l of a.logs) {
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
      switch (l.e) {
        case "DepositPending": ev.deposits.push({ id: BigInt(x.id), depositor: x.depositor, assetId: BigInt(x.assetId), amount: BigInt(x.amount), c0: BigInt(x.commitment0), c1: BigInt(x.commitment1), enc0: from0x(x.encryptedOutput0), enc1: from0x(x.encryptedOutput1) }); break;
        case "DepositApproved": ev.approved.push({ id: BigInt(x.id), firstLeafIndex: BigInt(x.firstLeafIndex) }); break;
        case "DepositRefunded": ev.refunded.push({ id: BigInt(x.id) }); break;
        case "NewCommitment": ev.commitments.push({ cm: BigInt(x.commitment), leafIndex: Number(x.leafIndex), enc: from0x(x.encryptedOutput), block: BigInt(l.b) }); break;
        case "NewNullifier": ev.nullifiers.push(BigInt(x.nullifier)); break;
      }
    }
    assertNoConflicts(ev);
    return new PoolEventCache(a.pool as Hex, fromBlock, ev, BigInt(a.to));
  }

  /** The archive, kept only if its leaves hash to a root the pool knows. Null if missing or wrong.
   *  NOTE: the root authenticates leaves only — ciphertext/nullifier/deposit
   *  data stays unauthenticated (docs/archive-trust.md). Conflicting entries
   *  inside the archive are refused by fromArchive; disagreement with RPC in
   *  the overlap window throws in update()/merge(). */
  static async loadArchive(client: PublicClient, url = ARCHIVE_URL, pool: Hex = DEPLOYMENT.pool): Promise<PoolEventCache | null> {
    try {
      const r = await fetch(url, { cache: "no-store" } as RequestInit);
      if (!r.ok) return null;
      const c = PoolEventCache.fromArchive(await r.json());
      if (c.pool.toLowerCase() !== pool.toLowerCase()) return null;
      const leaves: bigint[] = [];
      for (const x of c.events.commitments) leaves[x.leafIndex] = x.cm;
      for (let i = 0; i < leaves.length; i++) if (leaves[i] === undefined) return null;
      if (!leaves.length || !(await isKnownRoot(client, fullTreeRoot(leaves, TREE_DEPTH), pool))) return null;
      c.pool = pool;
      return c;
    } catch {
      return null;
    }
  }
}
