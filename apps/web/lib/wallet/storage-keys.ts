// Pure storage-key rules for device reset. Kept separate from
// device-keys.ts so the erase boundary can be unit-tested without pulling
// in the prover worker or SDK runtime.
//
// Erasing a device wallet clears only Batin's own keys. Other apps and
// other sites sharing this browser profile keep their storage untouched.
export const isBatinStorageKey = (k: string) => k.startsWith("batin.") || k.startsWith("batin-");

type StorageLike = {
  removeItem: (k: string) => void;
  [key: string]: unknown;
};

/** Remove every Batin key from one storage area; leave all other keys. */
export function clearBatinStorage(storage: StorageLike): void {
  for (const k of Object.keys(storage)) {
    if (isBatinStorageKey(k)) storage.removeItem(k);
  }
}
