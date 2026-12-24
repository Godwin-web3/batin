// Registry of everything Batin keeps on this device, and what lock/forget
// clear (audit Slice B: "Forget/lock leaves handle secret, event cache, SDK
// scan memo (link secrets), view-key cache").
//
// Lock: in-memory plaintexts die (scan memo, prover worker), the legacy
// plaintext handle secret is purged, session stashes go, and the public
// event cache is dropped (it re-syncs from RPC/archive on unlock; keeping
// it across a lock only helps whoever picks the phone up next).
// Forget: every batin.* key in local + session storage, no exceptions —
// vault, tags, pins, shield cache, sealed stores and their high-water
// marks, UI prefs. The old forget only cleared "batin.v1.*", which left
// "batin.handle.secret.*" (a bearer secret) and "batin.v2.events.*" behind.
import { clearScanMemo } from "@batin/sdk";
import { killProver } from "./prover";
import { clearBatinStorage, isBatinStorageKey } from "./storage-keys";

const isBatinKey = isBatinStorageKey;

function clearMatching(storage: Storage, pred: (k: string) => boolean): void {
  try {
    for (const k of Object.keys(storage)) if (pred(k)) storage.removeItem(k);
  } catch { /* storage unavailable */ }
}

/** The pre-slice handle claim secret was stored in plaintext and never used
 *  again. Signed records replaced it; delete any copy wherever found. */
export function purgeLegacySecrets(): void {
  try { clearMatching(localStorage, (k) => k.startsWith("batin.handle.secret.")); } catch { /* ignore */ }
}

export function clearOnLock(): void {
  clearScanMemo();
  killProver();
  purgeLegacySecrets();
  try {
    clearMatching(localStorage, (k) => k.startsWith("batin.v2.events."));
    clearMatching(sessionStorage, isBatinKey);
  } catch { /* ignore */ }
}

export function clearOnForget(): void {
  clearScanMemo();
  killProver();
  try {
    // Only Batin's own keys — never localStorage.clear(), which would wipe
    // other apps sharing this browser profile.
    clearBatinStorage(localStorage);
    clearBatinStorage(sessionStorage);
  } catch { /* ignore */ }
}
