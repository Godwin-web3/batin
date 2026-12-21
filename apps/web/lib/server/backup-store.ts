import "server-only";
// Which store backs passkey cloud backup:
//  - BATIN_BACKUP_BLOB_TOKEN set: Vercel Blob, private access (the production choice; needs a
//    private Blob store — the public archive store cannot hold private blobs).
//  - BATIN_BACKUP_STORE=file: local JSON files under .data/passkey-backups (dev / temp test link).
//  - otherwise in production: unconfigured, the API says so instead of silently losing backups
//    to an ephemeral filesystem. In development it falls back to the file store.
import { put, get, del } from "@vercel/blob";
import { fileBackupStore, defaultStoreDir, type BackupStore, type BackupRecord } from "./backup-store-core";

export type { BackupStore, BackupRecord };
export { decideWrite } from "./backup-store-core";

function blobStore(token: string, prefix = "passkey-backups/v1"): BackupStore {
  const path = (id: string) => `${prefix}/${id}.json`;
  return {
    async get(id) {
      const r = await get(path(id), { access: "private", token, useCache: false });
      if (!r || r.statusCode !== 200) return null;
      return JSON.parse(await new Response(r.stream).text()) as BackupRecord;
    },
    async put(id, record) {
      await put(path(id), JSON.stringify(record), {
        access: "private", token, contentType: "application/json",
        addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 0,
      });
    },
    async del(id) { await del(path(id), { token }); },
  };
}

const cached = new Map<string, BackupStore | null>();
function storeFor(prefix: string, fileDir: string): BackupStore | null {
  if (cached.has(prefix)) return cached.get(prefix)!;
  const token = process.env.BATIN_BACKUP_BLOB_TOKEN || process.env.BLOB_READ_WRITE_TOKEN;
  let store: BackupStore | null;
  if (token) store = blobStore(token, prefix);
  else if (process.env.BATIN_BACKUP_STORE === "file" || process.env.NODE_ENV !== "production") store = fileBackupStore(fileDir);
  else store = null;
  cached.set(prefix, store);
  return store;
}
export function backupStore(): BackupStore | null {
  return storeFor("passkey-backups/v1", defaultStoreDir());
}
/** Encrypted activity-log sync: same private Blob store, separate prefix. Ciphertext only. */
export function activitySyncStore(): BackupStore | null {
  return storeFor("activity-sync/v1", defaultStoreDir().replace(/passkey-backups$/, "activity-sync"));
}
// v2: v1 entries could be written without owning the number, so none are carried over.
export function phoneStore(): BackupStore | null { return storeFor("phone-directory/v2", defaultStoreDir().replace(/passkey-backups$/, "phone-directory-v2")); }
export function phonePendingStore(): BackupStore | null { return storeFor("phone-pending/v1", defaultStoreDir().replace(/passkey-backups$/, "phone-pending")); }
export function handleStore(): BackupStore | null { return storeFor("handle-directory/v1", defaultStoreDir().replace(/passkey-backups$/, "handle-directory")); }
export function checkoutStore(): BackupStore | null { return storeFor("checkout/v1", defaultStoreDir().replace(/passkey-backups$/, "checkout")); }
/** One shield receipt tx -> the one checkout session it paid for. */
export function checkoutClaimStore(): BackupStore | null { return storeFor("checkout-claims/v1", defaultStoreDir().replace(/passkey-backups$/, "checkout-claims")); }
