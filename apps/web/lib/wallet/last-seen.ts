// The last fully read private total, so Home can show a number the moment the wallet opens
// while every chain is read again. It is only ever a past, confirmed figure, shown as such
// ("Last seen …, updating"), never a guess. Encrypted with the Activity log's key.
import { randomBytes, b64url, fromB64url } from "@batin/sdk";

export interface LastSeen { total: string; at: string }
const KEY = "batin.v1.lastseen";

async function aes(key: Uint8Array) {
  return crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function readLastSeen(key: Uint8Array): Promise<LastSeen | null> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const { iv, ct } = JSON.parse(raw);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) as BufferSource }, await aes(key), fromB64url(ct) as BufferSource);
    const v = JSON.parse(new TextDecoder().decode(pt));
    return v && typeof v.total === "string" && /^\d+$/.test(v.total) && typeof v.at === "string" ? v : null;
  } catch { return null; }
}

export async function writeLastSeen(key: Uint8Array, v: LastSeen): Promise<void> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, await aes(key), new TextEncoder().encode(JSON.stringify(v))));
  localStorage.setItem(KEY, JSON.stringify({ iv: b64url(iv), ct: b64url(ct) }));
}
