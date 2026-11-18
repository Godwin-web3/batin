// Public pool counts. Reads chain state anyone can read. No addresses of depositors,
// no private amounts, no note contents.
// Closed block windows are cached for good (a log in a finished window does not change).
// Only the tip, and the sponsor balance, are read again.
import "server-only";
import { unstable_cache } from "next/cache";
import { decodeEventLog, parseAbiItem, type Hex, type Log } from "viem";
import { CONTRACTS } from "@/lib/config";
import { client, relayerAccount, POOL } from "./chain";

const FROM = BigInt(CONTRACTS.deployBlock);
const WINDOW = 1900n;
/** Windows ending at least this far behind the head are final enough to cache. */
const FINALITY = 32n;
const TIP_TTL_MS = 60_000;
/** One sponsored proof at the gas price this testnet has actually charged. */
export const PROOF_COST_WEI = 70_000_000_000_000_000n;
/** Below this the app refuses to prove, matching the sponsor check in the wallet. */
export const SPONSOR_EMPTY_WEI = 100_000_000_000_000_000n;
/** A few payments left. The page says so. */
export const SPONSOR_LOW_WEI = 500_000_000_000_000_000n;

const abi = [
  parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event DepositApproved(uint256 indexed id, uint256 firstLeafIndex)"),
  parseAbiItem("event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount)"),
  parseAbiItem("event NewNullifier(bytes32 indexed nullifier)"),
  parseAbiItem("event Unshield(address indexed recipient, uint256 assetId, uint256 amount, address relayer, uint256 fee)"),
];

export type PoolMetrics = {
  block: string;
  readAt: string;
  deposits: number;
  approved: number;
  refunded: number;
  pending: number;
  /** Payments, claims and combines. The chain cannot tell them apart. */
  privateTxs: number;
  withdrawals: number;
  sponsor: { address: Hex; balanceWei: string } | null;
};

type Counts = { deposits: number; approved: number; refunded: number; privateTxs: number; withdrawals: number };

const closedMem = new Map<string, Counts>();
let tipCache: { at: number; from: bigint; to: bigint; counts: Counts; block: bigint; sponsor: PoolMetrics["sponsor"] } | null = null;
let inflight: Promise<PoolMetrics> | null = null;

function emptyCounts(): Counts {
  return { deposits: 0, approved: 0, refunded: 0, privateTxs: 0, withdrawals: 0 };
}

function add(a: Counts, b: Counts): Counts {
  return {
    deposits: a.deposits + b.deposits,
    approved: a.approved + b.approved,
    refunded: a.refunded + b.refunded,
    privateTxs: a.privateTxs + b.privateTxs,
    withdrawals: a.withdrawals + b.withdrawals,
  };
}

function tally(logs: Log[]): Counts {
  const seen = new Set<string>();
  let deposits = 0, approved = 0, refunded = 0;
  const depositTx = new Set<string>();
  const privateTx = new Set<string>();
  const withdrawTx = new Set<string>();
  for (const l of logs) {
    if (!l.transactionHash) continue;
    const hash = l.transactionHash;
    const key = `${hash}:${l.logIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let name: string;
    try { name = decodeEventLog({ abi, data: l.data, topics: l.topics }).eventName; }
    catch { continue; }
    // A deposit proves two dummy notes, so it emits nullifiers too. It is not a payment.
    if (name === "DepositPending") { deposits++; depositTx.add(hash); }
    else if (name === "DepositApproved") approved++;
    else if (name === "DepositRefunded") refunded++;
    else if (name === "NewNullifier") privateTx.add(hash);
    else if (name === "Unshield") withdrawTx.add(hash);
  }
  for (const h of withdrawTx) privateTx.delete(h);
  for (const h of depositTx) privateTx.delete(h);
  return { deposits, approved, refunded, privateTxs: privateTx.size, withdrawals: withdrawTx.size };
}

async function fetchLogs(from: bigint, to: bigint): Promise<Log[]> {
  if (to < from) return [];
  const c = client();
  const out: Log[] = [];
  for (let s = from; s <= to; s += WINDOW) {
    const end = s + WINDOW - 1n > to ? to : s + WINDOW - 1n;
    out.push(...await c.getLogs({ address: POOL, fromBlock: s, toBlock: end }));
  }
  return out;
}

function closedWindows(head: bigint): { from: bigint; to: bigint }[] {
  const limit = head - FINALITY;
  const out: { from: bigint; to: bigint }[] = [];
  if (limit < FROM) return out;
  for (let s = FROM; s + WINDOW - 1n <= limit; s += WINDOW) out.push({ from: s, to: s + WINDOW - 1n });
  return out;
}

async function closedCounts(from: bigint, to: bigint): Promise<Counts> {
  const key = `${from}:${to}`;
  const hit = closedMem.get(key);
  if (hit) return hit;
  const value = await unstable_cache(
    async () => tally(await fetchLogs(from, to)),
    ["batin-pool-metrics", key],
    { revalidate: false },
  )();
  closedMem.set(key, value);
  return value;
}

export function sponsorState(balanceWei: bigint): "ok" | "low" | "empty" {
  if (balanceWei < SPONSOR_EMPTY_WEI) return "empty";
  if (balanceWei < SPONSOR_LOW_WEI) return "low";
  return "ok";
}

export async function readMetrics(): Promise<PoolMetrics> {
  if (tipCache && Date.now() - tipCache.at < TIP_TTL_MS) {
    const closed = closedWindows(tipCache.to);
    if (closed.every((w) => closedMem.has(`${w.from}:${w.to}`))) {
      let counts = tipCache.counts;
      for (const w of closed) counts = add(counts, closedMem.get(`${w.from}:${w.to}`)!);
      return toMetrics(tipCache.block, counts, tipCache.sponsor);
    }
  }
  if (inflight) return inflight;
  inflight = load().finally(() => { inflight = null; });
  return inflight;
}

function toMetrics(block: bigint, counts: Counts, sponsor: PoolMetrics["sponsor"]): PoolMetrics {
  return {
    block: block.toString(),
    readAt: new Date().toISOString(),
    deposits: counts.deposits,
    approved: counts.approved,
    refunded: counts.refunded,
    pending: Math.max(0, counts.deposits - counts.approved - counts.refunded),
    privateTxs: counts.privateTxs,
    withdrawals: counts.withdrawals,
    sponsor,
  };
}

async function load(): Promise<PoolMetrics> {
  const c = client();
  const head = await c.getBlockNumber();
  const windows = closedWindows(head);
  let counts = emptyCounts();
  for (let i = 0; i < windows.length; i += 4) {
    const part = await Promise.all(windows.slice(i, i + 4).map((w) => closedCounts(w.from, w.to)));
    for (const n of part) counts = add(counts, n);
  }
  const tipFrom = windows.length ? windows[windows.length - 1].to + 1n : FROM;
  const tip = tally(await fetchLogs(tipFrom, head));
  counts = add(counts, tip);

  const relayer = relayerAccount();
  const sponsor = relayer
    ? { address: relayer.address, balanceWei: (await c.getBalance({ address: relayer.address })).toString() }
    : null;
  tipCache = { at: Date.now(), from: tipFrom, to: head, counts: tip, block: head, sponsor };
  return toMetrics(head, counts, sponsor);
}
