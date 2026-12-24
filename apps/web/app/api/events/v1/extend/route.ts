// EVM pool archive tick: extend every chain's event archive from RPC so
// phones never pay a stale-archive extend on read (Sei fell 463k blocks
// behind with no cron; extend-on-read took 17s+ and sync failed on
// device, 2026-12-24). CRON_SECRET-gated like the Stellar archiver.
// Extend writes incrementally, so a slow chain keeps its progress.
import { NextResponse } from "next/server";
import { extendFromRpc, type ArchivePool } from "@/lib/server/archive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const POOLS: ArchivePool[] = ["sei", "base", "elysium", "bnb", "celo", "robinhood"];

async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const only = new URL(req.url).searchParams.get("pool") as ArchivePool | null;
  const pools = only && POOLS.includes(only) ? [only] : POOLS;
  const out: Record<string, unknown> = {};
  for (const k of pools) {
    out[k] = await extendFromRpc(2000, k, Math.floor(50_000 / pools.length))
      .catch((e) => ({ ok: false, reason: String(e?.shortMessage ?? e?.message ?? e).slice(0, 200) }));
  }
  const ok = Object.values(out).every((r: any) => r.ok);
  return NextResponse.json({ ok, pools: out }, { status: ok ? 200 : 503 });
}

export const GET = run;
export const POST = run;
