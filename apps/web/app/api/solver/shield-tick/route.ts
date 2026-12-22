// Shield-address watcher tick (serverless, no solver process).
//   GET  = Vercel cron daily backstop, CRON_SECRET bearer (Hobby cron
//          is daily-only; parent adds the vercel.json entry:
//          { "path": "/api/solver/shield-tick", "schedule": "37 6 * * *" })
//   POST = public nudge: the app calls this after showing a shield
//          address / sending to one. Rate-limited per client plus a
//          global CAS throttle + lease inside runShieldTick, and the
//          tick itself is bounded (jobs/pending/budget caps). A nudge
//          can only make the watcher look sooner; sweeps re-check
//          on-chain balances and notes are bound to the receiver.
import { NextResponse } from "next/server";
import { limits, clientKey } from "@/lib/server/limits";
import { runShieldTick, shieldServerlessConfigured, secretEqual } from "@/lib/server/serverless-shield";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const j = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret || !secretEqual(req.headers.get("authorization"), `Bearer ${cronSecret}`)) {
    return j(401, { error: "unauthorized" });
  }
  if (!shieldServerlessConfigured()) return j(503, { error: "shield watcher not configured" });
  try {
    const out = await runShieldTick({ origin: new URL(req.url).origin, kind: "cron" });
    return j(200, out);
  } catch (e: any) {
    console.error("shield cron tick:", e?.message);
    return j(500, { error: "shield tick failed" });
  }
}

export async function POST(req: Request) {
  if (!shieldServerlessConfigured()) return j(503, { error: "shield watcher not configured" });
  if (!limits.solverProxy.take(clientKey(req))) {
    return j(429, { error: "Too many requests. Wait a minute and try again." });
  }
  // Body is ignored (no receiver input: a nudge must not become a
  // targeted sweep oracle); drain with a size cap.
  const raw = await req.text().catch(() => "");
  if (raw.length > 1024) return j(413, { error: "Request too large." });
  try {
    const out = await runShieldTick({ origin: new URL(req.url).origin, kind: "nudge" });
    return j(200, out);
  } catch (e: any) {
    console.error("shield nudge tick:", e?.message);
    return j(500, { error: "shield tick failed" });
  }
}
