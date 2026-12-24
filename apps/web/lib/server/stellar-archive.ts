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
  extendStellarArchive,
  parseStellarArchive,
  type StellarArchive,
  type StellarArchiveStore,
} from "../../../../packages/sdk/src/stellar-archive/index.ts";
import {
  STELLAR_ARCHIVE_BLOB_PATH,
  fileStellarArchiveStore,
  stellarArchiveBlobSnapshotDue,
  stellarArchiveFilePath,
  stellarArchiveBlobToken,
  stellarArchiveStoreKind,
} from "./stellar-archive-core";

export { stellarArchiveServingEnabled } from "./stellar-archive-core";
export type { StellarArchive };

function blobStore(token: string): StellarArchiveStore {
  // Read-only view of the seed bundled with the deployment (.data/stellar-events,
  // traced in next.config.ts). Used when the blob holds an older archive or none
  // yet, so switching to Blob never restarts from the deploy ledger.
  const seed = fileStellarArchiveStore(stellarArchiveFilePath(), { allowTmpFallback: false });
  return {
    async read() {
      const r = await get(STELLAR_ARCHIVE_BLOB_PATH, { access: "private", token, useCache: false });
      const stored =
        r && r.statusCode === 200 ? (JSON.parse(await new Response(r.stream).text()) as StellarArchive) : null;
      const bundled = await seed.read();
      if (!stored) return bundled;
      if (!bundled) return stored;
      return bundled.toLedger > stored.toLedger ? bundled : stored;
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

const SUPABASE_ARCHIVE_DOC = "stellar-archive-v1";
const SUPABASE_SNAPSHOT_MARKER_DOC = "stellar-archive-blob-snapshot-v1";
type SnapshotMarker = { at: number; toLedger: number };

/** Durable store in the existing Supabase solver_state table (service-role
 *  PostgREST, same env as solver state). One doc, CAS on its version column
 *  so concurrent extends cannot silently overwrite each other; a writer that
 *  loses the race re-reads and keeps whichever archive reaches further.
 *  Public chain data, integrity-checked on every read by the caller. */
type SupabaseArchiveStore = StellarArchiveStore & {
  readSnapshotMarker(): Promise<SnapshotMarker | null>;
  writeSnapshotMarker(m: SnapshotMarker): Promise<void>;
};
function supabaseStore(): SupabaseArchiveStore {
  const url = (process.env.BATIN_SUPABASE_URL || process.env.SUPABASE_URL)!.trim().replace(/\/$/, "");
  const key = (process.env.BATIN_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)!.trim();
  const seed = fileStellarArchiveStore(stellarArchiveFilePath(), { allowTmpFallback: false });
  const req = (pathQ: string, init: RequestInit) =>
    fetch(`${url}/rest/v1/${pathQ}`, {
      ...init,
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", ...(init.headers ?? {}) },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  const readDoc = async (): Promise<{ archive: StellarArchive; version: number } | null> => {
    const r = await req(`solver_state?name=eq.${SUPABASE_ARCHIVE_DOC}&select=data,version`, { method: "GET" });
    if (!r.ok) throw new Error(`stellar archive supabase read failed: ${r.status}`);
    const rows = (await r.json()) as { data: StellarArchive; version: number }[];
    return rows.length ? { archive: rows[0].data, version: rows[0].version } : null;
  };
  const readAnyDoc = async <T,>(name: string): Promise<{ data: T; version: number } | null> => {
    const r = await req(`solver_state?name=eq.${name}&select=data,version`, { method: "GET" });
    if (!r.ok) throw new Error(`stellar archive supabase read failed: ${r.status}`);
    const rows = (await r.json()) as { data: T; version: number }[];
    return rows.length ? { data: rows[0].data, version: rows[0].version } : null;
  };
  const writeAnyDoc = async (name: string, data: unknown): Promise<void> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = await readAnyDoc(name);
      const r = cur
        ? await req(`solver_state?name=eq.${name}&version=eq.${cur.version}`, {
            method: "PATCH",
            headers: { prefer: "return=representation" },
            body: JSON.stringify({ data, version: cur.version + 1, updated_at: new Date().toISOString() }),
          })
        : await req("solver_state", {
            method: "POST",
            headers: { prefer: "return=representation" },
            body: JSON.stringify({ name, data, version: 1 }),
          });
      if (r.status === 409) continue;
      if (!r.ok) throw new Error(`stellar archive supabase write failed: ${r.status}`);
      if (((await r.json()) as unknown[]).length) return;
    }
    throw new Error("stellar archive supabase write kept conflicting; nothing was saved");
  };
  const store: SupabaseArchiveStore = {
    async readSnapshotMarker() {
      return (await readAnyDoc<SnapshotMarker>(SUPABASE_SNAPSHOT_MARKER_DOC))?.data ?? null;
    },
    async writeSnapshotMarker(m) {
      await writeAnyDoc(SUPABASE_SNAPSHOT_MARKER_DOC, m);
    },
    async read() {
      const [doc, bundled] = await Promise.all([readDoc(), seed.read()]);
      const stored = doc?.archive ?? null;
      if (!stored) return bundled;
      if (!bundled) return stored;
      return bundled.toLedger > stored.toLedger ? bundled : stored;
    },
    async write(archive) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const cur = await readDoc();
        if (cur && cur.archive.toLedger >= archive.toLedger) {
          cache = { at: Date.now(), a: cur.archive };
          return;
        }
        const r = cur
          ? await req(`solver_state?name=eq.${SUPABASE_ARCHIVE_DOC}&version=eq.${cur.version}`, {
              method: "PATCH",
              headers: { prefer: "return=representation" },
              body: JSON.stringify({ data: archive, version: cur.version + 1, updated_at: new Date().toISOString() }),
            })
          : await req("solver_state", {
              method: "POST",
              headers: { prefer: "return=representation" },
              body: JSON.stringify({ name: SUPABASE_ARCHIVE_DOC, data: archive, version: 1 }),
            });
        if (r.status === 409) continue;
        if (!r.ok) throw new Error(`stellar archive supabase write failed: ${r.status}`);
        const rows = (await r.json()) as unknown[];
        if (rows.length) {
          cache = { at: Date.now(), a: archive };
          return;
        }
        // CAS lost to a concurrent extend: loop re-reads and keeps the further archive.
      }
      throw new Error("stellar archive supabase write kept conflicting; nothing was saved");
    },
  };
  return store;
}

/** Supabase primary + Blob weekly snapshot/read fallback (2026-12-24 quota
 *  call). Reads serve whichever copy reaches further; Blob errors never
 *  fail a read. Writes go to Supabase; Blob gets one snapshot put() at
 *  most weekly and only when the archive advanced, failures swallowed. */
function supabasePrimaryStore(blobToken: string | undefined): StellarArchiveStore {
  const primary = supabaseStore();
  if (!blobToken) return primary;
  const blob = blobStore(blobToken);
  return {
    async read() {
      let stored: StellarArchive | null = null;
      let primaryError: unknown = null;
      try { stored = await primary.read(); } catch (e) { primaryError = e; }
      let snapshot: StellarArchive | null = null;
      try { snapshot = await blob.read(); } catch { snapshot = null; }
      if (!stored && !snapshot && primaryError) throw primaryError;
      if (!stored) return snapshot;
      if (!snapshot) return stored;
      return snapshot.toLedger > stored.toLedger ? snapshot : stored;
    },
    async write(archive) {
      await primary.write(archive);
      try {
        const marker = await primary.readSnapshotMarker().catch(() => null);
        if (stellarArchiveBlobSnapshotDue(marker, archive.toLedger)) {
          await blob.write(archive);
          await primary.writeSnapshotMarker({ at: Date.now(), toLedger: archive.toLedger });
        }
      } catch {
        // Snapshot is a backup, never the write path: Supabase already saved.
      }
      cache = { at: Date.now(), a: archive };
    },
  };
}

let cachedStore: StellarArchiveStore | null | undefined;
export function stellarArchiveStore(): StellarArchiveStore | null {
  if (cachedStore !== undefined) return cachedStore;
  const kind = stellarArchiveStoreKind();
  if (kind === "blob") cachedStore = blobStore(stellarArchiveBlobToken()!);
  else if (kind === "supabase") cachedStore = supabasePrimaryStore(stellarArchiveBlobToken());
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
