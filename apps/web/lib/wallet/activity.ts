// A short, encrypted log, kept on this device and synced ciphertext-only across devices
// (lib/wallet/activity-sync.ts) so a restored wallet keeps its links/QR/deposits feed. of what this device submitted (tx hashes, amounts). The chain
// scan is the source of truth for balances; this log only adds labels the chain can't (e.g. "paid X").
import { randomBytes, b64url, fromB64url } from "@batin/sdk";

export interface Activity {
  at: string;
  kind: "deposit" | "approval" | "payment" | "link" | "claim" | "withdraw" | "refund" | "combine" | "reclaim" | "received";
  asset?: 1 | 2;
  amount?: string; // base units
  hash?: string;
  to?: string;
  note?: string;
  /** Which pool the hash is on. Absent means Sei (every entry before Base). */
  chain?: "sei" | "base" | "stellar" | "elysium" | "bnb";
  /** Bearer claim URL for links whose note can't be rescanned (Stellar). Encrypted at rest with the log. */
  link?: string;
}
const KEY = "batin.v1.activity";

async function aes(key: Uint8Array) {
  return crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function readActivity(key: Uint8Array): Promise<Activity[]> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const { iv, ct } = JSON.parse(raw);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) as BufferSource }, await aes(key), fromB64url(ct) as BufferSource);
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { return []; }
}
/** Replace the device log (after a cross-device merge). Encrypted at rest, same key. */
export async function writeActivity(key: Uint8Array, all: Activity[]): Promise<Activity[]> {
  const capped = all.slice(0, 200);
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, await aes(key), new TextEncoder().encode(JSON.stringify(capped))));
  localStorage.setItem(KEY, JSON.stringify({ iv: b64url(iv), ct: b64url(ct) }));
  return capped;
}
export async function appendActivity(key: Uint8Array, a: Activity): Promise<Activity[]> {
  return writeActivity(key, [a, ...(await readActivity(key))]);
}
