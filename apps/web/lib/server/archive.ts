// Pool event archive. Sei's public RPC nodes prune logs after a few days, so a phone setting up
// on a new device can't rebuild the tree from the chain alone. This archive keeps a copy of the
// pool's events (public chain data only) in a public Vercel Blob.
// Nothing in it is taken on trust:
//  - leaves must be contiguous from 0 and hash to a root the pool knows (isKnownRoot);
//  - every nullifier must be spent on-chain; every deposit must match its on-chain record.
// Anyone may contribute a longer verified copy (a phone that synced before pruning has one); the
// daily cron extends it from the RPC while the newest blocks are still there.
//
// Audit H7: contributions are hints. They are size-bounded/shape-validated
// before any allocation (a huge leafIndex must not DoS verify), a
// contribution that conflicts with the stored copy is rejected (never
// first-write-wins over it), and RPC extend is authoritative on its
// overlap window (poisoned stored logs RPC does not report are removed).
// Ciphertexts of brand-new leaves still cannot be verified server-side;
// clients treat the archive as a hint and RPC-check the overlap.
import "server-only";
import { put, get } from "@vercel/blob";
import { createPublicClient, http, encodeAbiParameters, keccak256, parseAbiItem, type Hex, type PublicClient } from "viem";
import { ATLANTIC_2, BASE_SEPOLIA, ELYSIUM_TESTNET, BNB_TESTNET, ROBINHOOD_TESTNET, BATIN_POOL_ABI, fullTreeRoot, TREE_DEPTH } from "@batin/sdk";
import { CONTRACTS, NETWORK, BASE_CONTRACTS, BASE_NETWORK, ELYSIUM_CONTRACTS, ELYSIUM_NETWORK, BNB_CONTRACTS, BNB_NETWORK, CELO_CONTRACTS, CELO_NETWORK, CELO_SEPOLIA, ROBINHOOD_CONTRACTS, ROBINHOOD_NETWORK } from "@/lib/config";
import { applyRpcWindow, leavesOfLogs, mergeHintLogs, validateLogs } from "@/lib/wallet/event-logs";

export interface RawLog { k: string; b: number; i: number; e: string; a: Record<string, string>; tx: string }
export interface Archive { v: 1; pool: string; to: number; logs: RawLog[] }

export type ArchivePool = "sei" | "base" | "elysium" | "bnb" | "celo" | "robinhood";
export const ARCHIVE_POOLS: Record<ArchivePool, { pool: Hex; deployBlock: number; rpc: string; chain: any; chunk: bigint; depth?: number }> = {
  sei: { pool: CONTRACTS.pool as Hex, deployBlock: CONTRACTS.deployBlock, rpc: NETWORK.rpc, chain: ATLANTIC_2, chunk: 2000n, depth: 27 },
  // Base archive extends via PublicNode (10,000-block log ranges). With the
  // official 200-block cap the archive fell ~295k blocks behind and extend
  // timed out before writing, so phones faced ~1,500 ranges and sync stalled.
  base: { pool: BASE_CONTRACTS.pool as Hex, deployBlock: BASE_CONTRACTS.deployBlock, rpc: BASE_NETWORK.rpc, chain: BASE_SEPOLIA, chunk: 10_000n, depth: 27 },
  elysium: { pool: ELYSIUM_CONTRACTS.pool as Hex, deployBlock: ELYSIUM_CONTRACTS.deployBlock, rpc: ELYSIUM_NETWORK.rpc, chain: ELYSIUM_TESTNET, chunk: 2000n, depth: 27 },
  // BNB testnet RPC caps eth_getLogs at 10,000 blocks; pool address equals Elysium's (same deployer/nonce, different chain).
  bnb: { pool: BNB_CONTRACTS.pool as Hex, deployBlock: BNB_CONTRACTS.deployBlock, rpc: BNB_NETWORK.rpc, chain: BNB_TESTNET, chunk: 9000n, depth: 27 },
  // Celo Sepolia pool (real USDC). Chain-prefixed archive path below.
  celo: { pool: CELO_CONTRACTS.pool as Hex, deployBlock: CELO_CONTRACTS.deployBlock, rpc: CELO_NETWORK.rpc, chain: CELO_SEPOLIA, chunk: 9000n, depth: 27 },
  robinhood: { pool: ROBINHOOD_CONTRACTS.pool as Hex, deployBlock: ROBINHOOD_CONTRACTS.deployBlock, rpc: ROBINHOOD_NETWORK.rpc, chain: ROBINHOOD_TESTNET, chunk: 9000n, depth: 27 },
};
export const archivePoolKey = (raw: string | null): ArchivePool =>
  raw === "base" || raw === "elysium" || raw === "bnb" || raw === "celo" || raw === "robinhood" ? raw : "sei";
// Chain-prefixed key in path where pools share an address on different
// chains (Elysium keeps its original unprefixed path; BNB and Celo prefix).
const pathFor = (k: ArchivePool) => k === "bnb" || k === "celo" || k === "robinhood" ? `events/v1/${k}-${ARCHIVE_POOLS[k].pool.toLowerCase()}.json` : `events/v1/${ARCHIVE_POOLS[k].pool.toLowerCase()}.json`;
const clients = new Map<ArchivePool, PublicClient>();
const poolClient = (k: ArchivePool): PublicClient => {
  let c = clients.get(k);
  if (!c) { c = createPublicClient({ chain: ARCHIVE_POOLS[k].chain, transport: http(ARCHIVE_POOLS[k].rpc, { retryCount: 2, timeout: 20_000 }) }) as PublicClient; clients.set(k, c); }
  return c;
};
const EV = [
  parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event DepositApproved(uint256 indexed id, uint256 firstLeafIndex)"),
  parseAbiItem("event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount)"),
  parseAbiItem("event Shielded(address indexed depositor, uint256 indexed assetId, uint256 amount, uint256 firstLeafIndex, uint256 outputCount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput)"),
  parseAbiItem("event NewNullifier(bytes32 indexed nullifier)"),
] as const;

export const archiveConfigured = () => !!process.env.BLOB_READ_WRITE_TOKEN;
const g = globalThis as any;

export async function readArchive(k: ArchivePool = "sei"): Promise<Archive | null> {
  const mem = (g.__batinArchives ??= {})[k] as { at: number; a: Archive | null } | undefined;
  if (mem && Date.now() - mem.at < 60_000) return mem.a;
  if (!archiveConfigured()) return null;
  let a: Archive | null = null;
  try {
    // Direct pathname get(), never list(): list() is a Blob "advanced
    // request" and the Hobby quota (2,000/month, shared across stores) was
    // 75% burned by 2026-12-24, largely from this read path (6 pools,
    // 60s cache, cold instances). get() is a simple operation.
    const r = await get(pathFor(k), { access: "public", useCache: false });
    if (r && r.statusCode === 200) {
        const raw = (await new Response(r.stream).json()) as Archive;
        // Never serve a stored copy that fails bounds/shape/conflict
        // validation; a poisoned blob is treated as no archive (H7).
        const logs = raw?.v === 1 && Number.isInteger(raw.to) ? validateLogs(raw.logs, { maxBlock: raw.to }) : null;
        a = logs ? { ...raw, logs } : null;
    }
  } catch { a = null; }
  (g.__batinArchives ??= {})[k] = { at: Date.now(), a };
  return a;
}

async function writeArchive(k: ArchivePool, a: Archive) {
  await put(pathFor(k), JSON.stringify(a), { access: "public", contentType: "application/json", addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
  (g.__batinArchives ??= {})[k] = { at: Date.now(), a };
}

export function leavesOf(logs: RawLog[]): bigint[] | null {
  return leavesOfLogs(logs);
}

export const meta = (a: Archive | null) => ({ to: a?.to ?? null, leaves: a ? leavesOf(a.logs)?.length ?? 0 : 0 });

const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;

/** Shape check plus on-chain checks. Returns a reason when the copy is refused. */
export async function verifyLogs(rawLogs: RawLog[], k: ArchivePool = "sei"): Promise<string | null> {
  // Bounds/shape/conflicts first: no allocation from unvalidated hints,
  // and a self-conflicting copy is refused, never first-write-wins (H7).
  const logs = validateLogs(rawLogs, { minBlock: ARCHIVE_POOLS[k].deployBlock });
  if (!logs) return "bad, oversized or conflicting logs";
  const leaves = leavesOf(logs);
  if (!leaves || !leaves.length) return "leaves are not contiguous from 0";
  const c = poolClient(k);
  const root = fullTreeRoot(leaves, ARCHIVE_POOLS[k].depth ?? TREE_DEPTH);
  const known = (await c.readContract({ address: ARCHIVE_POOLS[k].pool, abi: BATIN_POOL_ABI, functionName: "isKnownRoot", args: [h32(root)] })) as boolean;
  if (!known) return "the leaves don't hash to a root the pool knows";
  const nfs = [...new Set(logs.filter((l) => l.e === "NewNullifier").map((l) => l.a.nullifier))];
  const deps = new Map<string, RawLog[]>();
  for (const l of logs) if (l.e.startsWith("Deposit")) deps.set(l.a.id, [...(deps.get(l.a.id) ?? []), l]);
  const checks: (() => Promise<string | null>)[] = [
    ...nfs.map((n) => async () => ((await c.readContract({ address: ARCHIVE_POOLS[k].pool, abi: BATIN_POOL_ABI, functionName: "nullifierSpent", args: [h32(BigInt(n))] })) ? null : "a nullifier isn't spent on-chain")),
    ...[...deps.entries()].map(([id, ls]) => async () => {
      const d = (await c.readContract({ address: ARCHIVE_POOLS[k].pool, abi: BATIN_POOL_ABI, functionName: "deposits", args: [BigInt(id)] })) as any;
      const arr = Array.isArray(d) ? d : [d.commitmentsHash, d.depositor, d.assetId, d.state, d.amount];
      const p = ls.find((l) => l.e === "DepositPending");
      if (p) {
        const hash = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [h32(BigInt(p.a.commitment0)), h32(BigInt(p.a.commitment1))]));
        if (hash.toLowerCase() !== String(arr[0]).toLowerCase() || BigInt(p.a.amount) !== BigInt(arr[4]) || BigInt(p.a.assetId) !== BigInt(arr[2]) || p.a.depositor.toLowerCase() !== String(arr[1]).toLowerCase()) return "a deposit doesn't match the chain";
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

/** Accepts a contributed copy if it verifies and holds more leaves than the archive. */
export async function contribute(body: unknown, k: ArchivePool = "sei"): Promise<{ ok: boolean; reason?: string; leaves?: number }> {
  if (!archiveConfigured()) return { ok: false, reason: "archive not configured" };
  const b = body as Archive;
  if (!b || b.v !== 1 || String(b.pool).toLowerCase() !== ARCHIVE_POOLS[k].pool.toLowerCase() || !Number.isInteger(b.to)) return { ok: false, reason: "not an event copy for this pool" };
  const contributed = validateLogs(b.logs, { minBlock: ARCHIVE_POOLS[k].deployBlock, maxBlock: b.to, untrustedPage: true });
  if (!contributed) return { ok: false, reason: "bad, oversized or conflicting logs" };
  const head = Number(await poolClient(k).getBlockNumber().catch(() => -1n));
  if (head < 0 || b.to > head + 10_000) return { ok: false, reason: "contributed copy claims blocks beyond the chain head" };
  const cur = await readArchive(k);
  const curLeaves = cur ? leavesOf(cur.logs)?.length ?? 0 : 0;
  // A contribution conflicting with the stored copy is rejected outright:
  // it must never overwrite stored history first-write-wins (H7).
  const merged = mergeHintLogs(cur?.logs ?? [], contributed);
  if (!merged) return { ok: false, reason: "contributed copy conflicts with the stored archive" };
  const n = leavesOf(merged)?.length ?? 0;
  if (n <= curLeaves && cur && b.to <= cur.to) return { ok: true, leaves: curLeaves };
  const why = await verifyLogs(merged, k);
  if (why) return { ok: false, reason: why };
  await writeArchive(k, { v: 1, pool: ARCHIVE_POOLS[k].pool.toLowerCase(), to: Math.min(Math.max(b.to, cur?.to ?? 0), head), logs: merged });
  return { ok: true, leaves: n };
}

/**
 * Appends blocks after the archive's end straight from the RPC (cron, or a
 * stale/missing archive on read). Seeds from the deploy block when no
 * archive exists yet — Base needs ~330 small ranges, fetched 8 at a time
 * server-side once instead of on every fresh phone.
 */
const extending = new Map<ArchivePool, Promise<any>>();
export function extendFromRpc(maxRanges = 2000, k: ArchivePool = "sei", budgetMs = 45_000): Promise<{ ok: boolean; reason?: string; to?: number; leaves?: number; partial?: boolean }> {
  const running = extending.get(k);
  if (running) return running;
  const job = (async () => {
    const cfg = ARCHIVE_POOLS[k];
    if (cfg.deployBlock === 0) return { ok: false, reason: "deploy block not set yet for this pool" };
    const cur = await readArchive(k);
    const c = poolClient(k);
    const head = await c.getBlockNumber();
    if (cur && head - BigInt(cur.to) <= cfg.chunk * 2n) return { ok: true, to: cur.to, leaves: leavesOf(cur.logs)?.length ?? 0 };
    const t0 = Date.now();
    let logsSoFar = cur?.logs ?? [];
    let a = cur ? BigInt(cur.to) - 40n : BigInt(cfg.deployBlock);
    if (a < BigInt(cfg.deployBlock)) a = BigInt(cfg.deployBlock);
    const starts: bigint[] = [];
    for (let x = a; x <= head && starts.length < maxRanges; x += cfg.chunk) starts.push(x);
    const width = 8;
    // Incremental: write progress every 32 ranges. The old all-or-nothing
    // extend lost everything when a stale archive (Sei: 463k blocks /
    // 232 ranges on 2026-12-24) hit the 60s function limit, so the archive
    // never caught up and every phone paid the full extend on read.
    let covered = a - 1n;
    for (let i = 0; i < starts.length; i += width) {
      const fresh: RawLog[] = [];
      const batch = starts.slice(i, i + width);
      const results = await Promise.all(batch.map(async (from) => {
        const to = from + cfg.chunk - 1n > head ? head : from + cfg.chunk - 1n;
        for (let attempt = 0; ; attempt++) {
          try {
            return await c.getLogs({ address: cfg.pool, events: EV as any, fromBlock: from, toBlock: to, strict: true });
          } catch (e) {
            if (attempt >= 4) throw e;
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          }
        }
      }));
      for (const logs of results) for (const l of logs as any[]) {
        const args: Record<string, string> = {};
        for (const [n, v] of Object.entries(l.args ?? {})) args[n] = typeof v === "bigint" ? v.toString() : String(v);
        fresh.push({ k: `${l.blockNumber}:${l.logIndex}`, b: Number(l.blockNumber), i: Number(l.logIndex), e: l.eventName, a: args, tx: l.transactionHash });
      }
      const batchTo = starts[Math.min(i + width, starts.length) - 1] + cfg.chunk - 1n;
      const to = Number(batchTo > head ? head : batchTo);
      // RPC authoritative on the overlap window (H7): stored logs in the
      // window RPC does not report are removed. A leaf gap refuses the
      // write instead of truncating history.
      const applied = applyRpcWindow(logsSoFar, fresh, Number(starts[i]), to);
      const leaves = leavesOf(applied.logs);
      if (!leaves) return { ok: false, reason: "gap in leaves: the RPC no longer has the blocks after the archive's end" };
      logsSoFar = applied.logs;
      covered = BigInt(to);
      const last = i + width >= starts.length;
      if (last || (i / width) % 4 === 3 || Date.now() - t0 > budgetMs) {
        await writeArchive(k, { v: 1, pool: cfg.pool.toLowerCase(), to, logs: logsSoFar });
      }
      if (!last && Date.now() - t0 > budgetMs) {
        return { ok: true, partial: true, to, leaves: leaves.length };
      }
    }
    const to = Number(covered > head ? head : covered);
    return { ok: true, to, leaves: leavesOf(logsSoFar)?.length ?? 0 };
  })().finally(() => extending.delete(k));
  extending.set(k, job);
  return job;
}
