// Incremental, cached reader of BatinPool events straight from the public RPC (no indexer).
// Pool events are public chain data; caching them locally reveals only that this device uses Batin.
// The RPC caps eth_getLogs at 2,000 blocks, so ranges are chunked and fetched 4 at a time.
import { parseAbiItem, type PublicClient, type Hex } from "viem";
import { BATIN_POOL_ABI, type PoolEvents } from "@batin/sdk";

const EV = [
  parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event DepositApproved(uint256 indexed id, uint256 firstLeafIndex)"),
  parseAbiItem("event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount)"),
  parseAbiItem("event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput)"),
  parseAbiItem("event NewNullifier(bytes32 indexed nullifier)"),
] as const;

interface RawLog { k: string; b: number; i: number; e: string; a: Record<string, string>; tx: string }
interface Cache { v: 1; pool: string; to: number; logs: RawLog[] }

const CHUNK = 2000n;
const OVERLAP = 40n;
const keyFor = (pool: string) => `batin.v1.events.${pool.toLowerCase()}`;
const hexOf = (u: Uint8Array) => "0x" + Array.from(u, (x) => x.toString(16).padStart(2, "0")).join("");
const bytesOf = (h: string) => {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
};

function load(pool: string, deployBlock: bigint): Cache {
  try {
    const raw = localStorage.getItem(keyFor(pool));
    if (raw) {
      const c = JSON.parse(raw) as Cache;
      if (c.v === 1 && c.pool === pool.toLowerCase()) return c;
    }
  } catch {}
  return { v: 1, pool: pool.toLowerCase(), to: Number(deployBlock) - 1, logs: [] };
}
function save(c: Cache) {
  try { localStorage.setItem(keyFor(c.pool), JSON.stringify(c)); } catch { /* quota: the cache is an optimisation only */ }
}
export function clearEventCache(pool: string) { try { localStorage.removeItem(keyFor(pool)); } catch {} }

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
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
}

export interface SyncInfo { latest: bigint; leaves: number; fetchedRanges: number; ms: number }

/** Brings the local event cache up to the chain head (at least minBlock) and returns all pool events. */
export async function syncPoolEvents(
  client: PublicClient, address: Hex, deployBlock: bigint, minBlock = 0n, onProgress?: (done: number, total: number) => void,
): Promise<{ events: PoolEvents; info: SyncInfo }> {
  const t0 = performance.now();
  const cache = load(address, deployBlock);
  let ranges = 0;
  for (let attempt = 0; ; attempt++) {
    let latest = await client.getBlockNumber();
    for (let i = 0; latest < minBlock && i < 40; i++) { await new Promise((r) => setTimeout(r, 500)); latest = await client.getBlockNumber(); }
    let from = BigInt(cache.to) + 1n - (attempt === 0 ? OVERLAP : 400n);
    if (from < deployBlock) from = deployBlock;
    const jobs: (() => Promise<any[]>)[] = [];
    for (let a = from; a <= latest; a += CHUNK) {
      const b = a + CHUNK - 1n > latest ? latest : a + CHUNK - 1n;
      jobs.push(() => getLogsRetry(client, address, a, b));
    }
    let done = 0;
    const res = await pool(jobs.map((j) => async () => { const r = await j(); onProgress?.(++done, jobs.length); return r; }), 4);
    ranges += jobs.length;
    const seen = new Set(cache.logs.map((l) => l.k));
    for (const logs of res) for (const l of logs as any[]) {
      const k = `${l.blockNumber}:${l.logIndex}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const a: Record<string, string> = {};
      for (const [n, v] of Object.entries(l.args ?? {})) a[n] = typeof v === "bigint" ? v.toString() : String(v);
      cache.logs.push({ k, b: Number(l.blockNumber), i: Number(l.logIndex), e: l.eventName, a, tx: l.transactionHash });
    }
    cache.logs.sort((x, y) => x.b - y.b || x.i - y.i);
    cache.to = Number(latest);
    const events = toEvents(cache.logs);
    const nextIndex = (await client.readContract({ address, abi: BATIN_POOL_ABI, functionName: "nextIndex" })) as bigint;
    if (BigInt(events.commitments.length) >= nextIndex) {
      save(cache);
      return { events, info: { latest, leaves: events.commitments.length, fetchedRanges: ranges, ms: Math.round(performance.now() - t0) } };
    }
    if (attempt >= 8) throw new Error("The RPC node is behind the pool. Try syncing again in a few seconds.");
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
    if (l.e === "DepositPending") {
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
