// Passkey cloud backup (see docs/passkey-cloud-backup.md). Stores ONLY the seed sealed with the
// passkey's PRF secret, keyed by sha256(credentialId). The server never sees the seed, the PRF
// output, or the credential id. First write binds sha256(writeToken); later writes/deletes must
// present the token, which only the passkey holder can derive.
import { NextResponse } from "next/server";
import { validateCloudBackup, isCloudLookupId, cloudWriteTokenHash } from "@batin/sdk";
import { backupStore, decideWrite } from "@/lib/server/backup-store";
import { limits, clientKey } from "@/lib/server/limits";

export const dynamic = "force-dynamic";
const j = (status: number, body: any) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const MAX_BODY = 2048; // a valid v1 blob is ~200 bytes; anything bigger is not a backup

export async function GET(req: Request) {
  const store = backupStore();
  if (!store) return j(503, { code: "NotConfigured", error: "passkey backup storage is not configured" });
  if (!limits.backupRead.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  const id = new URL(req.url).searchParams.get("id");
  if (!isCloudLookupId(id)) return j(400, { code: "BadRequest", error: "bad backup id" });
  const rec = await store.get(id).catch(() => null);
  if (!rec) return j(404, { code: "NotFound", error: "no passkey backup for this passkey" });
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
  const store = backupStore();
  if (!store) return j(503, { code: "NotConfigured", error: "passkey backup storage is not configured" });
  if (!limits.backupWrite.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  const b = await body(req);
  if (!b || !isCloudLookupId(b.id) || typeof b.writeToken !== "string" || b.writeToken.length > 128) {
    return j(400, { code: "BadRequest", error: "bad backup request" });
  }
  const bad = validateCloudBackup(b.blob);
  if (bad) return j(422, { code: "BadBlob", error: bad });
  const existing = await store.get(b.id).catch(() => null);
  const decision = decideWrite(existing, cloudWriteTokenHash(b.writeToken));
  if (!decision.ok) return j(decision.status, { code: "Forbidden", error: decision.error });
  const updatedAt = new Date().toISOString();
  await store.put(b.id, { blob: b.blob, writeTokenHash: cloudWriteTokenHash(b.writeToken), updatedAt });
  return j(200, { ok: true, updatedAt });
}

export async function DELETE(req: Request) {
  const store = backupStore();
  if (!store) return j(503, { code: "NotConfigured", error: "passkey backup storage is not configured" });
  if (!limits.backupWrite.take(clientKey(req))) return j(429, { code: "RateLimited", error: "try later" });
  const b = await body(req);
  if (!b || !isCloudLookupId(b.id) || typeof b.writeToken !== "string" || b.writeToken.length > 128) {
    return j(400, { code: "BadRequest", error: "bad backup request" });
  }
  const existing = await store.get(b.id).catch(() => null);
  if (!existing) return j(200, { ok: true });
  const decision = decideWrite(existing, cloudWriteTokenHash(b.writeToken));
  if (!decision.ok) return j(decision.status, { code: "Forbidden", error: decision.error });
  await store.del(b.id);
  return j(200, { ok: true });
}
