// Client for encrypted activity-log sync. Sealing/unsealing happens here on the device
// (SDK activity-sync); the API only ever receives ciphertext, its lookup id, and the write
// token. Sync is best-effort: offline or unconfigured storage never blocks the wallet, the
// device log stays the local copy, and the next unlock/append retries the merge.
import {
  sealActivitySync, openActivitySync, activitySyncLookupId, mergeActivityEntries,
  type ActivityEntry,
} from "@batin/sdk";
import type { Activity } from "./activity";

const API = "/api/activity-sync/v1";

/**
 * Merge this device's log with the synced copy and upload the union. Returns the merged
 * log, or null when sync couldn't run (offline, not configured) — caller keeps local.
 * Union merge means a second device restoring the wallet picks up links/QR notes/deposits
 * from the first, and neither side can clobber the other's newer entries.
 */
export async function syncActivity(seed: Uint8Array, local: Activity[]): Promise<Activity[] | null> {
  try {
    const id = activitySyncLookupId(seed);
    const r = await fetch(`${API}?id=${encodeURIComponent(id)}`, { cache: "no-store" });
    let remote: ActivityEntry[] = [];
    let remoteKnown = false;
    if (r.ok) {
      const { blob } = await r.json();
      remote = await openActivitySync(blob, seed);
      remoteKnown = true;
    } else if (r.status === 404) {
      remoteKnown = true; // first device to sync this wallet
    } else {
      return null;
    }
    const merged = mergeActivityEntries(local as unknown as ActivityEntry[], remote) as unknown as Activity[];
    const remoteIds = new Set(remote.map((e) => JSON.stringify(e)));
    const changed = !remoteKnown || merged.length !== remote.length
      || merged.some((e) => !remoteIds.has(JSON.stringify(e)));
    if (changed) {
      const { lookupId, writeToken, blob } = await sealActivitySync(merged as unknown as ActivityEntry[], seed);
      const put = await fetch(API, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: lookupId, writeToken, blob }),
      });
      if (!put.ok) return null;
    }
    return merged;
  } catch {
    return null;
  }
}
