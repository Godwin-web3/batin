// Payments that left this phone but haven't been confirmed yet. A row goes in
// the moment money may move (the first step that talks to a chain or relayer),
// before the outcome is known, and comes out when the payment is confirmed or
// the owner says they've checked. It stays on this device only: it is not part
// of the synced Activity log, so a cleared row can't come back from another
// device. Encrypted at rest with the same key as the Activity log.
import { randomBytes, b64url } from "@batin/sdk";
import { readSealed, writeSealed, removeSealed } from "./sealed-store";
import { settleOnLoad, type Inflight } from "./inflight-rules";

export type { Inflight } from "./inflight-rules";
export { sameUnresolved } from "./inflight-rules";


const KEY = "batin.v1.inflight";

/** Rows as saved, for edits during this page's life. */
export async function readInflightRaw(key: Uint8Array): Promise<Inflight[]> {
  const rows = await readSealed<Inflight[]>(key, KEY);
  return Array.isArray(rows) ? rows : [];
}

/** On unlock: rows saved by an earlier page were never answered on that page, so they all read as unknown. */
export async function readInflight(key: Uint8Array): Promise<Inflight[]> {
  return settleOnLoad(await readInflightRaw(key));
}

export async function writeInflight(key: Uint8Array, all: Inflight[]): Promise<Inflight[]> {
  const kept = all.slice(0, 20);
  if (kept.length === 0) { removeSealed(KEY); return kept; }
  await writeSealed(key, KEY, kept);
  return kept;
}

export function newInflightId(): string {
  return b64url(randomBytes(9));
}
