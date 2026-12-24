// Stellar event archive, server core (no Next/server-only imports, so it is
// unit-testable). The archive format/merge/integrity logic lives in the SDK
// (packages/sdk/src/stellar-archive); this file only decides where the web
// app keeps its copy and whether the feature is switched on.
//
// Storage, mirroring passkey cloud backup:
//  - BATIN_STELLAR_ARCHIVE_READ_WRITE_TOKEN (the name Vercel creates when a
//    Blob store is connected with the BATIN_STELLAR_ARCHIVE prefix) or the
//    legacy BATIN_STELLAR_ARCHIVE_BLOB_TOKEN set: a PRIVATE Vercel Blob
//    store (its
//    own store/token — the public EVM archive store cannot hold private
//    blobs, and the passkey-backup store should not be shared either). The
//    events themselves are public chain data; private storage just means the
//    only way out is this app's flag-gated API route, never a raw blob URL.
//  - else Supabase (BATIN_SUPABASE_URL + BATIN_SUPABASE_SERVICE_ROLE_KEY,
//    already set for solver state): the archive is one doc in the existing
//    solver_state table. This is the live durable store until a Blob token
//    is connected under its own env name; connecting a Blob store with the
//    default BLOB_READ_WRITE_TOKEN would clobber the EVM archive/backup
//    fallback, so that route needs a prefixed connection.
//  - BATIN_STELLAR_ARCHIVE_STORE=file, or non-production: a local JSON file
//    under .data/stellar-events (dev / manual seeding).
//    A blob store with nothing in it yet starts from the bundled seed file,
//    so the first durable extend continues the seed instead of refetching
//    from the deploy ledger, which RPC retention has already dropped.
//  - otherwise in production: unconfigured, and the API says so instead of
//    silently writing to an ephemeral filesystem and losing history.
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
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

export type StellarArchiveStoreKind = "blob" | "supabase" | "file" | null;

/** Blob token under either supported env name. The Vercel-created
 *  BATIN_STELLAR_ARCHIVE_READ_WRITE_TOKEN wins when both are set, so a
 *  prefixed store connection is the live store; the older
 *  BATIN_STELLAR_ARCHIVE_BLOB_TOKEN remains a manual alias. */
export function stellarArchiveBlobToken(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return env.BATIN_STELLAR_ARCHIVE_READ_WRITE_TOKEN || env.BATIN_STELLAR_ARCHIVE_BLOB_TOKEN;
}

export function stellarArchiveStoreKind(
  env: Record<string, string | undefined> = process.env,
): StellarArchiveStoreKind {
  if (stellarArchiveBlobToken(env)) return "blob";
  if ((env.BATIN_SUPABASE_URL || env.SUPABASE_URL) &&
      (env.BATIN_SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY)) return "supabase";
  if (env.BATIN_STELLAR_ARCHIVE_STORE === "file" || env.NODE_ENV !== "production") return "file";
  return null;
}

export const stellarArchiveFilePath = (env: Record<string, string | undefined> = process.env) =>
  env.BATIN_STELLAR_ARCHIVE_FILE ||
  join(env.BATIN_STELLAR_ARCHIVE_DIR || join(process.cwd(), ".data", "stellar-events"), `${STELLAR_TESTNET_POOL}.json`);

/** Local/dev store: one JSON file, written atomically (tmp + rename).
 *  On a read-only deployment filesystem (Vercel preview with a seeded
 *  archive file in the repo), writes fall back to a tmpdir copy and reads
 *  prefer it — the seed covers history to deploy time, extend fills the
 *  gap from RPC, and a redeploy re-seeds. Durable storage is the private
 *  Blob store; this is the documented preview fallback, not production. */
//
// Production is the exception: on the production deployment a tmpdir copy is
// not storage. It lives in one function instance, the serving route never
// sees it, and it vanishes on the next cold start. That is exactly how the
// archive froze at its Dec 16 seed while the daily extend cron kept
// "succeeding". So in production a failed write to the real path throws, and
// the extend route reports a loud 500 instead of a quiet 200.
export function fileStellarArchiveStore(
  path: string,
  opts: { allowTmpFallback?: boolean } = {},
): StellarArchiveStore {
  const allowTmpFallback = opts.allowTmpFallback ?? process.env.VERCEL_ENV !== "production";
  const tmpCopy = join(tmpdir(), "batin-stellar-events", basename(path));
  const readJson = async (f: string) => {
    try {
      return JSON.parse(await readFile(f, "utf8")) as StellarArchive;
    } catch {
      return null;
    }
  };
  const writeJson = async (f: string, archive: StellarArchive) => {
    await mkdir(dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(archive), { mode: 0o600 });
    await rename(tmp, f);
  };
  return {
    async read() {
      const extended = await readJson(tmpCopy);
      const seed = await readJson(path);
      if (!extended) return seed;
      if (!seed) return extended;
      return extended.toLedger >= seed.toLedger ? extended : seed;
    },
    async write(archive) {
      try {
        await writeJson(path, archive);
      } catch (e) {
        if (!allowTmpFallback)
          throw new Error(
            `Stellar archive file store is read-only on this deployment (${String((e as NodeJS.ErrnoException)?.code ?? e)}); ` +
              "nothing was saved. Set BATIN_STELLAR_ARCHIVE_READ_WRITE_TOKEN (or BATIN_STELLAR_ARCHIVE_BLOB_TOKEN) or the Supabase env for a durable store.",
          );
        await writeJson(tmpCopy, archive);
      }
    },
  };
}
