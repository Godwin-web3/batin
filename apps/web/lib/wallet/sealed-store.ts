// Encrypted local stores, slot-bound (audit Slice B medium: "no slot
// binding/rollback protection; bearer links resurrectable").
//
// Every store seals with AES-GCM additionalData = "batin-store-v2:<slot>",
// so a ciphertext copied from one slot (payroll) cannot be transplanted
// into another (split/activity) and decrypt there. Each write carries a
// monotonic sequence number inside the ciphertext plus a high-water mark
// kept beside it; a rolled-back envelope (older seq than the mark) is
// refused instead of resurrecting spent claim links.
//
// Honest limit: an attacker who can rewrite ALL of localStorage can roll
// back the mark together with the envelope. True rollback protection needs
// an external anchor (server/passkey counter); this stops slot transplants
// and partial/backup-restores, which are the realistic local attacks.
// Legacy v1 envelopes ({iv, ct}, no AD) still read once and are rewritten
// as v2 on the next write.
import { b64url, fromB64url, randomBytes } from "../../../../packages/sdk/src/bytes.ts";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store => localStorage;

// Cache the imported CryptoKey per key-object identity: restore reads many
// sealed stores with the same local key, and re-importing per read/write was
// the dominant restore cost. WeakMap so the key material is not retained
// beyond the caller's own reference (lock drops it).
const keyCache = new WeakMap<Uint8Array, Promise<CryptoKey>>();
function aes(key: Uint8Array) {
  let hit = keyCache.get(key);
  if (!hit) {
    hit = crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
    keyCache.set(key, hit);
  }
  return hit;
}
const ad = (slot: string) => new TextEncoder().encode(`batin-store-v2:${slot}`);
const hwmKey = (slot: string) => `${slot}.hwm`;

export async function readSealed<T>(key: Uint8Array, slot: string, s: Store = store()): Promise<T | null> {
  try {
    const raw = s.getItem(slot);
    if (!raw) return null;
    const env = JSON.parse(raw);
    if (env?.v === 2) {
      const pt = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromB64url(env.iv) as BufferSource, additionalData: ad(slot) as BufferSource },
        await aes(key), fromB64url(env.ct) as BufferSource,
      );
      const body = JSON.parse(new TextDecoder().decode(pt)) as { seq: number; data: T };
      const hwm = Number(s.getItem(hwmKey(slot)) ?? 0);
      if (!Number.isSafeInteger(body.seq) || body.seq < hwm) return null; // rolled back
      return body.data;
    }
    // Legacy v1: no slot binding. Read it, next write upgrades it.
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64url(env.iv) as BufferSource },
      await aes(key), fromB64url(env.ct) as BufferSource,
    );
    return JSON.parse(new TextDecoder().decode(pt)) as T;
  } catch { return null; }
}

export async function writeSealed(key: Uint8Array, slot: string, data: unknown, s: Store = store()): Promise<void> {
  const seq = Number(s.getItem(hwmKey(slot)) ?? 0) + 1;
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: ad(slot) as BufferSource },
    await aes(key), new TextEncoder().encode(JSON.stringify({ seq, data })),
  ));
  s.setItem(slot, JSON.stringify({ v: 2, iv: b64url(iv), ct: b64url(ct) }));
  try { s.setItem(hwmKey(slot), String(seq)); } catch { /* mark is best-effort */ }
}

export function removeSealed(slot: string, s: Store = store()): void {
  try { s.removeItem(slot); } catch { /* ignore */ }
}
