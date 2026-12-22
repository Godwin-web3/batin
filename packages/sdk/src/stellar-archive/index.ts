// Stellar pool event archive: the durable copy of the pool's contract events that
// Soroban RPC only retains for ~7 days (~120,960 ledgers). Without it, a wallet
// syncing from the deploy ledger throws once that ledger ages out of retention.
//
// Design choices, deliberately boring and merge-friendly with the in-flight
// Stellar SDK port (this module is self-contained and touches no existing SDK
// file; the port can re-export it or fold it into src/stellar/):
//
//  - Events are archived RAW, exactly as RPC getEvents returns them (base64 XDR
//    topics/value). No decoding is baked into the stored format, so the archive
//    stays valid whatever the decoded shape becomes, and the ported SDK's
//    decodePoolEvent consumes archived events unchanged.
//  - No @stellar/stellar-sdk dependency: getEvents is plain JSON-RPC, and the
//    only XDR this module reads itself is the few topic shapes the integrity
//    check needs (symbol / bytes32 / u64 topics, the root_added value map),
//    parsed by the minimal reader at the bottom.
//  - Append-only by construction: merging never removes an event, an event id
//    seen again with different bytes is a hard error (not an overwrite), and
//    the covered-to ledger never moves backwards.
//  - Resumable: an archive records `toLedger` (complete through that ledger);
//    extending re-fetches a small overlap behind it and dedupes by event id,
//    so a crashed or repeated run is a no-op rather than a duplicate.
//  - Integrity before trust: leaves from new_commitment events must be
//    contiguous from 0 and hash (Poseidon, depth 20, same tree as the EVM
//    pools) to the root in the latest root_added event whose next_index equals
//    the leaf count. An archive that fails this is refused, never served as
//    good and never extended over.
//  - Audit H7: the archive is a HINT. Inputs are size-bounded before any
//    allocation (event count, leafIndex/next_index, topic/value strings);
//    RPC is authoritative on the overlap tail — an archived event inside
//    the re-read window that RPC does not report, or reports differently,
//    drops the whole archive and resyncs from RPC, failing closed when
//    retention makes that impossible. Self-consistency is NOT on-chain
//    truth: the wallet must still verify the computed root against the
//    pool (current_root/is_known_root) and refuses to sync from an
//    archive without a view source to do so.
//
// TESTNET ONLY, like the rest of Batin today. The events are public chain data;
// nothing here holds keys or plaintext notes.
import { fullTreeRoot } from "../merkle.ts";
import { MAX_ARCHIVE_EVENTS, MAX_POOL_LEAVES, TREE_DEPTH } from "../constants.ts";

export const STELLAR_TESTNET_NETWORK = "stellar-testnet";
export const STELLAR_TESTNET_POOL = "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5";
export const STELLAR_TESTNET_DEPLOY_LEDGER = 6265134;
export const STELLAR_TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";

/** One pool contract event, verbatim from Soroban RPC getEvents. */
export interface RawStellarEvent {
  /** RPC event id (TOID-based, lexicographically chronological). Dedupe key. */
  id: string;
  type: string;
  ledger: number;
  ledgerClosedAt?: string;
  contractId: string;
  txHash: string;
  transactionIndex?: number;
  operationIndex?: number;
  /** Base64 XDR ScVals; topic[0] is the event-name symbol. */
  topic: string[];
  /** Base64 XDR ScVal (usually a map). */
  value: string;
  inSuccessfulContractCall?: boolean;
}

export interface StellarArchiveIntegrity {
  eventCount: number;
  countsByType: Record<string, number>;
  leafCount: number;
  /** Poseidon root of the archived leaves, decimal string; null if no leaves. */
  computedRoot: string | null;
  /** Root from the latest root_added event, decimal string; null if none. */
  lastRootAdded: string | null;
  /** next_index from that root_added event; null if none/unparseable. */
  lastRootNextIndex: number | null;
  /** true/false when the latest root covers exactly the archived leaves; else null. */
  rootMatches: boolean | null;
}

export interface StellarArchive {
  v: 1;
  network: string;
  pool: string;
  deployLedger: number;
  /** First ledger the archive is complete from (the deploy ledger). */
  fromLedger: number;
  /** Complete through this ledger (the RPC tip at last extend). Monotonic. */
  toLedger: number;
  updatedAt: string;
  events: RawStellarEvent[];
  integrity: StellarArchiveIntegrity;
}

/** Where an archive lives. Implementations: private Vercel Blob (web server),
 *  local file (dev/script). The core never knows which. */
export interface StellarArchiveStore {
  read(): Promise<StellarArchive | null>;
  write(archive: StellarArchive): Promise<void>;
}

export class StellarEventRetentionError extends Error {
  fromLedger: number;
  oldestLedger: number;
  constructor(fromLedger: number, oldestLedger: number) {
    super(
      `pool events from ledger ${fromLedger} have aged out of RPC retention ` +
        `(oldest available ${oldestLedger}); an event archive covering the gap is required`,
    );
    this.name = "StellarEventRetentionError";
    this.fromLedger = fromLedger;
    this.oldestLedger = oldestLedger;
  }
}

type FetchFn = typeof fetch;

export interface StellarArchiveConfig {
  pool?: string;
  deployLedger?: number;
  rpcUrl?: string;
  network?: string;
  fetchFn?: FetchFn;
}

function resolveCfg(cfg: StellarArchiveConfig = {}) {
  const network = cfg.network ?? STELLAR_TESTNET_NETWORK;
  if (network !== STELLAR_TESTNET_NETWORK)
    throw new Error(`Stellar event archive is testnet-only: refusing network "${network}"`);
  return {
    network,
    pool: cfg.pool ?? STELLAR_TESTNET_POOL,
    deployLedger: cfg.deployLedger ?? STELLAR_TESTNET_DEPLOY_LEDGER,
    rpcUrl: cfg.rpcUrl ?? STELLAR_TESTNET_RPC_URL,
    fetchFn: cfg.fetchFn ?? fetch,
  };
}

// ---------------------------------------------------------------------------
// Minimal XDR ScVal reading (only the shapes the integrity check needs).
// ScVal is a union: u32 discriminant, then the arm. Symbol/bytes/string are
// u32 length + bytes padded to a multiple of 4. A map is an optional vec of
// key/value ScVal pairs. Anything unexpected returns null, never a guess.
// ---------------------------------------------------------------------------

const SCV_U32 = 3;
const SCV_U64 = 5;
const SCV_BYTES = 13;
const SCV_STRING = 14;
const SCV_SYMBOL = 15;
const SCV_MAP = 17;

function b64Bytes(s: string): Uint8Array | null {
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

interface ScValHead {
  disc: number;
  /** For symbol/bytes/string arms: the payload bytes. */
  bytes?: Uint8Array;
  /** For u32/u64 arms. */
  int?: bigint;
  /** Offset just past this value, when known. */
  next?: number;
}

function readScVal(buf: Uint8Array, off: number): ScValHead | null {
  if (off + 4 > buf.length) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const disc = view.getUint32(off);
  if (disc === SCV_U32) {
    if (off + 8 > buf.length) return null;
    return { disc, int: BigInt(view.getUint32(off + 4)), next: off + 8 };
  }
  if (disc === SCV_U64) {
    if (off + 12 > buf.length) return null;
    return { disc, int: view.getBigUint64(off + 4), next: off + 12 };
  }
  if (disc === SCV_BYTES || disc === SCV_STRING || disc === SCV_SYMBOL) {
    if (off + 8 > buf.length) return null;
    const len = view.getUint32(off + 4);
    if (off + 8 + len > buf.length) return null;
    return {
      disc,
      bytes: buf.slice(off + 8, off + 8 + len),
      next: off + 8 + Math.ceil(len / 4) * 4,
    };
  }
  return { disc };
}

function topicScVal(ev: RawStellarEvent, i: number): ScValHead | null {
  const raw = ev.topic?.[i];
  if (typeof raw !== "string") return null;
  const buf = b64Bytes(raw);
  return buf ? readScVal(buf, 0) : null;
}

/** Event name from topic[0] (a symbol), or null if the topic is not one. */
export function stellarEventName(ev: RawStellarEvent): string | null {
  const t = topicScVal(ev, 0);
  if (!t || t.disc !== SCV_SYMBOL || !t.bytes) return null;
  return new TextDecoder().decode(t.bytes);
}

function bytesToBigInt(b: Uint8Array): bigint {
  let x = 0n;
  for (const byte of b) x = (x << 8n) | BigInt(byte);
  return x;
}

/** For new_commitment: { commitment, leafIndex }. Else null. */
export function commitmentOf(ev: RawStellarEvent): { commitment: bigint; leafIndex: number } | null {
  if (stellarEventName(ev) !== "new_commitment") return null;
  const cm = topicScVal(ev, 1);
  const idx = topicScVal(ev, 2);
  if (!cm?.bytes || cm.bytes.length !== 32 || idx?.int === undefined) return null;
  // Bound before anyone allocates leaves[leafIndex] (H7 sync DoS).
  if (idx.int < 0n || idx.int >= BigInt(MAX_POOL_LEAVES))
    throw new Error(`leaf index ${idx.int} out of bounds: refusing (archive bound)`);
  return { commitment: bytesToBigInt(cm.bytes), leafIndex: Number(idx.int) };
}

/** For root_added: { root, nextIndex } (nextIndex from the value map). Else null. */
export function rootAddedOf(ev: RawStellarEvent): { root: bigint; nextIndex: number | null } | null {
  if (stellarEventName(ev) !== "root_added") return null;
  const r = topicScVal(ev, 1);
  if (!r?.bytes || r.bytes.length !== 32) return null;
  let nextIndex: number | null = null;
  const buf = typeof ev.value === "string" ? b64Bytes(ev.value) : null;
  if (buf) {
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    // map: disc, optional-present u32, entry-count u32, then key/value ScVals.
    if (buf.length >= 12 && view.getUint32(0) === SCV_MAP && view.getUint32(4) === 1) {
      const entries = view.getUint32(8);
      let off = 12;
      for (let i = 0; i < entries; i++) {
        const key = readScVal(buf, off);
        if (!key?.next) break;
        off = key.next;
        const val = readScVal(buf, off);
        if (!val?.next) break;
        off = val.next;
        if (
          key.disc === SCV_SYMBOL &&
          key.bytes &&
          new TextDecoder().decode(key.bytes) === "next_index" &&
          val.int !== undefined
        ) {
          if (val.int < 0n || val.int > BigInt(MAX_POOL_LEAVES))
            throw new Error(`root next_index ${val.int} out of bounds: refusing (archive bound)`);
          nextIndex = Number(val.int);
        }
      }
    }
  }
  return { root: bytesToBigInt(r.bytes), nextIndex };
}

// ---------------------------------------------------------------------------
// Archive shape, merge, integrity.
// ---------------------------------------------------------------------------

const byPosition = (a: RawStellarEvent, b: RawStellarEvent) =>
  a.ledger - b.ledger ||
  (a.transactionIndex ?? 0) - (b.transactionIndex ?? 0) ||
  (a.operationIndex ?? 0) - (b.operationIndex ?? 0) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Dedupe key: the RPC event id; ledger+tx+position as a fallback shape. */
export const stellarEventKey = (ev: RawStellarEvent): string =>
  ev.id || `${ev.ledger}:${ev.txHash}:${ev.transactionIndex ?? 0}:${ev.operationIndex ?? 0}`;

/**
 * Append-only merge. Same id + same bytes = duplicate, dropped. Same id +
 * different bytes = the sources disagree about history: throw, never pick one.
 */
export function mergeStellarEvents(
  existing: readonly RawStellarEvent[],
  fresh: readonly RawStellarEvent[],
): { events: RawStellarEvent[]; added: number } {
  if (existing.length + fresh.length > 2 * MAX_ARCHIVE_EVENTS)
    throw new Error("event set too large: refusing (archive bound)");
  const seen = new Map<string, string>();
  const out: RawStellarEvent[] = [];
  let added = 0;
  for (const [list, isFresh] of [
    [existing, false],
    [fresh, true],
  ] as const) {
    for (const ev of list) {
      const key = stellarEventKey(ev);
      const fingerprint = JSON.stringify([ev.ledger, ev.txHash, ev.topic, ev.value]);
      const prior = seen.get(key);
      if (prior !== undefined) {
        if (prior !== fingerprint)
          throw new Error(`conflicting copies of Stellar event ${key}: archive sources disagree`);
        continue;
      }
      seen.set(key, fingerprint);
      out.push(ev);
      if (isFresh) added++;
    }
  }
  out.sort(byPosition);
  return { events: out, added };
}

/** Leaf count/root sanity over a set of raw events. Throws on a leaf gap or a
 *  conflicting leaf; root mismatch is reported (rootMatches=false), and the
 *  callers that persist/serve decide to refuse on it. */
export function stellarArchiveIntegrity(events: readonly RawStellarEvent[]): StellarArchiveIntegrity {
  if (events.length > MAX_ARCHIVE_EVENTS)
    throw new Error(`event set too large (${events.length} > ${MAX_ARCHIVE_EVENTS}): refusing (archive bound)`);
  const countsByType: Record<string, number> = {};
  const leaves: (bigint | undefined)[] = [];
  let lastRoot: { root: bigint; nextIndex: number | null } | null = null;
  for (const ev of [...events].sort(byPosition)) {
    const name = stellarEventName(ev) ?? "unknown";
    countsByType[name] = (countsByType[name] ?? 0) + 1;
    const c = commitmentOf(ev);
    if (c) {
      if (leaves[c.leafIndex] !== undefined && leaves[c.leafIndex] !== c.commitment)
        throw new Error(`conflicting leaf ${c.leafIndex}: event source inconsistent`);
      leaves[c.leafIndex] = c.commitment;
    }
    const r = rootAddedOf(ev);
    if (r) lastRoot = r;
  }
  for (let i = 0; i < leaves.length; i++)
    if (leaves[i] === undefined) throw new Error(`missing leaf ${i}: incomplete event range`);
  const computedRoot = leaves.length ? fullTreeRoot(leaves as bigint[], TREE_DEPTH) : null;
  const rootMatches =
    lastRoot && computedRoot !== null && lastRoot.nextIndex === leaves.length
      ? lastRoot.root === computedRoot
      : null;
  return {
    eventCount: events.length,
    countsByType,
    leafCount: leaves.length,
    computedRoot: computedRoot?.toString() ?? null,
    lastRootAdded: lastRoot?.root.toString() ?? null,
    lastRootNextIndex: lastRoot?.nextIndex ?? null,
    rootMatches,
  };
}

function assertIntegrityOk(integrity: StellarArchiveIntegrity, what: string): void {
  // Dave #7: rootMatches=null means the leaves are NOT authenticated (no
  // root_added, or its next_index does not cover exactly these leaves —
  // e.g. extra leaves appended past the last root, or a stripped root).
  // Accepting that served unauthenticated leaves as good. Refuse whenever
  // there are leaves to authenticate; null is only OK for an empty pool.
  // Residual: root_added itself comes from the archive, so a wholly forged
  // archive can be self-consistent — callers with a signer must still check
  // the computed root against the pool (wallet sync does: current_root /
  // is_known_root). Ciphertext/nullifier/deposit events are not covered by
  // the root at all; see docs/archive-trust.md.
  if (integrity.leafCount > 0 && integrity.rootMatches === null)
    throw new Error(
      `${what}: ${integrity.leafCount} archived leaves are not authenticated by a root_added ` +
        `covering exactly them (last root next_index=${integrity.lastRootNextIndex}); refusing`,
    );
  if (integrity.rootMatches === false)
    throw new Error(
      `${what}: archived leaves hash to ${integrity.computedRoot}, ` +
        `but the pool's root_added says ${integrity.lastRootAdded} at ${integrity.lastRootNextIndex} leaves`,
    );
}

/** Shape-check an untrusted archive (from a store or the API). Returns it typed. */
export function parseStellarArchive(raw: unknown, cfg: StellarArchiveConfig = {}): StellarArchive {
  const { network, pool, deployLedger } = resolveCfg(cfg);
  const a = raw as StellarArchive;
  if (!a || a.v !== 1 || !Array.isArray(a.events) || a.events.length > MAX_ARCHIVE_EVENTS)
    throw new Error("not a Batin Stellar event archive (or over the archive bound)");
  if (a.network !== network) throw new Error(`archive is for ${a.network}, not ${network}`);
  if (a.pool !== pool) throw new Error(`archive is for pool ${a.pool}, not ${pool}`);
  if (a.deployLedger !== deployLedger || a.fromLedger !== deployLedger)
    throw new Error("archive does not start at the pool deploy ledger");
  if (!Number.isInteger(a.toLedger) || a.toLedger < deployLedger || a.toLedger - deployLedger > 20_000_000)
    throw new Error("archive toLedger is invalid (archive bound)");
  for (const ev of a.events) {
    if (
      !ev ||
      typeof ev.id !== "string" || ev.id.length > 64 ||
      !Number.isInteger(ev.ledger) ||
      ev.ledger < deployLedger ||
      ev.ledger > a.toLedger ||
      ev.contractId !== pool ||
      typeof ev.txHash !== "string" || ev.txHash.length > 128 ||
      !Array.isArray(ev.topic) || ev.topic.length > 8 ||
      ev.topic.some((t) => typeof t !== "string" || t.length > 8192) ||
      typeof ev.value !== "string" || ev.value.length > 16384
    )
      throw new Error("archive contains a malformed or oversized event (archive bound)");
  }
  // Recompute, never trust the stored integrity block.
  const integrity = stellarArchiveIntegrity(a.events);
  assertIntegrityOk(integrity, "archive");
  return { ...a, events: [...a.events].sort(byPosition), integrity };
}

/** The slice of an archive covering [fromLedger, toLedger] (inclusive). The
 *  envelope keeps the full archive's from/to so a client can tell a slice
 *  from a complete copy; `events` holds only the requested range. */
export function sliceStellarArchive(
  archive: StellarArchive,
  fromLedger: number,
  toLedger: number,
): StellarArchive & { sliceFromLedger: number; sliceToLedger: number } {
  return {
    ...archive,
    events: archive.events.filter((e) => e.ledger >= fromLedger && e.ledger <= toLedger),
    sliceFromLedger: fromLedger,
    sliceToLedger: toLedger,
  };
}

// ---------------------------------------------------------------------------
// RPC fetch (raw JSON-RPC getEvents; no stellar-sdk needed).
// ---------------------------------------------------------------------------

export interface FetchStellarEventsResult {
  events: RawStellarEvent[];
  latestLedger: number;
  oldestLedger: number;
  cursor: string | null;
}

/**
 * Every pool event from `fromLedger` to the RPC tip, cursor-paginated.
 * Throws StellarEventRetentionError if `fromLedger` has aged out — a partial
 * history must never look like a complete one.
 */
export async function fetchRawStellarPoolEvents(
  cfg: StellarArchiveConfig & { fromLedger: number; limit?: number },
): Promise<FetchStellarEventsResult> {
  const { pool, rpcUrl, fetchFn } = resolveCfg(cfg);
  const limit = cfg.limit ?? 200;
  const filters = [{ type: "contract", contractIds: [pool] }];
  const events: RawStellarEvent[] = [];
  let cursor: string | undefined;
  let latestLedger = 0;
  let oldestLedger = 0;
  for (let page = 0; ; page++) {
    if (page > 10_000) throw new Error("getEvents pagination runaway");
    const params = cursor
      ? { filters, pagination: { cursor, limit } }
      : { startLedger: cfg.fromLedger, filters, pagination: { limit } };
    const res = await fetchFn(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: page + 1, method: "getEvents", params }),
    });
    if (!res.ok) throw new Error(`Stellar RPC getEvents: HTTP ${res.status}`);
    const body = (await res.json()) as any;
    if (body.error) throw new Error(`Stellar RPC getEvents: ${JSON.stringify(body.error).slice(0, 300)}`);
    const result = body.result;
    latestLedger = result.latestLedger;
    oldestLedger = result.oldestLedger;
    if (page === 0 && oldestLedger > cfg.fromLedger)
      throw new StellarEventRetentionError(cfg.fromLedger, oldestLedger);
    const pageEvents = (result.events ?? []) as RawStellarEvent[];
    events.push(...pageEvents.filter((e) => e.contractId === pool));
    const nextCursor = result.cursor;
    // Soroban getEvents scans a bounded ledger window per call: a short
    // page is NOT the tip. Page until the cursor TOID ledger reaches the
    // latest ledger (or the cursor stops advancing).
    const cursorLedger = nextCursor ? Number(BigInt(String(nextCursor).split("-")[0]) >> 32n) : latestLedger;
    if (!nextCursor || nextCursor === cursor || cursorLedger >= latestLedger) { cursor = nextCursor; break; }
    cursor = nextCursor;
  }
  events.sort(byPosition);
  return { events, latestLedger, oldestLedger, cursor: cursor ?? null };
}

// ---------------------------------------------------------------------------
// Extend (the archiver) and sync (archive + RPC tail, for wallets).
// ---------------------------------------------------------------------------

export interface ExtendStellarArchiveResult {
  archive: StellarArchive;
  addedEvents: number;
  fetchedFromLedger: number;
  latestLedger: number;
  oldestLedger: number;
  wrote: boolean;
}

/**
 * Bring the stored archive up to the RPC tip. First run fetches from the
 * deploy ledger; later runs resume from `toLedger - overlap` (overlap guards
 * against a lagging RPC node having reported a tip it had not fully indexed)
 * and dedupe by event id. If retention has already passed the archive's end,
 * there is a gap no fetch can fill: throw, loudly, instead of papering over.
 */
export async function extendStellarArchive(
  store: StellarArchiveStore,
  cfg: StellarArchiveConfig & { overlap?: number; limit?: number; now?: () => Date } = {},
): Promise<ExtendStellarArchiveResult> {
  const { network, pool, deployLedger } = resolveCfg(cfg);
  const overlap = cfg.overlap ?? 20;
  const existingRaw = await store.read();
  const existing = existingRaw ? parseStellarArchive(existingRaw, cfg) : null;

  const resumeFrom = existing
    ? Math.max(deployLedger, existing.toLedger - overlap)
    : deployLedger;
  let fetched: FetchStellarEventsResult;
  let fetchedFrom = resumeFrom;
  try {
    fetched = await fetchRawStellarPoolEvents({ ...cfg, fromLedger: resumeFrom });
  } catch (e) {
    // The overlap window aged out but the archive's end has not: resume from
    // the oldest retained ledger instead — still no gap, just less overlap.
    if (
      e instanceof StellarEventRetentionError &&
      existing &&
      e.oldestLedger <= existing.toLedger + 1
    ) {
      fetchedFrom = e.oldestLedger;
      fetched = await fetchRawStellarPoolEvents({ ...cfg, fromLedger: e.oldestLedger });
    } else if (e instanceof StellarEventRetentionError && existing) {
      throw new Error(
        `Stellar archive gap: archive ends at ledger ${existing.toLedger} but RPC retention ` +
          `starts at ${e.oldestLedger}; ledgers ${existing.toLedger + 1}..${e.oldestLedger - 1} ` +
          `are unrecoverable from this RPC — restore from another archive copy`,
      );
    } else {
      throw e;
    }
  }

  // Re-read before writing and merge again, so a concurrent extender's events
  // are kept rather than clobbered (single scheduled writer is still assumed).
  const rereadRaw = await store.read();
  const base = rereadRaw ? parseStellarArchive(rereadRaw, cfg) : existing;
  // RPC authoritative on the overlap: an archived event in the fetched
  // window that RPC does not report means the stored archive is poisoned
  // or reorged — refuse to extend over it (operator must restore/drop it)
  // instead of persisting the fake event forever (H7).
  if (base) {
    const rpcKeys = new Set(fetched.events.map(stellarEventKey));
    const absent = base.events.find(
      (ev) => ev.ledger >= fetchedFrom && ev.ledger <= fetched.latestLedger && !rpcKeys.has(stellarEventKey(ev)));
    if (absent)
      throw new Error(
        `stored Stellar archive conflicts with RPC: event ${stellarEventKey(absent)} ` +
          `at ledger ${absent.ledger} is not on RPC; refusing to extend a poisoned archive`);
  }
  const merged = mergeStellarEvents(base?.events ?? [], fetched.events);
  const toLedger = Math.max(base?.toLedger ?? deployLedger, fetched.latestLedger);
  const integrity = stellarArchiveIntegrity(merged.events);
  assertIntegrityOk(integrity, "extended archive");
  const archive: StellarArchive = {
    v: 1,
    network,
    pool,
    deployLedger,
    fromLedger: deployLedger,
    toLedger,
    updatedAt: (cfg.now?.() ?? new Date()).toISOString(),
    events: merged.events,
    integrity,
  };
  const wrote = !base || merged.added > 0 || toLedger > base.toLedger;
  if (wrote) await store.write(archive);
  return {
    archive,
    addedEvents: merged.added,
    fetchedFromLedger: resumeFrom,
    latestLedger: fetched.latestLedger,
    oldestLedger: fetched.oldestLedger,
    wrote,
  };
}

export interface SyncStellarEventsResult {
  /** Complete pool history, deploy ledger to `toLedger`, raw RPC shape. Feed
   *  straight into the Stellar SDK's decodePoolEvent/scan. */
  events: RawStellarEvent[];
  fromLedger: number;
  toLedger: number;
  latestLedger: number;
  /** Ledger the archive covered to, or null when sync was RPC-only. */
  archiveToLedger: number | null;
  archiveEventCount: number;
  rpcEventCount: number;
  integrity: StellarArchiveIntegrity;
}

/**
 * Wallet-side sync: archived history + the RPC tail after it, merged and
 * integrity-checked. Works after the deploy ledger ages out of RPC retention,
 * which is the whole point. Falls back to RPC-only while retention still
 * covers the deploy ledger; refuses (throws) rather than returning a partial
 * history when neither source covers the start, or when the archive is so
 * stale that retention has passed its end (a gap).
 */
export async function syncStellarPoolEvents(
  cfg: StellarArchiveConfig & {
    /** Full archive object, if the caller already has one. */
    archive?: StellarArchive | null;
    /** Or a URL serving one (the web app's /api/stellar-events/v1). */
    archiveUrl?: string;
    overlap?: number;
    limit?: number;
  } = {},
): Promise<SyncStellarEventsResult> {
  const { deployLedger } = resolveCfg(cfg);
  const overlap = cfg.overlap ?? 20;

  let archive: StellarArchive | null = cfg.archive ? parseStellarArchive(cfg.archive, cfg) : null;
  if (!archive && cfg.archiveUrl) {
    try {
      const res = await resolveCfg(cfg).fetchFn(cfg.archiveUrl, { cache: "no-store" } as RequestInit);
      if (res.ok) {
        const body = await res.text();
        // Oversized hint = dropped hint; RPC-only fallback decides below.
        if (body.length <= 48 * 1024 * 1024) archive = parseStellarArchive(JSON.parse(body), cfg);
      }
    } catch {
      archive = null; // RPC-only fallback below decides if that is survivable.
    }
  }

  const tailFrom = archive ? Math.max(deployLedger, archive.toLedger - overlap) : deployLedger;
  let fetchedFrom = tailFrom;
  let tail: FetchStellarEventsResult;
  try {
    tail = await fetchRawStellarPoolEvents({ ...cfg, fromLedger: tailFrom });
  } catch (e) {
    if (e instanceof StellarEventRetentionError && archive && e.oldestLedger <= archive.toLedger + 1) {
      fetchedFrom = e.oldestLedger;
      tail = await fetchRawStellarPoolEvents({ ...cfg, fromLedger: e.oldestLedger });
    } else if (e instanceof StellarEventRetentionError && archive) {
      throw new Error(
        `Stellar archive gap: archive ends at ledger ${archive.toLedger} but RPC retention ` +
          `starts at ${e.oldestLedger}; cannot sync a complete history`,
      );
    } else {
      throw e;
    }
  }

  // RPC is authoritative on the overlap window [fetchedFrom, latestLedger]:
  // an archived event inside it that RPC does not report (fake insertion /
  // reorg), or reports with different bytes, means the archive hint lied.
  // Drop the whole archive and resync from RPC alone; if retention no
  // longer covers the deploy ledger, fail closed instead of serving the
  // conflicted history (H7).
  let conflict: string | null = null;
  if (archive) {
    const rpcKeys = new Set(tail.events.map(stellarEventKey));
    const absent = archive.events.find(
      (ev) => ev.ledger >= fetchedFrom && ev.ledger <= tail.latestLedger && !rpcKeys.has(stellarEventKey(ev)));
    if (absent) conflict = `archived event ${stellarEventKey(absent)} at ledger ${absent.ledger} is not on RPC`;
  }
  let merged: { events: RawStellarEvent[]; added: number } | null = null;
  if (!conflict) {
    try {
      merged = mergeStellarEvents(archive?.events ?? [], tail.events);
    } catch (e) {
      if (!/conflicting copies of Stellar event/.test(String((e as Error)?.message ?? e))) throw e;
      conflict = String((e as Error).message);
    }
  }
  if (conflict) {
    let full: FetchStellarEventsResult;
    try {
      full = await fetchRawStellarPoolEvents({ ...cfg, fromLedger: deployLedger });
    } catch (e) {
      throw new Error(
        `Stellar archive conflict (${conflict}); archive dropped, but RPC retention ` +
          `no longer covers the deploy ledger, so no trustworthy history is available — refusing to sync`,
      );
    }
    merged = mergeStellarEvents([], full.events);
    tail = full;
    archive = null;
  }
  const integrity = stellarArchiveIntegrity(merged!.events);
  assertIntegrityOk(integrity, "synced events");
  return {
    events: merged!.events,
    fromLedger: deployLedger,
    toLedger: Math.max(archive?.toLedger ?? deployLedger, tail.latestLedger),
    latestLedger: tail.latestLedger,
    archiveToLedger: archive?.toLedger ?? null,
    archiveEventCount: archive?.events.length ?? 0,
    rpcEventCount: tail.events.length,
    integrity,
  };
}
