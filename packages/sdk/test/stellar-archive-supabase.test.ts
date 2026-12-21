import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  STELLAR_TESTNET_POOL,
  extendStellarArchive,
  parseStellarArchive,
  type RawStellarEvent,
  type StellarArchive,
  type StellarArchiveStore,
} from "../src/stellar-archive/index.ts";
import {
  preferNewestStore,
  stellarArchiveLag,
  supabaseStellarArchiveStore,
} from "../src/stellar-archive/supabase.ts";

// Real testnet history (git copy), so integrity checks run on real events.
const full = parseStellarArchive(
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL(`../../../apps/web/.data/stellar-events/${STELLAR_TESTNET_POOL}.json`, import.meta.url)),
      "utf8",
    ),
  ),
);
const SEED_END = 6281462; // where the Dec 16 seed ended
const seed: StellarArchive = parseStellarArchive({
  ...full,
  toLedger: SEED_END,
  events: full.events.filter((e) => e.ledger <= SEED_END),
});

/** In-memory PostgREST: the two tables and the advance function. */
function fakeSupabase(opts: { failInsertAfter?: number } = {}) {
  const state = { failInsertAfter: opts.failInsertAfter };
  const events = new Map<string, { pool: string; id: string; ledger: number; raw: RawStellarEvent }>();
  const meta = new Map<string, any>();
  let inserts = 0;
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    assert.equal((init.headers as any).apikey, "service-key");
    if (u.pathname === "/rest/v1/stellar_archive_meta") return ok([...meta.values()]);
    if (u.pathname === "/rest/v1/stellar_archive_events" && (init.method ?? "GET") === "GET") {
      const rows = [...events.values()].sort((a, b) => a.ledger - b.ledger || (a.id < b.id ? -1 : 1));
      const off = Number(u.searchParams.get("offset")), lim = Number(u.searchParams.get("limit"));
      return ok(rows.slice(off, off + lim).map((r) => ({ raw: r.raw })));
    }
    if (u.pathname === "/rest/v1/stellar_archive_events" && init.method === "POST") {
      if (state.failInsertAfter !== undefined && inserts++ >= state.failInsertAfter)
        return new Response("boom", { status: 503 });
      for (const r of JSON.parse(String(init.body))) if (!events.has(r.id)) events.set(r.id, r);
      return new Response(null, { status: 201 });
    }
    if (u.pathname === "/rest/v1/rpc/stellar_archive_advance") {
      const p = JSON.parse(String(init.body));
      const cur = meta.get(p.p_pool);
      if (!cur || p.p_to_ledger >= cur.to_ledger)
        meta.set(p.p_pool, {
          pool: p.p_pool, network: p.p_network, deploy_ledger: p.p_deploy_ledger,
          to_ledger: p.p_to_ledger, updated_at: p.p_updated_at,
        });
      return ok(meta.get(p.p_pool).to_ledger);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { events, meta, fetchFn, state };
}

/** RPC returning every real event from startLedger on, with the given tip. */
const rpc = (latestLedger: number) =>
  (async (_url: string, init: RequestInit) => {
    const { params } = JSON.parse(String(init.body));
    const evs = full.events.filter((e) => e.ledger >= (params.startLedger ?? 0));
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: { events: evs, latestLedger, oldestLedger: 6_243_392 } }),
    );
  }) as typeof fetch;

const memStore = (a: StellarArchive | null): StellarArchiveStore => ({
  read: async () => a,
  write: async () => assert.fail("seed must never be written"),
});

test("empty Supabase starts from the seed, stores every event, saves the tip", async () => {
  const db = fakeSupabase();
  const supa = supabaseStellarArchiveStore({ url: "https://x.supabase.co", key: "service-key", pool: STELLAR_TESTNET_POOL, fetchFn: db.fetchFn, batchSize: 7 });
  const store = preferNewestStore(supa, memStore(seed));
  const r = await extendStellarArchive(store, { fetchFn: rpc(6_364_400) });
  assert.equal(r.addedEvents, full.events.length - seed.events.length);
  assert.equal(db.events.size, full.events.length);
  assert.equal(db.meta.get(STELLAR_TESTNET_POOL).to_ledger, 6_364_400);
  const back = parseStellarArchive(await supa.read());
  assert.equal(back.integrity.rootMatches, true);
  assert.equal(back.integrity.leafCount, full.integrity.leafCount);
});

test("a run that dies mid-insert leaves the saved ledger alone; the next run resumes", async () => {
  const db = fakeSupabase({ failInsertAfter: 2 });
  const supa = supabaseStellarArchiveStore({ url: "https://x.supabase.co", key: "service-key", pool: STELLAR_TESTNET_POOL, fetchFn: db.fetchFn, batchSize: 10 });
  const store = preferNewestStore(supa, memStore(seed));
  await assert.rejects(extendStellarArchive(store, { fetchFn: rpc(6_364_400) }), /HTTP 503/);
  assert.equal(db.meta.size, 0, "cursor must not advance past events that were not stored");
  assert.ok(db.events.size > 0 && db.events.size < full.events.length);

  db.state.failInsertAfter = undefined; // the outage is over
  const again = supabaseStellarArchiveStore({ url: "https://x.supabase.co", key: "service-key", pool: STELLAR_TESTNET_POOL, fetchFn: db.fetchFn, batchSize: 10 });
  await extendStellarArchive(preferNewestStore(again, memStore(seed)), { fetchFn: rpc(6_364_500) });
  assert.equal(db.events.size, full.events.length);
  assert.equal(db.meta.get(STELLAR_TESTNET_POOL).to_ledger, 6_364_500);
});

test("an unreachable store still serves the seed; with no seed the error surfaces", async () => {
  const down = { read: async () => { throw new Error("paused"); }, write: async () => {} } as StellarArchiveStore;
  assert.equal((await preferNewestStore(down, memStore(seed)).read())?.toLedger, SEED_END);
  await assert.rejects(preferNewestStore(down, memStore(null)).read(), /paused/);
});

test("lag alarm trips after a day of ledgers", () => {
  assert.equal(stellarArchiveLag(100, 100 + 17_280).stale, false);
  assert.equal(stellarArchiveLag(100, 100 + 17_281).stale, true);
  assert.equal(stellarArchiveLag(6_281_462, 6_364_351).hoursBehind, 115.1);
});
