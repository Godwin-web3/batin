// Daily backstop for the testnet ASP poster (legacy depth-20 Sei pool only;
// the live pool shields instantly) (Vercel cron). Approves deposits left pending in roughly the
// last three days, e.g. if a phone lost its connection before asking. Protected by CRON_SECRET.
import { NextResponse } from "next/server";
import { parseAbiItem, type Hex } from "viem";
import { client, approveDeposits, aspAccount, LEGACY_POOL } from "@/lib/server/chain";
import { LEGACY_POOLS } from "@/lib/config";
import { DEPOSIT_CAP } from "@/lib/wallet/caps";
import { extendFromRpc, archiveConfigured } from "@/lib/server/archive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const EV = [
  parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  parseAbiItem("event DepositApproved(uint256 indexed id, uint256 firstLeafIndex)"),
  parseAbiItem("event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount)"),
];

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!aspAccount()) return NextResponse.json({ error: "not configured" }, { status: 503 });
  // Keep the event archive ahead of RPC pruning (public nodes keep only a few days of logs).
  const archive = archiveConfigured() ? await extendFromRpc(150).catch((e) => ({ ok: false, reason: String(e?.message ?? e).slice(0, 160) })) : null;
  const c = client();
  const latest = await c.getBlockNumber();
  let from = latest - 3n * 86_400n * 2n; // ~2.5 blocks/s upper bound, 3 days
  if (from < BigInt(LEGACY_POOLS.sei.deployBlock)) from = BigInt(LEGACY_POOLS.sei.deployBlock);
  const ranges: [bigint, bigint][] = [];
  for (let a = from; a <= latest; a += 2000n) ranges.push([a, a + 1999n > latest ? latest : a + 1999n]);
  const logs: any[] = [];
  for (let i = 0; i < ranges.length; i += 8) {
    const part = await Promise.all(ranges.slice(i, i + 8).map(([a, b]) => c.getLogs({ address: LEGACY_POOL, events: EV as any, fromBlock: a, toBlock: b, strict: true })));
    for (const p of part) logs.push(...p);
  }
  const done = new Set(logs.filter((l) => l.eventName !== "DepositPending").map((l) => String(l.args.id)));
  const pending = logs.filter((l) => l.eventName === "DepositPending" && !done.has(String(l.args.id)))
    // Defence in depth: the pool already refuses over-cap deposits; never approve one if it somehow exists.
    .filter((l) => { const cap = DEPOSIT_CAP[Number(l.args.assetId) as 1 | 2 | 3 | 4]; return cap !== undefined && (l.args.amount as bigint) <= cap; })
    .slice(0, 10)
    .map((l) => ({ id: l.args.id as bigint, c0: l.args.commitment0 as Hex, c1: l.args.commitment1 as Hex }));
  if (!pending.length) return NextResponse.json({ approved: [], scannedRanges: ranges.length, archive });
  const hash = await approveDeposits(pending);
  return NextResponse.json({ approved: pending.map((p) => p.id.toString()), hash, scannedRanges: ranges.length, archive });
}
