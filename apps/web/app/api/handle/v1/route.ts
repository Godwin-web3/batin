import { NextResponse } from "next/server";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { decodeAddress } from "@batin/sdk";
import { handleStore } from "@/lib/server/backup-store";
import { limits, clientKey } from "@/lib/server/limits";
export const dynamic = "force-dynamic";
const j = (s: number, b: any) => NextResponse.json(b, { status: s, headers: { "cache-control": "no-store" } });
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const RESERVED = new Set(["batin","admin","support","official","help","security","team","pay","checkout","merchant","wallet","godwin","gloam","circle","usdc","system","root","api","www"]);
export function normalizeHandle(raw: string) {
  return String(raw || "").trim().toLowerCase().replace(/^\$/, "");
}
// $handle directory: handle -> batin address + display name. Payer sees the
// name and confirms before paying (anti-wrong-person). First claim wins;
// reserved names blocked; updates need the claim secret returned once.
// No phone number, no SMS. Lookup rate-limited.
export async function POST(req: Request) {
  const store = handleStore(); if (!store) return j(503, { error: "handle directory not configured" });
  if (!limits.backupWrite.take(clientKey(req))) return j(429, { error: "try later" });
  const b = await req.json().catch(() => null); if (!b) return j(400, { error: "bad body" });
  const handle = normalizeHandle(b.handle);
  if (!/^[a-z0-9_]{3,20}$/.test(handle)) return j(400, { error: "Handle must be 3-20 letters, numbers or underscores." });
  if (RESERVED.has(handle)) return j(400, { error: "That handle is reserved." });
  const id = hash("batin-handle-v1\0" + handle);
  const existing: any = await store.get(id).catch(() => null);
  if (b.action === "lookup") {
    if (!existing?.blob?.address) return j(404, { error: "That handle is not registered on Batin yet." });
    return j(200, { handle, displayName: existing.blob.displayName, address: existing.blob.address });
  }
  if (b.action === "claim") {
    try { decodeAddress(String(b.address || "")); }
    catch { return j(400, { error: "Unlock/create your Batin wallet first." }); }
    const displayName = String(b.displayName || "").trim().slice(0, 40);
    if (!displayName) return j(400, { error: "Add the name payers should see." });
    if (existing?.blob?.address) {
      if (existing.blob.address !== b.address) return j(409, { error: "That handle is taken." });
      return j(200, { ok: true, handle, displayName: existing.blob.displayName, alreadyYours: true });
    }
    const secret = randomBytes(24).toString("base64url");
    await store.put(id, { blob: { handle, displayName, address: b.address }, writeTokenHash: hash(secret), updatedAt: new Date().toISOString() });
    return j(201, { ok: true, handle, displayName, claimSecret: secret });
  }
  if (b.action === "update") {
    if (!existing?.blob?.address) return j(404, { error: "That handle is not registered." });
    const presented = Buffer.from(hash(String(b.secret || "")));
    const stored = Buffer.from(String(existing.writeTokenHash || ""));
    if (presented.length !== stored.length || !timingSafeEqual(presented, stored))
      return j(403, { error: "Bad claim secret." });
    const displayName = String(b.displayName || existing.blob.displayName).trim().slice(0, 40);
    let address = existing.blob.address;
    if (b.address) {
      try { decodeAddress(String(b.address)); address = String(b.address); }
      catch { return j(400, { error: "Bad Batin address." }); }
    }
    await store.put(id, { blob: { handle, displayName, address }, writeTokenHash: existing.writeTokenHash, updatedAt: new Date().toISOString() });
    return j(200, { ok: true, handle, displayName });
  }
  return j(400, { error: "bad action" });
}
