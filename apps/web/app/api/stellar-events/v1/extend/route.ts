// The Stellar archiver tick: fetch pool events from the archive's resume
// cursor to the RPC tip and append them (dedupe + integrity check inside).
// Protected by CRON_SECRET, like the ASP sweep. Deliberately NOT gated by
// NEXT_PUBLIC_STELLAR_ENABLED: the archive must keep accumulating while the
// Stellar UI is still off, or RPC retention (~7 days) eats the early history.
// Proposed schedule (not yet in vercel.json — see docs/stellar-event-archive.md):
// a Vercel cron hitting this path daily is plenty; hourly is harmless.
import { NextResponse } from "next/server";
import { extendStellarArchiveFromRpc } from "@/lib/server/stellar-archive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const r = await extendStellarArchiveFromRpc();
    return NextResponse.json(r, { status: r.ok ? 200 : 503 });
  } catch (e) {
    // A retention gap or integrity failure must be loud, not a quiet 200.
    return NextResponse.json(
      { ok: false, error: String((e as Error)?.message ?? e).slice(0, 300) },
      { status: 500 },
    );
  }
}

export const GET = run; // Vercel cron sends GET
export const POST = run;
