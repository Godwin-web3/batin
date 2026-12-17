// Phone directory, core logic (no Next/server-only imports, so it is unit-testable).
// Verified numbers and pending registrations live in separate stores: lookup reads only the
// verified one, so starting a registration can never change where a number's money goes.
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import type { BackupStore } from "./backup-store-core.ts";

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

export async function phoneAction(stores: PhoneStores, b: any, devCodes: boolean, now = Date.now()): Promise<PhoneResult> {
  const id = typeof b?.id === "string" ? b.id : "";
  if (!/^[0-9a-f]{64}$/.test(id)) return r(400, { error: "bad phone id" });
  if (b.action === "lookup") {
    const address = ((await stores.verified.get(id))?.blob as any)?.address;
    if (!address) return r(404, { error: "That number is not registered on Batin yet. Send them a claim link instead." });
    return r(200, { address });
  }
  if (b.action !== "start" && b.action !== "verify") return r(400, { error: "bad action" });
  if (!devCodes) return r(503, { error: "Phone registration is off until SMS verification is available." });
  if (!isAddress(b.address)) return r(400, { error: "bad batin address" });
  const updatedAt = new Date(now).toISOString();
  const save = (blob: unknown) => stores.pending.put(id, { blob, writeTokenHash: hash(b.address), updatedAt });

  if (b.action === "start") {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await save({ address: b.address, codeHash: hash(code), exp: now + CODE_TTL_MS, attempts: 0 });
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
  await stores.verified.put(id, { blob: { address: rec.address }, writeTokenHash: hash(rec.address), updatedAt });
  await stores.pending.del(id);
  return r(200, { ok: true });
}
