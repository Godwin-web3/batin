// The pool event archive (see lib/server/archive.ts). GET: the verified copy. GET ?meta=1: its size.
// POST: contribute a longer copy; it is checked against the chain before it is kept.
import { NextResponse } from "next/server";
import { readArchive, contribute, meta, archiveConfigured } from "@/lib/server/archive";
import { limits, clientKey } from "@/lib/server/limits";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const j = (status: number, body: any, cache = "no-store") => NextResponse.json(body, { status, headers: { "cache-control": cache, "access-control-allow-origin": "*" } });

export async function GET(req: Request) {
  if (!archiveConfigured()) return j(503, { code: "NotConfigured", error: "archive not configured" });
  const a = await readArchive();
  if (new URL(req.url).searchParams.has("meta")) return j(200, meta(a), "public, max-age=30");
  if (!a) return j(404, { code: "Empty", error: "no archive yet", ...meta(a) });
  return j(200, a, "public, max-age=30");
}

export async function POST(req: Request) {
  if (!archiveConfigured()) return j(503, { code: "NotConfigured", error: "archive not configured" });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 8_000_000) return j(413, { code: "TooLarge", error: "copy too large" });
  if (!limits.archive.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  let body: unknown;
  try { body = await req.json(); } catch { return j(400, { code: "BadRequest", error: "invalid JSON" }); }
  const r = await contribute(body).catch((e) => ({ ok: false, reason: String(e?.message ?? e).slice(0, 200) }));
  return j(r.ok ? 200 : 422, r);
}
