// Passkey cloud-backup store, core logic (no Next/server-only imports, so it is unit-testable).
// A record is the sealed blob plus sha256(writeToken). The first write binds the token hash
// (trust on first use: the lookup id is sha256 of the credential id, so only the passkey holder
// can know it); every later write or delete must present a token hashing to the bound value.
import { mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

export interface BackupRecord {
  blob: unknown;
  writeTokenHash: string;
  updatedAt: string;
}

export interface BackupStore {
  get(lookupId: string): Promise<BackupRecord | null>;
  put(lookupId: string, record: BackupRecord): Promise<void>;
  del(lookupId: string): Promise<void>;
}

export type WriteDecision = { ok: true } | { ok: false; status: number; error: string };

/** May this presented token hash write/delete over the existing record? */
export function decideWrite(existing: BackupRecord | null, presentedHash: string): WriteDecision {
  if (!existing) return { ok: true };
  if (existing.writeTokenHash === presentedHash) return { ok: true };
  return { ok: false, status: 403, error: "this backup belongs to a different passkey" };
}

/** Local/dev store: one JSON file per lookup id under a gitignored directory. */
export function fileBackupStore(dir: string): BackupStore {
  // lookupId is validated as 43-char base64url before it reaches here, so it is a safe filename.
  const path = (id: string) => join(dir, `${id}.json`);
  return {
    async get(id) {
      try { return JSON.parse(await readFile(path(id), "utf8")) as BackupRecord; }
      catch { return null; }
    },
    async put(id, record) {
      await mkdir(dir, { recursive: true });
      const tmp = `${path(id)}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(record), { mode: 0o600 });
      await rename(tmp, path(id));
    },
    async del(id) {
      try { await unlink(path(id)); } catch { /* already gone */ }
    },
  };
}

export const defaultStoreDir = () =>
  process.env.BATIN_BACKUP_STORE_DIR || join(process.cwd(), ".data", "passkey-backups");

