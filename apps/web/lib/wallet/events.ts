// Incremental, cached reader of BatinPool events straight from the public RPC (no indexer).
// Pool events are public chain data; caching them locally reveals only that this device uses Batin.
// The RPC caps eth_getLogs at 2,000 blocks, so ranges are chunked and fetched 4 at a time.
//
// Archive trust (audit H7, docs/archive-trust.md): the server archive and
// the localStorage cache are untrusted HINTS. Hint logs are size-bounded
// and shape/conflict-validated before use (event-logs.ts), an archive is
// adopted only if its leaves hash to a known root AND its nullifiers and
// deposits verify against the pool contract, RPC is authoritative on the
// overlap re-read (cached logs RPC does not report are dropped), and any
// conflict drops the cache/hint and resyncs from RPC instead of saving or
// re-contributing the poisoned copy. Hint-sourced caches are never
// contributed back to the server archive.
import { encodeAbiParameters, keccak256, parseAbiItem, type PublicClient, type Hex } from "viem";
import { BATIN_POOL_ABI, fullTreeRoot, TREE_DEPTH, type PoolEvents } from "@batin/sdk";
import { applyRpcWindow, leavesOfLogs, mergeHintLogs, validateLogs, MAX_ARCHIVE_BODY_BYTES, MAX_EVENT_LOGS, type RawLog } from "./event-logs";

const EV = [
  parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event DepositApproved(uint256 indexed id, uint256 firstLeafIndex)"),
  parseAbiItem("event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount)"),
  parseAbiItem("event Shielded(address indexed depositor, uint256 indexed assetId, uint256 amount, uint256 firstLeafIndex, uint256 outputCount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput)"),
  parseAbiItem("event NewNullifier(bytes32 indexed nullifier)"),
] as const;

interface Cache { v: 1; pool: string; chainId?: number; to: number; logs: RawLog[]; hint?: boolean }

const CHUNK = 2000n;
const OVERLAP = 40n;
// Chain-scoped: Elysium and BNB pools share one address (same deployer/nonce)
// on different chains — a pool-only key mixed their logs and broke both syncs.
const keyFor = (pool: string, chainId?: number) => `batin.v2.events.${chainId ?? 0}.${pool.toLowerCase()}`;
const hexOf = (u: Uint8Array) => "0x" + Array.from(u, (x) => x.toString(16).padStart(2, "0")).join("");
const bytesOf = (h: string) => {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  if (s.length > 1024) return new Uint8Array(0); // validated logs never hit this
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
};

function load(pool: string, deployBlock: bigint, chainId?: number): Cache {
  try {
    const raw = localStorage.getItem(keyFor(pool, chainId));
    if (raw) {
      const c = JSON.parse(raw) as Cache;
      // A cache that fails bounds/shape/conflict validation is dropped,
      // never partially trusted (H7): resync rebuilds it from RPC/hint.
      const logs = c.v === 1 && c.pool === pool.toLowerCase()
        && Number.isInteger(c.to) && c.to >= Number(deployBlock) - 1
        ? validateLogs(c.logs, { maxBlock: c.to })
        : null;
      if (logs) return { ...c, logs, hint: c.hint === true };
      localStorage.removeItem(keyFor(pool, chainId));
    }
  } catch {}
  return { v: 1, pool: pool.toLowerCase(), chainId, to: Number(deployBlock) - 1, logs: [] };
}
// Skip re-serialising an unchanged cache: syncs that find no new logs were
// JSON.stringify-ing the whole history every time. Fingerprint is cheap and
// the cache is only a hint (RPC overlap re-read stays authoritative).
const savedPrint = new Map<string, string>();
function save(c: Cache) {
  const k = keyFor(c.pool, c.chainId);
  const last = c.logs[c.logs.length - 1] as any;
  const print = `${c.to}:${c.logs.length}:${c.hint ? 1 : 0}:${last?.b ?? ""}:${last?.e ?? ""}`;
  if (savedPrint.get(k) === print) return;
  try { localStorage.setItem(k, JSON.stringify(c)); savedPrint.set(k, print); } catch { /* quota: the cache is an optimisation only */ }
}
export function clearEventCache(pool: string, chainId?: number) { try { localStorage.removeItem(keyFor(pool, chainId)); } catch {} }
/** Drop every pool's event cache (forget-device). Public data, but a
 *  forgotten wallet should leave no sync state behind. */
export function clearAllEventCaches() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("batin.v2.events.")) localStorage.removeItem(k);
  } catch {}
}

async function pool<T>(items: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await items[i](); }
  }));
  return out;
}

async function getLogsRetry(client: PublicClient, address: Hex, fromBlock: bigint, toBlock: bigint) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await client.getLogs({ address, events: EV as any, fromBlock, toBlock, strict: true });
    } catch (e: any) {
      if (/earliest available block/i.test(String(e?.details ?? e?.message ?? ""))) {
        if (attempt >= 6) throw new Error("This device needs the pool's older history, which the public nodes no longer keep, and the Batin archive doesn't have it yet. Try again later.");
        await new Promise((r) => setTimeout(r, 300)); // load-balanced nodes keep different amounts of history
        continue;
      }
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
}

// ---- archive (public RPC nodes prune logs after a few days; see lib/server/archive.ts)
const ARCHIVE = "/api/events/v1";
// Keyed by chainId:pool — Elysium (99801) and BNB (97) pools share an address.
const ARCHIVE_POOL_BY_CHAIN: Record<string, string> = {
  "1328:0x5c21f349ce0c2e3156aac55a094b84789d46f673": "sei",
  "84532:0xcbddf68bb92b75e094533de26b0e287b9fb435bf": "base",
  "99801:0x2e8e84011e50933a7e27dc34d36a3f6353dbe04e": "elysium",
  "97:0xd8048a234ad66586c70fd71dcae04049217e2330": "bnb",
  "11142220:0xcddff1160357ae8980364844a2a90bd7e875843c": "celo",
  "46630:0x301e4ed96fa1a6c40e1d2e750c9687b0bfcf34ca": "robinhood",
};
const archiveUrl = (pool: string, chainId?: number) => `${ARCHIVE}?pool=${ARCHIVE_POOL_BY_CHAIN[`${chainId}:${pool.toLowerCase()}`] ?? "sei"}`;
/** Behind by more than this: one archive fetch beats hundreds of log ranges. */
const PRUNE_RISK = 4_000n;
const contributed = new Set<string>();

const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;

/** On-chain checks for archive fields the root does not authenticate:
 *  every nullifier spent, every non-instant deposit/approval/refund
 *  matching the pool record. Any mismatch/RPC failure = hint refused. */
async function verifyHintState(client: PublicClient, address: Hex, logs: RawLog[]): Promise<boolean> {
  const checks: (() => Promise<boolean>)[] = [];
  const nfs = [...new Set(logs.filter((l) => l.e === "NewNullifier").map((l) => l.a.nullifier))];
  for (const n of nfs) checks.push(async () =>
    (await client.readContract({ address, abi: BATIN_POOL_ABI, functionName: "nullifierSpent", args: [h32(BigInt(n))] })) as boolean);
  const byId = new Map<string, { dep?: RawLog; approved: boolean; refunded: boolean }>();
  for (const l of logs) {
    if (l.e === "DepositPending") byId.set(l.a.id, { dep: l, approved: byId.get(l.a.id)?.approved ?? false, refunded: byId.get(l.a.id)?.refunded ?? false });
    if (l.e === "DepositApproved") { const e = byId.get(l.a.id) ?? { approved: false, refunded: false }; e.approved = true; byId.set(l.a.id, e); }
    if (l.e === "DepositRefunded") { const e = byId.get(l.a.id) ?? { approved: false, refunded: false }; e.refunded = true; byId.set(l.a.id, e); }
  }
  for (const [id, e] of byId) checks.push(async () => {
    const d = (await client.readContract({ address, abi: BATIN_POOL_ABI, functionName: "deposits", args: [BigInt(id)] })) as any;
    const arr = Array.isArray(d) ? d : [d.commitmentsHash, d.depositor, d.assetId, d.state, d.amount];
    if (e.dep) {
      const hash = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }],
        [h32(BigInt(e.dep.a.commitment0)), h32(BigInt(e.dep.a.commitment1))]));
      if (hash.toLowerCase() !== String(arr[0]).toLowerCase()
        || BigInt(e.dep.a.amount) !== BigInt(arr[4]) || BigInt(e.dep.a.assetId) !== BigInt(arr[2])
        || e.dep.a.depositor.toLowerCase() !== String(arr[1]).toLowerCase()) return false;
    }
    const state = Number(arr[3]);
    return (!e.approved || state === 2) && (!e.refunded || state === 3);
  });
  for (let i = 0; i < checks.length; i += 16) {
    const r = await Promise.all(checks.slice(i, i + 16).map((f) => f().catch(() => false)));
    if (r.some((x) => !x)) return false;
  }
  return true;
}

/** Loads the server's copy as a HINT: bounded/validated, conflict-free
 *  against the local cache, leaves hashing to a known root, and
 *  nullifier/deposit state verified on-chain. Any failure drops the hint
 *  and leaves the cache untouched; RPC sync decides from there. */
async function adoptArchive(client: PublicClient, address: Hex, cache: Cache, latest: bigint, depth = TREE_DEPTH): Promise<boolean> {
  try {
    // Paged archive hint (Duke B-04): each response is one bounded
    // untrusted page; pages accumulate only after per-page validation.
    let a: Cache | null = null;
    const hintPages: RawLog[] = [];
    for (let offset = 0; ; offset += MAX_EVENT_LOGS) {
      const r = await fetch(`${archiveUrl(cache.pool, cache.chainId)}&extend=1&offset=${offset}&limit=${MAX_EVENT_LOGS}`, { cache: "no-store" });
      if (!r.ok) return false;
      const body = await r.text();
      if (body.length > MAX_ARCHIVE_BODY_BYTES) return false;
      const page = JSON.parse(body) as Cache & { total?: number; nextOffset?: number | null };
      if (page.v !== 1 || page.pool !== cache.pool || !Number.isInteger(page.to)
        || page.to <= cache.to || BigInt(page.to) > latest + 10_000n) return false;
      const logs = validateLogs(page.logs, { maxBlock: page.to, untrustedPage: true });
      if (!logs) return false;
      a = page;
      hintPages.push(...logs);
      if (page.nextOffset === null || page.nextOffset === undefined) break;
      if (page.nextOffset !== offset + MAX_EVENT_LOGS) return false;
    }
    if (!a) return false;
    const allHintLogs = validateLogs(hintPages, { maxBlock: a.to });
    if (!allHintLogs) return false;
    // Server archive may be a few blocks ahead of this phone's RPC node:
    // adopt only up to our head (root check below is against our chain).
    const hintLogs = allHintLogs.filter((l) => BigInt(l.b) <= latest);
    const merged = mergeHintLogs(cache.logs, hintLogs);
    if (!merged) return false; // hint conflicts with local copy: drop hint
    const leaves = leavesOfLogs(merged);
    if (!leaves?.length) return false;
    const known = (await client.readContract({ address, abi: BATIN_POOL_ABI, functionName: "isKnownRoot", args: [h32(fullTreeRoot(leaves, depth))] })) as boolean;
    if (!known) return false;
    if (!(await verifyHintState(client, address, merged))) return false;
    cache.logs = merged;
    cache.to = Math.min(a.to, Number(latest));
    cache.hint = true; // provenance: never re-contribute hint-sourced logs
    return true;
  } catch { return false; }
}

/** Shares this phone's copy when it holds more of the history than the
 *  server (public data only). Hint-sourced or conflicted caches are never
 *  contributed: that is how one poisoned archive would spread (H7). */
function maybeContribute(cache: Cache, leaves: number) {
  if (cache.hint) return;
  const contributedKey = `${cache.chainId ?? 0}:${cache.pool}`;
  if (contributed.has(contributedKey) || typeof fetch === "undefined") return;
  contributed.add(contributedKey);
  const url = archiveUrl(cache.pool, cache.chainId);
  fetch(url + "&meta=1", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((m) => {
    if (!m || (m.leaves >= leaves && (m.to ?? 0) >= cache.to - 100_000)) return;
    // Contribute in bounded pages; server merges/verifies each page.
    return (async () => {
      for (let offset = 0; offset < cache.logs.length; offset += MAX_EVENT_LOGS) {
        const page = { ...cache, logs: cache.logs.slice(offset, offset + MAX_EVENT_LOGS) };
        const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(page) });
        if (!r.ok) return;
      }
    })();
  }).catch(() => {});
}

export interface SyncInfo { latest: bigint; leaves: number; fetchedRanges: number; ms: number }

/** Brings the local event cache up to the chain head (at least minBlock) and returns all pool events. */
export async function syncPoolEvents(
  client: PublicClient, address: Hex, deployBlock: bigint, minBlock = 0n, onProgress?: (done: number, total: number) => void,
  opts: { chunk?: bigint; archive?: boolean; depth?: number } = {},
): Promise<{ events: PoolEvents; info: SyncInfo }> {
  // Base sync uses 10,000-block chunks (PublicNode) + the verified archive;
  // the official Base RPC's 200-block cap stalled sync when days behind.
  const chunk = opts.chunk ?? CHUNK;
  let useArchive = opts.archive ?? true;
  const t0 = performance.now();
  let cache = load(address, deployBlock, client.chain?.id);
  let ranges = 0;
  let lagAttempts = 0;
  let conflictResyncs = 0;
  let archiveTried = false;
  for (;;) {
    let latest = await client.getBlockNumber();
    for (let i = 0; latest < minBlock && i < 40; i++) { await new Promise((r) => setTimeout(r, 500)); latest = await client.getBlockNumber(); }
    // Cache claiming coverage far beyond the head is poisoned/wrong-chain:
    // drop it rather than syncing with no RPC overlap at all (H7).
    if (BigInt(cache.to) > latest + 10_000n) {
      clearEventCache(address, client.chain?.id);
      cache = { v: 1, pool: address.toLowerCase(), chainId: client.chain?.id, to: Number(deployBlock) - 1, logs: [] };
    }
    if (useArchive && !archiveTried && latest - BigInt(cache.to) > PRUNE_RISK) {
      archiveTried = true;
      await adoptArchive(client, address, cache, latest, opts.depth ?? TREE_DEPTH);
    }
    let from = BigInt(cache.to) + 1n - (lagAttempts === 0 ? OVERLAP : 400n);
    if (from > latest + 1n - OVERLAP) from = latest + 1n - OVERLAP;
    if (from < deployBlock) from = deployBlock;
    const jobs: (() => Promise<any[]>)[] = [];
    for (let a = from; a <= latest; a += chunk) {
      const b = a + chunk - 1n > latest ? latest : a + chunk - 1n;
      jobs.push(() => getLogsRetry(client, address, a, b));
    }
    let done = 0;
    const res = await pool(jobs.map((j) => async () => { const r = await j(); onProgress?.(++done, jobs.length); return r; }), 8);
    ranges += jobs.length;
    const rpcLogs: RawLog[] = [];
    for (const logs of res) for (const l of logs as any[]) {
      const a: Record<string, string> = {};
      for (const [n, v] of Object.entries(l.args ?? {})) a[n] = typeof v === "bigint" ? v.toString() : String(v);
      rpcLogs.push({ k: `${l.blockNumber}:${l.logIndex}`, b: Number(l.blockNumber), i: Number(l.logIndex), e: l.eventName, a, tx: l.transactionHash });
    }
    // RPC authoritative on the overlap window (H7): cached/hint logs in
    // [from, latest] that RPC does not report, or reports differently,
    // are dropped — never skipped-over, saved, or re-contributed.
    const applied = jobs.length
      ? applyRpcWindow(cache.logs, rpcLogs, Number(from), Number(latest))
      : { logs: cache.logs, conflict: false };
    if (applied.conflict) {
      conflictResyncs++;
      if (conflictResyncs > 2)
        throw new Error("This device's copy of the pool history disagrees with the chain and could not be rebuilt. Nothing was sent; try syncing again later.");
      // Drop the conflicted cache entirely and resync. If the conflicted
      // copy was hint-sourced, the archive is suspect too: resync from
      // RPC alone (fail closed if RPC history is pruned). Otherwise one
      // fresh archive hint may be tried — it must pass the same checks.
      if (cache.hint) useArchive = false;
      clearEventCache(address, client.chain?.id);
      cache = { v: 1, pool: address.toLowerCase(), chainId: client.chain?.id, to: Number(deployBlock) - 1, logs: [] };
      archiveTried = false;
      lagAttempts = 0;
      continue;
    }
    cache.logs = applied.logs;
    cache.to = Number(latest);
    const events = toEvents(cache.logs);
    const nextIndex = (await client.readContract({ address, abi: BATIN_POOL_ABI, functionName: "nextIndex" })) as bigint;
    if (BigInt(events.commitments.length) >= nextIndex) {
      save(cache);
      if (useArchive) maybeContribute(cache, events.commitments.length);
      return { events, info: { latest, leaves: events.commitments.length, fetchedRanges: ranges, ms: Math.round(performance.now() - t0) } };
    }
    if (lagAttempts >= 8) throw new Error("The RPC node is behind the pool. Try syncing again in a few seconds.");
    lagAttempts++;
    await new Promise((r) => setTimeout(r, 900));
  }
}

/** Tx hash per event key, for linking history items to the explorer. */
export function txIndex(pool: string): Map<string, string> {
  const c = load(pool, 0n);
  const m = new Map<string, string>();
  for (const l of c.logs) {
    if (l.e === "NewCommitment") m.set("cm:" + BigInt(l.a.commitment).toString(), l.tx);
    if (l.e === "DepositPending") m.set("dep:" + l.a.id, l.tx);
    if (l.e === "Shielded") { m.set("dep:" + l.a.firstLeafIndex, l.tx); m.set("appr:" + l.a.firstLeafIndex, l.tx); }
    if (l.e === "DepositApproved") m.set("appr:" + l.a.id, l.tx);
    if (l.e === "DepositRefunded") m.set("ref:" + l.a.id, l.tx);
    if (l.e === "NewNullifier") m.set("nf:" + BigInt(l.a.nullifier).toString(), l.tx);
  }
  return m;
}

/** Commitments this wallet created: its own deposits, plus any note in a transaction it submitted. */
export function selfCommitments(pool: string, depositor: string | undefined, txHashes: ReadonlySet<string>): Set<string> {
  const c = load(pool, 0n);
  const own = new Set<string>();
  const dep = depositor?.toLowerCase();
  const txs = new Set(Array.from(txHashes, (h) => h.toLowerCase()));
  for (const l of c.logs) {
    if (l.e === "DepositPending" || l.e === "Shielded") {
      // The entry account, or any deposit this phone submitted (a connected wallet's
      // shield tx is in the activity log; the approve tx that inserts the notes may not be).
      const mine = (!!dep && l.a.depositor.toLowerCase() === dep) || txs.has(l.tx.toLowerCase());
      if (mine) {
        own.add(BigInt(l.a.commitment0).toString());
        own.add(BigInt(l.a.commitment1).toString());
      }
    }
    if (l.e === "NewCommitment" && txs.has(l.tx.toLowerCase())) own.add(BigInt(l.a.commitment).toString());
  }
  return own;
}

export function blockIndex(pool: string): Map<string, number> {
  const c = load(pool, 0n);
  const m = new Map<string, number>();
  for (const l of c.logs) if (l.e === "NewCommitment") m.set("cm:" + BigInt(l.a.commitment).toString(), l.b);
  return m;
}

function toEvents(logs: RawLog[]): PoolEvents {
  const ev: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] };
  for (const l of logs) {
    const x = l.a;
    switch (l.e) {
      case "DepositPending":
        ev.deposits.push({ id: BigInt(x.id), depositor: x.depositor, assetId: BigInt(x.assetId), amount: BigInt(x.amount), c0: BigInt(x.commitment0), c1: BigInt(x.commitment1), enc0: bytesOf(x.encryptedOutput0), enc1: bytesOf(x.encryptedOutput1) });
        break;
      case "Shielded":
        ev.deposits.push({ id: BigInt(x.firstLeafIndex), depositor: x.depositor, assetId: BigInt(x.assetId), amount: BigInt(x.amount), c0: BigInt(x.commitment0), c1: BigInt(x.commitment1), enc0: bytesOf(x.encryptedOutput0), enc1: bytesOf(x.encryptedOutput1), outputCount: x.outputCount === undefined ? undefined : BigInt(x.outputCount) });
        ev.approved.push({ id: BigInt(x.firstLeafIndex), firstLeafIndex: BigInt(x.firstLeafIndex) });
        break;
      case "DepositApproved": ev.approved.push({ id: BigInt(x.id), firstLeafIndex: BigInt(x.firstLeafIndex) }); break;
      case "DepositRefunded": ev.refunded.push({ id: BigInt(x.id) }); break;
      case "NewCommitment": ev.commitments.push({ cm: BigInt(x.commitment), leafIndex: Number(x.leafIndex), enc: bytesOf(x.encryptedOutput) }); break;
      case "NewNullifier": ev.nullifiers.push(BigInt(x.nullifier)); break;
    }
  }
  return ev;
}
export { hexOf };

/** The two commitments of a deposit, from the cached DepositPending event (needed to ask for approval). */
export function depositCommitments(pool: string, id: bigint): [bigint, bigint] | null {
  const c = load(pool, 0n);
  const l = c.logs.find((x) => x.e === "DepositPending" && x.a.id === id.toString());
  return l ? [BigInt(l.a.commitment0), BigInt(l.a.commitment1)] : null;
}
