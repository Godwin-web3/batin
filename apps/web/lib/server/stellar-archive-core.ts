// Stellar event archive, server core (no Next/server-only imports, so it is
// unit-testable). The archive format/merge/integrity logic lives in the SDK
// (packages/sdk/src/stellar-archive); this file only decides where the web
// app keeps its copy and whether the feature is switched on.
//
// Storage, mirroring passkey cloud backup:
//  - BATIN_STELLAR_ARCHIVE_BLOB_TOKEN set: a PRIVATE Vercel Blob store (its
//    own store/token — the public EVM archive store cannot hold private
//    blobs, and the passkey-backup store should not be shared either). The
//    events themselves are public chain data; private storage just means the
//    only way out is this app's flag-gated API route, never a raw blob URL.
//  - BATIN_STELLAR_ARCHIVE_STORE=file, or non-production: a local JSON file
//    under .data/stellar-events (dev / manual seeding).
//  - otherwise in production: unconfigured, and the API says so instead of
//    silently writing to an ephemeral filesystem and losing history.
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  StellarArchive,
  StellarArchiveStore,
} from "../../../../packages/sdk/src/stellar-archive/index.ts";
import { STELLAR_TESTNET_POOL } from "../../../../packages/sdk/src/stellar-archive/index.ts";

export const STELLAR_ARCHIVE_BLOB_PATH = `stellar-events/v1/${STELLAR_TESTNET_POOL}.json`;

/** Serving gate: the same flag that turns the Stellar UI on, plus a server-only
 *  override so the archive API can be tested before the UI ships. Note the
 *  archiver (extend) is NOT gated by this — history must keep accumulating
 *  while the UI is still off, or retention wins. It is gated by CRON_SECRET. */
export function stellarArchiveServingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_STELLAR_ENABLED === "1" || env.BATIN_STELLAR_ENABLED === "1";
}

export type StellarArchiveStoreKind = "blob" | "file" | null;

export function stellarArchiveStoreKind(
  env: Record<string, string | undefined> = process.env,
): StellarArchiveStoreKind {
  if (env.BATIN_STELLAR_ARCHIVE_BLOB_TOKEN) return "blob";
  if (env.BATIN_STELLAR_ARCHIVE_STORE === "file" || env.NODE_ENV !== "production") return "file";
  return null;
}

export const stellarArchiveFilePath = (env: Record<string, string | undefined> = process.env) =>
  env.BATIN_STELLAR_ARCHIVE_FILE ||
  join(env.BATIN_STELLAR_ARCHIVE_DIR || join(process.cwd(), ".data", "stellar-events"), `${STELLAR_TESTNET_POOL}.json`);

/** Local/dev store: one JSON file, written atomically (tmp + rename). */
export function fileStellarArchiveStore(path: string): StellarArchiveStore {
  return {
    async read() {
      try {
        return JSON.parse(await readFile(path, "utf8")) as StellarArchive;
      } catch {
        return null;
      }
    },
    async write(archive) {
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(archive), { mode: 0o600 });
      await rename(tmp, path);
    },
  };
}
