import "server-only";
// The web app's Stellar event archive: the durable copy of the Stellar pool's
// contract events, kept because Soroban RPC retains only ~7 days of them and
// wallet sync needs the full history from the deploy ledger. Format, merge
// and integrity logic: packages/sdk/src/stellar-archive. Store selection:
// ./stellar-archive-core. Nothing here is secret — the events are public
// chain data — but the blob store is private so the flag-gated API route is
// the only way out, and no token ever reaches a client.
import { put, get } from "@vercel/blob";
import {
  STELLAR_TESTNET_POOL,
  extendStellarArchive,
  parseStellarArchive,
  type StellarArchive,
  type StellarArchiveStore,
} from "../../../../packages/sdk/src/stellar-archive/index.ts";
import {
  preferNewestStore,
  supabaseStellarArchiveStore,
} from "../../../../packages/sdk/src/stellar-archive/supabase.ts";
import {
  STELLAR_ARCHIVE_BLOB_PATH,
  fileStellarArchiveStore,
  stellarArchiveFilePath,
  stellarArchiveStoreKind,
} from "./stellar-archive-core";

export { stellarArchiveServingEnabled } from "./stellar-archive-core";
export type { StellarArchive };

// Read-only view of the seed bundled with the deployment (.data/stellar-events,
// traced in next.config.ts, refreshed in git by .github/workflows/stellar-archive.yml).
// A durable store that is empty or behind it starts from it, so switching
// stores never restarts from the deploy ledger.
const bundledSeed = () => fileStellarArchiveStore(stellarArchiveFilePath(), { allowTmpFallback: false });

function blobStore(token: string): StellarArchiveStore {
  return {
    async read() {
      const r = await get(STELLAR_ARCHIVE_BLOB_PATH, { access: "private", token, useCache: false });
      if (!r || r.statusCode !== 200) return null;
      return JSON.parse(await new Response(r.stream).text()) as StellarArchive;
    },
    async write(archive) {
      await put(STELLAR_ARCHIVE_BLOB_PATH, JSON.stringify(archive), {
        access: "private",
        token,
        contentType: "application/json",
        addRandomSuffix: false,
        allowOverwrite: true,
        cacheControlMaxAge: 0,
      });
      cache = { at: Date.now(), a: archive };
    },
  };
}

let cachedStore: StellarArchiveStore | null | undefined;
export function stellarArchiveStore(): StellarArchiveStore | null {
  if (cachedStore !== undefined) return cachedStore;
  const kind = stellarArchiveStoreKind();
  if (kind === "supabase")
    cachedStore = preferNewestStore(
      supabaseStellarArchiveStore({
        url: process.env.BATIN_STELLAR_ARCHIVE_SUPABASE_URL!,
        key: process.env.BATIN_STELLAR_ARCHIVE_SUPABASE_KEY!,
        pool: STELLAR_TESTNET_POOL,
      }),
      bundledSeed(),
    );
  else if (kind === "blob")
    cachedStore = preferNewestStore(blobStore(process.env.BATIN_STELLAR_ARCHIVE_BLOB_TOKEN!), bundledSeed());
  else if (kind === "file") cachedStore = fileStellarArchiveStore(stellarArchiveFilePath());
  else cachedStore = null;
  return cachedStore;
}

export const stellarArchiveConfigured = () => stellarArchiveStore() !== null;

let cache: { at: number; a: StellarArchive | null } | undefined;

/** The stored archive, shape- and integrity-checked. Null if none stored yet.
 *  Throws if what is stored fails verification — serving a corrupt archive
 *  silently would be worse than an error. */
export async function readStellarArchive(): Promise<StellarArchive | null> {
  if (cache && Date.now() - cache.at < 60_000) return cache.a;
  const store = stellarArchiveStore();
  if (!store) return null;
  const raw = await store.read();
  const a = raw ? parseStellarArchive(raw) : null;
  cache = { at: Date.now(), a };
  return a;
}

/** Bring the archive up to the RPC tip (the scheduled archiver's one job).
 *  Deliberately not gated by the Stellar UI flag: history has to accumulate
 *  before the UI ships. Callers gate on CRON_SECRET. */
export async function extendStellarArchiveFromRpc() {
  const store = stellarArchiveStore();
  if (!store) return { ok: false as const, reason: "stellar archive store not configured" };
  const r = await extendStellarArchive(store, {
    rpcUrl: process.env.BATIN_STELLAR_RPC_URL || undefined,
  });
  cache = { at: Date.now(), a: r.archive };
  return {
    ok: true as const,
    store: stellarArchiveStoreKind(),
    toLedger: r.archive.toLedger,
    latestLedger: r.latestLedger,
    oldestLedger: r.oldestLedger,
    addedEvents: r.addedEvents,
    eventCount: r.archive.integrity.eventCount,
    leafCount: r.archive.integrity.leafCount,
    rootMatches: r.archive.integrity.rootMatches,
    wrote: r.wrote,
  };
}

export const stellarArchiveMeta = (a: StellarArchive | null) => ({
  network: a?.network ?? "stellar-testnet",
  pool: a?.pool ?? null,
  fromLedger: a?.fromLedger ?? null,
  toLedger: a?.toLedger ?? null,
  updatedAt: a?.updatedAt ?? null,
  eventCount: a?.integrity.eventCount ?? 0,
  leafCount: a?.integrity.leafCount ?? 0,
  rootMatches: a?.integrity.rootMatches ?? null,
});
