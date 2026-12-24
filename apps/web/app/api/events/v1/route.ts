// The pool event archive (see lib/server/archive.ts). GET: the verified copy. GET ?meta=1: its size.
// POST: contribute a longer copy; it is checked against the chain before it is kept.
import { NextResponse } from "next/server";
import { readArchive, contribute, meta, archiveConfigured, archivePoolKey, extendFromRpc } from "@/lib/server/archive";
import { limits, clientKey } from "@/lib/server/limits";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const j = (status: number, body: any, cache = "no-store") => NextResponse.json(body, { status, headers: { "cache-control": cache, "access-control-allow-origin": "*" } });

export async function GET(req: Request) {
  if (!archiveConfigured()) return j(503, { code: "NotConfigured", error: "archive not configured" });
  const params = new URL(req.url).searchParams;
  const k = archivePoolKey(params.get("pool"));
  let a = await readArchive(k);
  if (params.has("meta")) return j(200, meta(a), "public, max-age=30");
  // Seed/refresh server-side when missing or far behind, so a fresh phone
  // fetches one archive instead of hundreds of eth_getLogs ranges.
  let extendReason: string | undefined;
  if (!a || params.has("extend")) {
    // Extending burns RPC quota; it was unauthenticated and unrated, so one
    // caller could loop ?extend=1 and exhaust it. Serve the existing copy
    // when the caller is over the archive budget instead.
    if (!limits.archive.take(clientKey(req))) {
      if (!a) return j(429, { code: "RateLimited", error: "try later" });
      const offset = Math.max(0, Math.floor(Number(params.get("offset") ?? 0)) || 0);
      const logs = a.logs.slice(offset, offset + 100_000);
      return j(200, { ...a, logs, total: a.logs.length, offset, nextOffset: offset + logs.length < a.logs.length ? offset + logs.length : null }, "public, max-age=30");
    }
    const r = await extendFromRpc(2000, k).catch((e) => ({ ok: false, reason: String(e?.shortMessage ?? e?.message ?? e).slice(0, 200) }));
    if (!r.ok) extendReason = r.reason;
    a = await readArchive(k);
  }
  if (!a) return j(404, { code: "Empty", error: "no archive yet", reason: extendReason, ...meta(a) });
  // Bounded pages (Duke B-04): offset/limit slice the log list; limit is
  // hard-capped at one page so no response is an unbounded payload.
  const offset = Math.max(0, Math.floor(Number(params.get("offset") ?? 0)) || 0);
  const limit = Math.min(100_000, Math.max(1, Math.floor(Number(params.get("limit") ?? 100_000)) || 100_000));
  const logs = a.logs.slice(offset, offset + limit);
  const nextOffset = offset + logs.length < a.logs.length ? offset + logs.length : null;
  return j(200, { ...a, logs, total: a.logs.length, offset, nextOffset }, "public, max-age=30");
}

export async function POST(req: Request) {
  if (!archiveConfigured()) return j(503, { code: "NotConfigured", error: "archive not configured" });
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 8_000_000) return j(413, { code: "TooLarge", error: "copy too large" });
  if (!limits.archive.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  let body: unknown;
  try { body = await req.json(); } catch { return j(400, { code: "BadRequest", error: "invalid JSON" }); }
  const r = await contribute(body, archivePoolKey(new URL(req.url).searchParams.get("pool"))).catch((e) => ({ ok: false, reason: String(e?.message ?? e).slice(0, 200) }));
  return j(r.ok ? 200 : 422, r);
}
