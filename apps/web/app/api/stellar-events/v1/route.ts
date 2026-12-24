// The Stellar pool event archive (see lib/server/stellar-archive.ts).
// GET: the verified archive (full history from the deploy ledger).
// GET ?from=<ledger>&to=<ledger>: only that ledger range (inclusive).
// GET ?meta=1: size/coverage only.
// Flag-gated: 404 unless NEXT_PUBLIC_STELLAR_ENABLED=1 (or the server-only
// BATIN_STELLAR_ENABLED=1 override). Public chain data only; no secrets.
import { NextResponse, after } from "next/server";
import {
  readStellarArchive,
  stellarArchiveConfigured,
  stellarArchiveMeta,
  stellarArchiveServingEnabled,
  extendStellarArchiveFromRpc,
} from "@/lib/server/stellar-archive";
import { sliceStellarArchive } from "../../../../../../packages/sdk/src/stellar-archive/index.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const j = (status: number, body: any, cache = "no-store") =>
  NextResponse.json(body, { status, headers: { "cache-control": cache, "access-control-allow-origin": "*" } });

export async function GET(req: Request) {
  if (!stellarArchiveServingEnabled()) return j(404, { code: "Disabled", error: "stellar is not enabled" });
  if (!stellarArchiveConfigured()) return j(503, { code: "NotConfigured", error: "stellar archive not configured" });
  const params = new URL(req.url).searchParams;
  let a;
  try {
    a = await readStellarArchive();
  } catch (e) {
    return j(500, { code: "ArchiveInvalid", error: String((e as Error)?.message ?? e).slice(0, 200) });
  }
  // Self-heal staleness: daily cron alone leaves the archive hours behind,
  // forcing every wallet into a long RPC tail. Extend in the background
  // when stale (in-instance throttle; extend itself dedupes/integrity-checks).
  const g = globalThis as any;
  if (a && Date.now() - Date.parse(a.updatedAt) > 20 * 60_000 && Date.now() - (g.__batinStellarExtendAt ?? 0) > 10 * 60_000) {
    g.__batinStellarExtendAt = Date.now();
    after(() => extendStellarArchiveFromRpc().catch(() => {}));
  }
  if (params.has("meta")) return j(200, stellarArchiveMeta(a), "public, max-age=30");
  if (!a) return j(404, { code: "Empty", error: "no stellar archive yet", ...stellarArchiveMeta(a) });

  const fromRaw = params.get("from");
  const toRaw = params.get("to");
  if (fromRaw === null && toRaw === null) return j(200, a, "public, max-age=30");
  const from = fromRaw === null ? a.fromLedger : Number(fromRaw);
  const to = toRaw === null ? a.toLedger : Number(toRaw);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from)
    return j(400, { code: "BadRequest", error: "from/to must be integers with from <= to" });
  return j(200, sliceStellarArchive(a, from, to), "public, max-age=30");
}
