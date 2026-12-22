// The last fully read private total, so Home can show a number the moment the wallet opens
// while every chain is read again. It is only ever a past, confirmed figure, shown as such
// ("Last seen …, updating"), never a guess. Encrypted with the Activity log's key.
import { readSealed, writeSealed } from "./sealed-store";

export interface LastSeen { total: string; at: string }
const KEY = "batin.v1.lastseen";

export async function readLastSeen(key: Uint8Array): Promise<LastSeen | null> {
  const v = await readSealed<LastSeen>(key, KEY);
  return v && typeof v.total === "string" && /^\d+$/.test(v.total) && typeof v.at === "string" ? v : null;
}

export async function writeLastSeen(key: Uint8Array, v: LastSeen): Promise<void> {
  await writeSealed(key, KEY, v);
}
