// Supabase (Postgres) store for the Stellar pool event archive.
//
// Why a table and not one JSON blob: each extend writes only the events it
// has not stored yet, then advances the saved `to_ledger`. Events go in
// first and the cursor second, so a run that dies halfway leaves the cursor
// where it was and the next run resumes from there. Nothing is ever deleted
// or overwritten: events are upserted with ignore-duplicates, and the cursor
// only moves forward (stellar_archive_advance uses greatest()).
//
// Plain PostgREST over fetch, no supabase-js dependency, so the same code
// runs in the web app, the archiver script and CI. Schema:
// apps/web/supabase/stellar-archive.sql. The key must be the project's
// service role key: the tables have RLS on and no policies, so nothing else
// can read or write them. Server/CI only; never ship it to a browser.
import type { RawStellarEvent, StellarArchive, StellarArchiveStore } from "./index.ts";

export interface SupabaseStellarArchiveConfig {
  /** Project URL, e.g. https://<ref>.supabase.co */
  url: string;
  /** Service role key (server-side only). */
  key: string;
  pool: string;
  network?: string;
  fetchFn?: typeof fetch;
  /** Rows per insert request. */
  batchSize?: number;
}

interface MetaRow {
  pool: string;
  network: string;
  deploy_ledger: number;
  to_ledger: number;
  updated_at: string;
}

export function supabaseStellarArchiveStore(cfg: SupabaseStellarArchiveConfig): StellarArchiveStore {
  const base = `${cfg.url.replace(/\/+$/, "")}/rest/v1`;
  const fetchFn = cfg.fetchFn ?? fetch;
  const batchSize = cfg.batchSize ?? 500;
  const headers = {
    apikey: cfg.key,
    authorization: `Bearer ${cfg.key}`,
    "content-type": "application/json",
  };
  // Event ids already in the table as of the last read, so write() sends only new rows.
  let storedIds = new Set<string>();

  async function call(path: string, init: RequestInit = {}) {
    const res = await fetchFn(`${base}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`Supabase stellar archive ${init.method ?? "GET"} ${path.split("?")[0]}: HTTP ${res.status} ${body}`);
    }
    return res;
  }

  return {
    async read() {
      const pool = encodeURIComponent(cfg.pool);
      const metaRes = await call(`/stellar_archive_meta?pool=eq.${pool}&select=*`);
      const meta = ((await metaRes.json()) as MetaRow[])[0];
      if (!meta) {
        storedIds = new Set();
        return null;
      }
      const events: RawStellarEvent[] = [];
      const page = 1000;
      for (let offset = 0; ; offset += page) {
        const r = await call(
          `/stellar_archive_events?pool=eq.${pool}&select=raw&order=ledger.asc,id.asc&limit=${page}&offset=${offset}`,
        );
        const rows = (await r.json()) as { raw: RawStellarEvent }[];
        events.push(...rows.map((row) => row.raw));
        if (rows.length < page) break;
      }
      storedIds = new Set(events.map((e) => e.id));
      // Integrity is recomputed by parseStellarArchive on every read, so the
      // stored copy is not trusted; this placeholder only satisfies the type.
      return {
        v: 1,
        network: meta.network,
        pool: meta.pool,
        deployLedger: meta.deploy_ledger,
        fromLedger: meta.deploy_ledger,
        toLedger: meta.to_ledger,
        updatedAt: meta.updated_at,
        events,
        integrity: undefined as unknown as StellarArchive["integrity"],
      } satisfies StellarArchive;
    },

    async write(archive) {
      const fresh = archive.events.filter((e) => !storedIds.has(e.id));
      for (let i = 0; i < fresh.length; i += batchSize) {
        const rows = fresh.slice(i, i + batchSize).map((e) => ({
          pool: archive.pool,
          id: e.id,
          ledger: e.ledger,
          raw: e,
        }));
        await call(`/stellar_archive_events?on_conflict=pool,id`, {
          method: "POST",
          headers: { prefer: "resolution=ignore-duplicates,return=minimal" },
          body: JSON.stringify(rows),
        });
      }
      // Cursor last: only advance once every event up to it is stored.
      await call(`/rpc/stellar_archive_advance`, {
        method: "POST",
        body: JSON.stringify({
          p_pool: archive.pool,
          p_network: archive.network,
          p_deploy_ledger: archive.deployLedger,
          p_to_ledger: archive.toLedger,
          p_updated_at: archive.updatedAt,
          p_integrity: archive.integrity,
        }),
      });
      for (const e of fresh) storedIds.add(e.id);
    },
  };
}

/** Ledgers per day at Stellar's ~5 s close time. */
export const STELLAR_LEDGERS_PER_DAY = 17_280;

/** How far an archive's end trails the chain tip, and whether that is past
 *  the alarm threshold (default one day). */
export function stellarArchiveLag(toLedger: number, latestLedger: number, maxLagLedgers = STELLAR_LEDGERS_PER_DAY) {
  const lag = Math.max(0, latestLedger - toLedger);
  return { lag, stale: lag > maxLagLedgers, hoursBehind: Math.round((lag * 5) / 360) / 10 };
}

/** A store that reads whichever of `primary` and `fallback` is further along
 *  (by toLedger) and writes only to `primary`. Used to start a new durable
 *  store from the seed bundled in git, so it continues that history instead of
 *  refetching from the deploy ledger, which RPC retention has dropped. */
export function preferNewestStore(primary: StellarArchiveStore, fallback: StellarArchiveStore): StellarArchiveStore {
  return {
    async read() {
      const seed = await fallback.read().catch(() => null);
      let stored: StellarArchive | null;
      try {
        stored = await primary.read();
      } catch (e) {
        // Serving should outlive a paused or unreachable store; a write still
        // goes to the primary and fails loudly there.
        if (!seed) throw e;
        console.warn(`stellar archive: primary store unreadable, using seed: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
        return seed;
      }
      if (!stored) return seed;
      if (!seed) return stored;
      return seed.toLedger > stored.toLedger ? seed : stored;
    },
    write: (archive) => primary.write(archive),
  };
}
