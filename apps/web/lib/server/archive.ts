// Pool event archive. Sei's public RPC nodes prune logs after a few days, so a phone setting up
// on a new device can't rebuild the tree from the chain alone. This archive keeps a copy of the
// pool's events (public chain data only) in a public Vercel Blob.
// Nothing in it is taken on trust:
//  - leaves must be contiguous from 0 and hash to a root the pool knows (isKnownRoot);
//  - every nullifier must be spent on-chain; every deposit must match its on-chain record.
// Anyone may contribute a longer verified copy (a phone that synced before pruning has one); the
// daily cron extends it from the RPC while the newest blocks are still there.
import "server-only";
import { put, list } from "@vercel/blob";
import { encodeAbiParameters, keccak256, parseAbiItem, type Hex } from "viem";
import { BATIN_POOL_ABI, fullTreeRoot, TREE_DEPTH } from "@batin/sdk";
import { CONTRACTS } from "@/lib/config";
import { client, POOL } from "./chain";

export interface RawLog { k: string; b: number; i: number; e: string; a: Record<string, string>; tx: string }
export interface Archive { v: 1; pool: string; to: number; logs: RawLog[] }

const PATH = `events/v1/${CONTRACTS.pool.toLowerCase()}.json`;
const EV = [
  parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event DepositApproved(uint256 indexed id, uint256 firstLeafIndex)"),
  parseAbiItem("event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount)"),
  parseAbiItem("event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput)"),
  parseAbiItem("event NewNullifier(bytes32 indexed nullifier)"),
] as const;
const NAMES = new Set(["DepositPending", "DepositApproved", "DepositRefunded", "NewCommitment", "NewNullifier"]);

export const archiveConfigured = () => !!process.env.BLOB_READ_WRITE_TOKEN;
const g = globalThis as any;

export async function readArchive(): Promise<Archive | null> {
  const mem = g.__batinArchive as { at: number; a: Archive | null } | undefined;
  if (mem && Date.now() - mem.at < 60_000) return mem.a;
  if (!archiveConfigured()) return null;
  let a: Archive | null = null;
  try {
    const { blobs } = await list({ prefix: PATH, limit: 1 });
    if (blobs[0]) {
      const r = await fetch(blobs[0].url + "?t=" + Date.now(), { cache: "no-store" });
      if (r.ok) a = (await r.json()) as Archive;
    }
  } catch { a = null; }
  g.__batinArchive = { at: Date.now(), a };
  return a;
}

async function writeArchive(a: Archive) {
  await put(PATH, JSON.stringify(a), { access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
  g.__batinArchive = { at: Date.now(), a };
}

export function leavesOf(logs: RawLog[]): bigint[] | null {
  const leaves: bigint[] = [];
  for (const l of logs) if (l.e === "NewCommitment") leaves[Number(l.a.leafIndex)] = BigInt(l.a.commitment);
  for (let i = 0; i < leaves.length; i++) if (leaves[i] === undefined) return null;
  return leaves;
}

export const meta = (a: Archive | null) => ({ to: a?.to ?? null, leaves: a ? leavesOf(a.logs)?.length ?? 0 : 0 });

const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;

/** Shape check plus on-chain checks. Returns a reason when the copy is refused. */
export async function verifyLogs(logs: RawLog[]): Promise<string | null> {
  if (!Array.isArray(logs) || logs.length > 50_000) return "bad logs";
  for (const l of logs) {
    if (!l || typeof l.k !== "string" || !Number.isInteger(l.b) || !Number.isInteger(l.i) || !NAMES.has(l.e) || typeof l.a !== "object" || !/^0x[0-9a-fA-F]{64}$/.test(l.tx)) return "bad log shape";
    if (l.b < CONTRACTS.deployBlock) return "log before the pool existed";
  }
  const leaves = leavesOf(logs);
  if (!leaves || !leaves.length) return "leaves are not contiguous from 0";
  const c = client();
  const root = fullTreeRoot(leaves, TREE_DEPTH);
  const known = (await c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "isKnownRoot", args: [h32(root)] })) as boolean;
  if (!known) return "the leaves don't hash to a root the pool knows";
  const nfs = [...new Set(logs.filter((l) => l.e === "NewNullifier").map((l) => l.a.nullifier))];
  const deps = new Map<string, RawLog[]>();
  for (const l of logs) if (l.e.startsWith("Deposit")) deps.set(l.a.id, [...(deps.get(l.a.id) ?? []), l]);
  const checks: (() => Promise<string | null>)[] = [
    ...nfs.map((n) => async () => ((await c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "nullifierSpent", args: [h32(BigInt(n))] })) ? null : "a nullifier isn't spent on-chain")),
    ...[...deps.entries()].map(([id, ls]) => async () => {
      const d = (await c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [BigInt(id)] })) as any;
      const arr = Array.isArray(d) ? d : [d.commitmentsHash, d.depositor, d.assetId, d.state, d.amount];
      const p = ls.find((l) => l.e === "DepositPending");
      if (p) {
        const hash = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [h32(BigInt(p.a.commitment0)), h32(BigInt(p.a.commitment1))]));
        if (hash.toLowerCase() !== String(arr[0]).toLowerCase() || BigInt(p.a.amount) !== BigInt(arr[4]) || BigInt(p.a.assetId) !== BigInt(arr[2])) return "a deposit doesn't match the chain";
      }
      const state = Number(arr[3]);
      if (ls.some((l) => l.e === "DepositApproved") && state !== 2) return "a deposit isn't approved on-chain";
      if (ls.some((l) => l.e === "DepositRefunded") && state !== 3) return "a deposit isn't refunded on-chain";
      return null;
    }),
  ];
  for (let i = 0; i < checks.length; i += 8) {
    const r = await Promise.all(checks.slice(i, i + 8).map((f) => f().catch(() => "couldn't read the chain")));
    const bad = r.find((x) => x);
    if (bad) return bad;
  }
  return null;
}

function mergeLogs(a: RawLog[], b: RawLog[]): RawLog[] {
  const seen = new Map<string, RawLog>();
  for (const l of [...a, ...b]) if (!seen.has(l.k)) seen.set(l.k, l);
  return [...seen.values()].sort((x, y) => x.b - y.b || x.i - y.i);
}

/** Accepts a contributed copy if it verifies and holds more leaves than the archive. */
export async function contribute(body: unknown): Promise<{ ok: boolean; reason?: string; leaves?: number }> {
  if (!archiveConfigured()) return { ok: false, reason: "archive not configured" };
  const b = body as Archive;
  if (!b || b.v !== 1 || String(b.pool).toLowerCase() !== CONTRACTS.pool.toLowerCase() || !Number.isInteger(b.to)) return { ok: false, reason: "not an event copy for this pool" };
  const cur = await readArchive();
  const curLeaves = cur ? leavesOf(cur.logs)?.length ?? 0 : 0;
  const merged = mergeLogs(cur?.logs ?? [], b.logs);
  const n = leavesOf(merged)?.length ?? 0;
  if (n <= curLeaves && cur && b.to <= cur.to) return { ok: true, leaves: curLeaves };
  const why = await verifyLogs(merged);
  if (why) return { ok: false, reason: why };
  await writeArchive({ v: 1, pool: CONTRACTS.pool.toLowerCase(), to: Math.max(b.to, cur?.to ?? 0), logs: merged });
  return { ok: true, leaves: n };
}

/** Appends blocks after the archive's end straight from the RPC (cron). Needs a complete archive. */
export async function extendFromRpc(maxRanges = 400): Promise<{ ok: boolean; reason?: string; to?: number; leaves?: number }> {
  const cur = await readArchive();
  if (!cur) return { ok: false, reason: "no archive yet: a phone with a full copy must contribute first" };
  const c = client();
  const head = await c.getBlockNumber();
  const fresh: RawLog[] = [];
  let a = BigInt(cur.to) - 40n, ranges = 0;
  for (; a <= head && ranges < maxRanges; a += 2000n, ranges++) {
    const b = a + 1999n > head ? head : a + 1999n;
    const logs = await c.getLogs({ address: POOL, events: EV as any, fromBlock: a, toBlock: b, strict: true });
    for (const l of logs as any[]) {
      const args: Record<string, string> = {};
      for (const [k, v] of Object.entries(l.args ?? {})) args[k] = typeof v === "bigint" ? v.toString() : String(v);
      fresh.push({ k: `${l.blockNumber}:${l.logIndex}`, b: Number(l.blockNumber), i: Number(l.logIndex), e: l.eventName, a: args, tx: l.transactionHash });
    }
  }
  const to = Number(a - 1n > head ? head : a - 1n);
  const merged = mergeLogs(cur.logs, fresh);
  const leaves = leavesOf(merged);
  if (!leaves) return { ok: false, reason: "gap in leaves: the RPC no longer has the blocks after the archive's end" };
  await writeArchive({ v: 1, pool: cur.pool, to, logs: merged });
  return { ok: true, to, leaves: leaves.length };
}
