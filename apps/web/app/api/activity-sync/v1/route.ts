// Encrypted activity-log sync (see packages/sdk/src/activity-sync.ts). Stores ONLY the sealed
// log, keyed by an HKDF lookup id derived from the wallet seed. The server never sees the
// seed, the seal key, or any entry (entries can carry bearer link URLs). First write binds
// sha256(writeToken); later writes/deletes must present the token, which only the seed holder
// can derive. Same private Blob store as passkey backup, separate prefix.
import { NextResponse } from "next/server";
import { validateActivitySyncBlob, isActivitySyncId, activitySyncWriteTokenHash } from "@batin/sdk";
import { activitySyncStore, decideWrite } from "@/lib/server/backup-store";
import { limits, clientKey } from "@/lib/server/limits";

export const dynamic = "force-dynamic";
const j = (status: number, body: any) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const MAX_BODY = 288 * 1024; // 192 KiB ciphertext ceiling, base64url-inflated, plus envelope

export async function GET(req: Request) {
  const store = activitySyncStore();
  if (!store) return j(503, { code: "NotConfigured", error: "activity sync storage is not configured" });
  if (!limits.activityRead.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  const id = new URL(req.url).searchParams.get("id");
  if (!isActivitySyncId(id)) return j(400, { code: "BadRequest", error: "bad activity id" });
  const rec = await store.get(id).catch(() => null);
  if (!rec) return j(404, { code: "NotFound", error: "no synced activity for this wallet" });
  return j(200, { blob: rec.blob, updatedAt: rec.updatedAt });
}

async function body(req: Request): Promise<any | null> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) return null;
  const text = await req.text().catch(() => "");
  if (text.length > MAX_BODY) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export async function PUT(req: Request) {
  const store = activitySyncStore();
  if (!store) return j(503, { code: "NotConfigured", error: "activity sync storage is not configured" });
  if (!limits.activityWrite.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  const b = await body(req);
  if (!b || !isActivitySyncId(b.id) || typeof b.writeToken !== "string" || b.writeToken.length > 128) {
    return j(400, { code: "BadRequest", error: "bad activity request" });
  }
  const bad = validateActivitySyncBlob(b.blob);
  if (bad) return j(422, { code: "BadBlob", error: bad });
  const existing = await store.get(b.id).catch(() => null);
  const decision = decideWrite(existing, activitySyncWriteTokenHash(b.writeToken));
  if (!decision.ok) return j(decision.status, { code: "Forbidden", error: decision.error });
  const updatedAt = new Date().toISOString();
  await store.put(b.id, { blob: b.blob, writeTokenHash: activitySyncWriteTokenHash(b.writeToken), updatedAt });
  return j(200, { ok: true, updatedAt });
}

export async function DELETE(req: Request) {
  const store = activitySyncStore();
  if (!store) return j(503, { code: "NotConfigured", error: "activity sync storage is not configured" });
  if (!limits.activityWrite.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  const b = await body(req);
  if (!b || !isActivitySyncId(b.id) || typeof b.writeToken !== "string" || b.writeToken.length > 128) {
    return j(400, { code: "BadRequest", error: "bad activity request" });
  }
  const existing = await store.get(b.id).catch(() => null);
  if (!existing) return j(200, { ok: true });
  const decision = decideWrite(existing, activitySyncWriteTokenHash(b.writeToken));
  if (!decision.ok) return j(decision.status, { code: "Forbidden", error: decision.error });
  await store.del(b.id);
  return j(200, { ok: true });
}
