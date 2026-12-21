// Payments that left this phone but haven't been confirmed yet. A row goes in
// the moment money may move (the first step that talks to a chain or relayer),
// before the outcome is known, and comes out when the payment is confirmed or
// the owner says they've checked. It stays on this device only: it is not part
// of the synced Activity log, so a cleared row can't come back from another
// device. Encrypted at rest with the same key as the Activity log.
import { randomBytes, b64url, fromB64url } from "@batin/sdk";
import { settleOnLoad, type Inflight } from "./inflight-rules";

export type { Inflight } from "./inflight-rules";
export { sameUnresolved } from "./inflight-rules";


const KEY = "batin.v1.inflight";

async function aes(key: Uint8Array) {
  return crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Rows as saved, for edits during this page's life. */
export async function readInflightRaw(key: Uint8Array): Promise<Inflight[]> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const { iv, ct } = JSON.parse(raw);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) as BufferSource }, await aes(key), fromB64url(ct) as BufferSource);
    const rows = JSON.parse(new TextDecoder().decode(pt));
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}

/** On unlock: rows saved by an earlier page were never answered on that page, so they all read as unknown. */
export async function readInflight(key: Uint8Array): Promise<Inflight[]> {
  return settleOnLoad(await readInflightRaw(key));
}

export async function writeInflight(key: Uint8Array, all: Inflight[]): Promise<Inflight[]> {
  const kept = all.slice(0, 20);
  if (kept.length === 0) { localStorage.removeItem(KEY); return kept; }
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, await aes(key), new TextEncoder().encode(JSON.stringify(kept))));
  localStorage.setItem(KEY, JSON.stringify({ iv: b64url(iv), ct: b64url(ct) }));
  return kept;
}

export function newInflightId(): string {
  return b64url(randomBytes(9));
}
