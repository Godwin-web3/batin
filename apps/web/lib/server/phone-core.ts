// Phone directory, core logic (no Next/server-only imports, so it is unit-testable).
// Verified numbers and pending registrations live in separate stores: lookup reads only the
// verified one, so starting a registration can never change where a number's money goes.
import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { BackupStore } from "./backup-store-core.ts";
import { verifyPhoneRecord } from "../../../../packages/sdk/src/directory.ts";

export const CODE_TTL_MS = 600_000;
export const MAX_ATTEMPTS = 5;

export interface PhoneStores { verified: BackupStore; pending: BackupStore }
export interface PhoneResult { status: number; body: Record<string, unknown> }

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const r = (status: number, body: Record<string, unknown>): PhoneResult => ({ status, body });
const isAddress = (s: unknown): s is string => typeof s === "string" && /^batin1[A-Za-z0-9_-]+$/.test(s);

/** No SMS sender exists yet, so a code can only be handed back to the caller, which proves nothing
 *  about who owns the number. Allowed only when asked for explicitly, and never in production. */
export const devCodesAllowed = (env: Record<string, string | undefined>) =>
  env.BATIN_PHONE_DEV_CODES === "1" && env.VERCEL_ENV !== "production";

/** The client-sent id is an unsalted SHA-256 of a phone number: enumerable
 *  offline by anyone who copies the store. The store therefore only ever
 *  holds HMAC-SHA256(serverKey, id), so a leaked directory reveals nothing
 *  without the key. Residual: online enumeration through this endpoint is
 *  rate-limited per client, not eliminated; that needs an OPRF/blind lookup
 *  protocol change. Rotating the key orphans existing entries (they must
 *  re-register); registration is off until SMS exists, so the production
 *  directory is expected to be empty at first keying. */
export function phoneStoreKey(id: string, hmacKey: string): string {
  return createHmac("sha256", hmacKey).update(`batin-phone-store-v1:${id}`).digest("hex");
}

/** Key from the environment. In production the directory is disabled rather
 *  than run with an enumerable store; outside production a fixed dev key
 *  keeps local flows working (dev registrations are throwaway). */
export function phoneHmacKey(env: Record<string, string | undefined>): string | null {
  const k = env.BATIN_PHONE_HMAC_KEY;
  if (k && k.length >= 32) return k;
  if (env.VERCEL_ENV === "production") return null;
  return "batin-phone-dev-key-not-for-production";
}

export async function phoneAction(
  stores: PhoneStores, b: any, devCodes: boolean, now = Date.now(), hmacKey?: string,
): Promise<PhoneResult> {
  const rawId = typeof b?.id === "string" ? b.id : "";
  if (!/^[0-9a-f]{64}$/.test(rawId)) return r(400, { error: "bad phone id" });
  // No key = refuse rather than store/serve enumerable ids. Callers in tests
  // may pass a key explicitly; the route always does (see phoneHmacKey).
  if (!hmacKey) return r(503, { error: "phone directory not configured" });
  const id = phoneStoreKey(rawId, hmacKey);
  if (b.action === "lookup") {
    const blob = (await stores.verified.get(id))?.blob as any;
    if (!blob?.address) return r(404, { error: "That number is not registered on Batin yet. Send them a claim link instead." });
    // Signed record (audit HIGH 9): payer verifies on-device that the
    // address's view key signed this lookup id. Legacy records are flagged.
    return r(200, { address: blob.address, sig: blob.sig ?? null, verified: verifyPhoneRecord(rawId, blob.address, blob.sig) });
  }
  if (b.action !== "start" && b.action !== "verify") return r(400, { error: "bad action" });
  if (!devCodes) return r(503, { error: "Phone registration is off until SMS verification is available." });
  if (!isAddress(b.address)) return r(400, { error: "bad batin address" });
  // Registration must be signed by the address being registered, so nobody
  // can point a number they control at someone else's address (or squat a
  // record the real owner cannot later prove).
  if (!verifyPhoneRecord(rawId, b.address, b.sig)) {
    return r(403, { error: "This registration is not signed by that wallet. Unlock the wallet that owns the address and try again." });
  }
  const updatedAt = new Date(now).toISOString();
  const save = (blob: unknown) => stores.pending.put(id, { blob, writeTokenHash: hash(b.address), updatedAt });

  if (b.action === "start") {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await save({ address: b.address, sig: String(b.sig), codeHash: hash(code), exp: now + CODE_TTL_MS, attempts: 0 });
    return r(200, { ok: true, devCode: code });
  }
  const rec = (await stores.pending.get(id))?.blob as any;
  if (!rec || rec.exp < now || rec.attempts >= MAX_ATTEMPTS) return r(400, { error: "code expired, request a new one" });
  // The code is bound to the address that asked for it: if someone else restarted this number's
  // registration, entering their code must not register their address under the owner's session.
  if (rec.address !== b.address) return r(400, { error: "request a new code" });
  if (!timingSafeEqual(Buffer.from(hash(String(b.code || ""))), Buffer.from(rec.codeHash))) {
    await save({ ...rec, attempts: rec.attempts + 1 });
    return r(400, { error: "wrong code" });
  }
  await stores.verified.put(id, { blob: { address: rec.address, sig: rec.sig }, writeTokenHash: hash(rec.address), updatedAt });
  await stores.pending.del(id);
  return r(200, { ok: true });
}
