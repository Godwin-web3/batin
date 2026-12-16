import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STELLAR_TESTNET_POOL,
  STELLAR_TESTNET_DEPLOY_LEDGER,
  StellarEventRetentionError,
  extendStellarArchive,
  fetchRawStellarPoolEvents,
  mergeStellarEvents,
  parseStellarArchive,
  sliceStellarArchive,
  stellarArchiveIntegrity,
  stellarEventName,
  syncStellarPoolEvents,
  type RawStellarEvent,
  type StellarArchive,
  type StellarArchiveStore,
} from "../src/stellar-archive/index.ts";
import { fullTreeRoot } from "../src/merkle.ts";
import { TREE_DEPTH } from "../src/constants.ts";

// --- synthetic raw events: minimal XDR ScVal encoding, mirroring the pool ---
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
const pad4 = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const scSymbol = (s: string) =>
  Buffer.concat([u32(15), u32(Buffer.byteLength(s)), pad4(Buffer.from(s))]).toString("base64");
const scBytes32 = (x: bigint) =>
  Buffer.concat([u32(13), u32(32), Buffer.from(x.toString(16).padStart(64, "0"), "hex")]).toString("base64");
const scU64 = (n: number | bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return Buffer.concat([u32(5), b]).toString("base64");
};
const scMapNextIndex = (n: number) =>
  Buffer.concat([
    u32(17), u32(1), u32(1),
    Buffer.from(scSymbol("next_index"), "base64"),
    Buffer.from(scU64(n), "base64"),
  ]).toString("base64");
const EMPTY_MAP = Buffer.concat([u32(17), u32(0)]).toString("base64");

let seq = 0;
const ev = (ledger: number, topic: string[], value = EMPTY_MAP): RawStellarEvent => ({
  id: String(ledger).padStart(10, "0") + "-" + String(seq++).padStart(10, "0"),
  type: "contract",
  ledger,
  contractId: STELLAR_TESTNET_POOL,
  txHash: "ab".repeat(32),
  transactionIndex: 0,
  operationIndex: 0,
  topic,
  value,
});
const commitmentEv = (ledger: number, leafIndex: number, cm: bigint) =>
  ev(ledger, [scSymbol("new_commitment"), scBytes32(cm), scU64(leafIndex)]);
const rootEv = (ledger: number, root: bigint, nextIndex: number) =>
  ev(ledger, [scSymbol("root_added"), scBytes32(root)], scMapNextIndex(nextIndex));

const LEAVES = [111n, 222n, 333n, 444n];
const ROOT = fullTreeRoot(LEAVES, TREE_DEPTH);
const DEPLOY = STELLAR_TESTNET_DEPLOY_LEDGER;
function history(): RawStellarEvent[] {
  seq = 0;
  return [
    ev(DEPLOY + 1, [scSymbol("deposit_pending"), scU64(0)]),
    commitmentEv(DEPLOY + 2, 0, LEAVES[0]),
    commitmentEv(DEPLOY + 2, 1, LEAVES[1]),
    rootEv(DEPLOY + 2, fullTreeRoot(LEAVES.slice(0, 2), TREE_DEPTH), 2),
    commitmentEv(DEPLOY + 5, 2, LEAVES[2]),
    commitmentEv(DEPLOY + 5, 3, LEAVES[3]),
    rootEv(DEPLOY + 5, ROOT, 4),
    ev(DEPLOY + 6, [scSymbol("new_nullifier"), scBytes32(999n)]),
  ];
}

/** Fake Soroban RPC: serves `events` from a startLedger/cursor, with a
 *  configurable retention floor and tip. Cursor = last event id served. */
function fakeRpc(events: RawStellarEvent[], { oldest = DEPLOY, latest = DEPLOY + 100 } = {}) {
  const calls: any[] = [];
  const fetchFn = async (_url: string, init: any) => {
    const params = JSON.parse(init.body).params;
    calls.push(params);
    const limit = params.pagination.limit;
    let pool = events.filter((e) => e.ledger >= oldest);
    if (params.startLedger !== undefined) pool = pool.filter((e) => e.ledger >= params.startLedger);
    if (params.pagination.cursor) {
      const i = pool.findIndex((e) => e.id === params.pagination.cursor);
      pool = i >= 0 ? pool.slice(i + 1) : [];
    }
    const page = pool.slice(0, limit);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        jsonrpc: "2.0",
        id: 1,
        result: {
          events: page,
          cursor: page.at(-1)?.id ?? params.pagination.cursor ?? "0",
          latestLedger: latest,
          oldestLedger: oldest,
        },
      }),
    } as Response;
  };
  return { fetchFn: fetchFn as typeof fetch, calls };
}

const memoryStore = (): StellarArchiveStore & { value: StellarArchive | null } => ({
  value: null,
  async read() {
    return this.value ? structuredClone(this.value) : null;
  },
  async write(a) {
    this.value = structuredClone(a);
  },
});

test("event names and integrity: leaves contiguous, root matches pool root_added", () => {
  const events = history();
  assert.equal(stellarEventName(events[1]), "new_commitment");
  const i = stellarArchiveIntegrity(events);
  assert.equal(i.eventCount, 8);
  assert.equal(i.leafCount, 4);
  assert.equal(i.computedRoot, ROOT.toString());
  assert.equal(i.lastRootNextIndex, 4);
  assert.equal(i.rootMatches, true);
  assert.equal(i.countsByType.new_commitment, 4);
});

test("integrity refuses a leaf gap and reports a root mismatch", () => {
  const events = history().filter((e) => !(stellarEventName(e) === "new_commitment" && e.ledger === DEPLOY + 5 && e.topic[2] === scU64(2)));
  assert.throws(() => stellarArchiveIntegrity(events), /missing leaf 2/);
  const bad = history();
  bad[6] = rootEv(DEPLOY + 5, ROOT + 1n, 4);
  assert.equal(stellarArchiveIntegrity(bad).rootMatches, false);
});

test("merge dedupes by id and refuses conflicting copies", () => {
  const events = history();
  const { events: merged, added } = mergeStellarEvents(events, events.slice(3));
  assert.equal(merged.length, events.length);
  assert.equal(added, 0);
  const conflict = { ...events[1], value: scMapNextIndex(7) };
  assert.throws(() => mergeStellarEvents(events, [conflict]), /conflicting copies/);
});

test("fetch paginates by cursor and throws on retention expiry", async () => {
  const events = history();
  const { fetchFn, calls } = fakeRpc(events);
  const r = await fetchRawStellarPoolEvents({ fromLedger: DEPLOY, fetchFn, limit: 3 });
  assert.equal(r.events.length, 8);
  assert.ok(calls.length >= 3);
  assert.equal(calls[1].pagination.cursor, events[2].id);

  const aged = fakeRpc(events, { oldest: DEPLOY + 50 });
  await assert.rejects(
    fetchRawStellarPoolEvents({ fromLedger: DEPLOY, fetchFn: aged.fetchFn }),
    (e: any) => e instanceof StellarEventRetentionError && e.oldestLedger === DEPLOY + 50,
  );
});

test("extend: first run from deploy, resume dedupes overlap, cursor advances", async () => {
  const events = history();
  const store = memoryStore();
  const rpc1 = fakeRpc(events, { latest: DEPLOY + 10 });
  const first = await extendStellarArchive(store, { fetchFn: rpc1.fetchFn });
  assert.equal(first.addedEvents, 8);
  assert.equal(first.archive.toLedger, DEPLOY + 10);
  assert.equal(first.archive.integrity.rootMatches, true);
  assert.equal(store.value?.events.length, 8);

  // Later run: one new event, tip moved; overlap re-fetch must not duplicate.
  const later = [...events, ev(DEPLOY + 40, [scSymbol("new_nullifier"), scBytes32(555n)])];
  const rpc2 = fakeRpc(later, { latest: DEPLOY + 50 });
  const second = await extendStellarArchive(store, { fetchFn: rpc2.fetchFn });
  assert.equal(second.addedEvents, 1);
  assert.equal(second.archive.events.length, 9);
  assert.equal(second.archive.toLedger, DEPLOY + 50);
  assert.equal(rpc2.calls[0].startLedger, DEPLOY + 10 - 20 < DEPLOY ? DEPLOY : DEPLOY - 10);
});

test("extend refuses when retention has passed the archive end (gap)", async () => {
  const store = memoryStore();
  await extendStellarArchive(store, { fetchFn: fakeRpc(history(), { latest: DEPLOY + 10 }).fetchFn });
  const aged = fakeRpc(history(), { oldest: DEPLOY + 500, latest: DEPLOY + 600 });
  await assert.rejects(extendStellarArchive(store, { fetchFn: aged.fetchFn }), /archive gap/);
  assert.equal(store.value?.toLedger, DEPLOY + 10); // untouched
});

test("sync merges archive + RPC tail after the deploy ledger ages out", async () => {
  const events = history();
  const store = memoryStore();
  await extendStellarArchive(store, { fetchFn: fakeRpc(events, { latest: DEPLOY + 10 }).fetchFn });

  // Retention now starts after deploy but before the archive's end; one new
  // nullifier landed in the tail.
  const later = [...events, ev(DEPLOY + 80, [scSymbol("new_nullifier"), scBytes32(777n)])];
  const aged = fakeRpc(later, { oldest: DEPLOY + 5, latest: DEPLOY + 90 });
  const synced = await syncStellarPoolEvents({ archive: store.value, fetchFn: aged.fetchFn });
  assert.equal(synced.events.length, 9);
  assert.equal(synced.archiveToLedger, DEPLOY + 10);
  assert.equal(synced.toLedger, DEPLOY + 90);
  assert.equal(synced.integrity.leafCount, 4);
  assert.equal(synced.integrity.rootMatches, true);

  // Without the archive, the same RPC can no longer serve a full history.
  await assert.rejects(
    syncStellarPoolEvents({ fetchFn: aged.fetchFn }),
    (e: any) => e instanceof StellarEventRetentionError,
  );
  // And an archive too stale to bridge the gap is refused, not papered over.
  const tooOld = fakeRpc(later, { oldest: DEPLOY + 500, latest: DEPLOY + 600 });
  await assert.rejects(syncStellarPoolEvents({ archive: store.value, fetchFn: tooOld.fetchFn }), /archive gap/);
});

test("parse validates pool/network and recomputes integrity; slice by ledger range", async () => {
  const store = memoryStore();
  const { archive } = await extendStellarArchive(store, {
    fetchFn: fakeRpc(history(), { latest: DEPLOY + 10 }).fetchFn,
  });
  const parsed = parseStellarArchive(structuredClone(archive));
  assert.equal(parsed.integrity.leafCount, 4);
  assert.throws(() => parseStellarArchive({ ...archive, pool: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4" }), /archive is for pool/);
  assert.throws(() => parseStellarArchive({ ...archive, network: "stellar-mainnet" }), /testnet-only|archive is for/);

  const slice = sliceStellarArchive(archive, DEPLOY + 5, DEPLOY + 6);
  assert.equal(slice.events.length, 4);
  assert.equal(slice.sliceFromLedger, DEPLOY + 5);
  assert.equal(slice.toLedger, archive.toLedger);
});

test("fetch keeps paging past a short page while the cursor window is behind the tip", async () => {
  // Live 2026-12-16: Soroban RPC scans a bounded ledger window per call, so
  // a short page with a cursor far behind latestLedger still has events
  // behind it. Stopping there dropped the newest leaves and wallet sync
  // refused as "event index behind the pool".
  const events = history();
  const toid = (ledger: number) => `${(BigInt(ledger) << 32n) | 4294967295n}-4294967295`;
  let call = 0;
  const fetchFn = (async (_url: string, init: any) => {
    call++;
    const latest = DEPLOY + 9000;
    const page = call === 1 ? events.slice(0, 1) : call === 2 ? events.slice(1) : [];
    const cursor = call === 1 ? toid(DEPLOY + 5000) : toid(latest);
    return {
      ok: true, status: 200,
      json: async () => ({ jsonrpc: "2.0", id: 1, result: { events: page, cursor, latestLedger: latest, oldestLedger: DEPLOY } }),
    } as Response;
  }) as typeof fetch;
  const r = await fetchRawStellarPoolEvents({ fromLedger: DEPLOY, fetchFn, limit: 200 });
  assert.equal(r.events.length, events.length);
  assert.equal(call, 2);
});
