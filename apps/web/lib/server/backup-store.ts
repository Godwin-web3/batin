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

function blobStore(token: string): BackupStore {
  const path = (id: string) => `passkey-backups/v1/${id}.json`;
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

let cached: BackupStore | null | undefined;
export function backupStore(): BackupStore | null {
  if (cached !== undefined) return cached;
  const token = process.env.BATIN_BACKUP_BLOB_TOKEN || process.env.BLOB_READ_WRITE_TOKEN;
  if (token) cached = blobStore(token);
  else if (process.env.BATIN_BACKUP_STORE === "file" || process.env.NODE_ENV !== "production") cached = fileBackupStore(defaultStoreDir());
  else cached = null;
  return cached;
}
