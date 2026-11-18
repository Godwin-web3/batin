// Public pool counts. Reads chain state anyone can read. No addresses of depositors,
// no private amounts, no note contents. Cached for a minute per server instance.
import "server-only";
import { decodeEventLog, parseAbiItem, type Hex } from "viem";
import { CONTRACTS } from "@/lib/config";
import { client, relayerAccount, POOL } from "./chain";

const FROM = BigInt(CONTRACTS.deployBlock);
const CHUNK = 1900n;
const TTL_MS = 60_000;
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

let cache: { at: number; value: PoolMetrics } | null = null;
let inflight: Promise<PoolMetrics> | null = null;

export function sponsorState(balanceWei: bigint): "ok" | "low" | "empty" {
  if (balanceWei < SPONSOR_EMPTY_WEI) return "empty";
  if (balanceWei < SPONSOR_LOW_WEI) return "low";
  return "ok";
}

export async function readMetrics(): Promise<PoolMetrics> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  if (inflight) return inflight;
  inflight = load().finally(() => { inflight = null; });
  return inflight;
}

async function load(): Promise<PoolMetrics> {
  const c = client();
  const head = await c.getBlockNumber();
  const ranges: [bigint, bigint][] = [];
  for (let s = FROM; s <= head; s += CHUNK) ranges.push([s, s + CHUNK - 1n > head ? head : s + CHUNK - 1n]);

  const logs = [];
  for (let i = 0; i < ranges.length; i += 4) {
    const batch = await Promise.all(ranges.slice(i, i + 4).map(([from, to]) => c.getLogs({ address: POOL, fromBlock: from, toBlock: to })));
    for (const part of batch) logs.push(...part);
  }

  const seen = new Set<string>();
  let deposits = 0, approved = 0, refunded = 0;
  const depositTx = new Set<string>();
  const privateTx = new Set<string>();
  const withdrawTx = new Set<string>();
  for (const l of logs) {
    const key = `${l.transactionHash}:${l.logIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let name: string;
    try { name = decodeEventLog({ abi, data: l.data, topics: l.topics }).eventName; }
    catch { continue; }
    // A deposit proves two dummy notes, so it emits nullifiers too. It is not a payment.
    if (name === "DepositPending") { deposits++; depositTx.add(l.transactionHash); }
    else if (name === "DepositApproved") approved++;
    else if (name === "DepositRefunded") refunded++;
    else if (name === "NewNullifier") privateTx.add(l.transactionHash);
    else if (name === "Unshield") withdrawTx.add(l.transactionHash);
  }
  for (const h of withdrawTx) privateTx.delete(h);
  for (const h of depositTx) privateTx.delete(h);

  const relayer = relayerAccount();
  const sponsor = relayer
    ? { address: relayer.address, balanceWei: (await c.getBalance({ address: relayer.address })).toString() }
    : null;

  const value: PoolMetrics = {
    block: head.toString(),
    readAt: new Date().toISOString(),
    deposits, approved, refunded,
    pending: Math.max(0, deposits - approved - refunded),
    privateTxs: privateTx.size,
    withdrawals: withdrawTx.size,
    sponsor,
  };
  cache = { at: Date.now(), value };
  return value;
}
