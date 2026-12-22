// Audit H7 regression tests: archives are hints, RPC is authoritative on
// overlap, conflict = drop/resync, hard bounds, Stellar root fail-closed,
// scan-memo clear. Testnet only, unaudited.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys } from "../src/keys.ts";
import { clearScanMemo, scanEvents, type PoolEvents } from "../src/scan.ts";
import { encryptNote, plaintextToNote, KIND_NOTE } from "../src/noteenc.ts";
import { noteCommitment } from "../src/poseidon.ts";
import { PoolEventCache } from "../src/cache.ts";
import { DEPLOYMENT } from "../src/chain.ts";
import { fullTreeRoot } from "../src/merkle.ts";
import { MAX_POOL_LEAVES, TREE_DEPTH } from "../src/constants.ts";
import {
  parseStellarArchive, syncStellarPoolEvents,
  STELLAR_TESTNET_POOL, STELLAR_TESTNET_DEPLOY_LEDGER, type RawStellarEvent,
} from "../src/stellar-archive/index.ts";
import { BatinStellarWallet } from "../src/stellar/wallet.ts";

const archiveWith = (logs: any[]) => ({ v: 1, pool: DEPLOYMENT.pool.toLowerCase(), to: 500, logs });
const cmLog = (k: string, b: number, cm: string, leafIndex: string, enc = "0x0102") =>
  ({ k, b, i: 0, e: "NewCommitment", a: { commitment: cm, leafIndex, encryptedOutput: enc }, tx: "0x" + "a".repeat(64) });
const nfLog = (k: string, b: number, nf: string) =>
  ({ k, b, i: 1, e: "NewNullifier", a: { nullifier: nf }, tx: "0x" + "b".repeat(64) });

test("H7 bounds: huge leafIndex / oversized ciphertext / oversized archive refused before allocation", () => {
  assert.throws(
    () => PoolEventCache.fromArchive(archiveWith([cmLog("10:0", 10, "5", String(MAX_POOL_LEAVES))])),
    /out of bounds/);
  assert.throws(
    () => PoolEventCache.fromArchive(archiveWith([cmLog("10:0", 10, "5", "999999999")])),
    /out of bounds/);
  assert.throws(
    () => PoolEventCache.fromArchive(archiveWith([cmLog("10:0", 10, "5", "0", "0x" + "ab".repeat(600))])),
    /ciphertext|archive bound/);
  assert.throws(
    () => PoolEventCache.fromArchive(archiveWith(Array(100_001).fill(cmLog("10:0", 10, "5", "0")))),
    /archive bound/);
  const ev: PoolEvents = {
    deposits: [], approved: [], refunded: [], nullifiers: [],
    commitments: [{ cm: 5n, leafIndex: 999_999_999, enc: new Uint8Array(0) }],
  };
  assert.throws(() => scanEvents(ev, deriveKeys(new Uint8Array(32).fill(7)), 84532n, DEPLOYMENT.pool), /out of bounds/);
});

test("H7: fake archived nullifier inside RPC overlap is dropped, not union-merged", async () => {
  const cache = PoolEventCache.fromArchive(archiveWith([
    cmLog("10:0", 10, "5", "0"),
    nfLog("95:1", 95, "777"), // fake: RPC window will not report it
  ]));
  cache.to = 90n;
  cache.fromBlock = 0n;
  assert.deepEqual(cache.events.nullifiers, [777n]);
  const fakeClient: any = {
    getBlockNumber: async () => 100n,
    getLogs: async () => [], // RPC authoritative: no nullifier in [71,100]
  };
  const ev = await cache.update(fakeClient);
  assert.deepEqual(ev.nullifiers, [], "fake nullifier must not hide a note forever");
  assert.equal(ev.commitments.length, 1, "pre-window leaf kept");
});

test("H7: conflict resync fails closed when RPC cannot cover history, cache left empty", async () => {
  const cache = PoolEventCache.fromArchive(archiveWith([cmLog("10:0", 10, "5", "0", "0x0102")]));
  cache.to = 90n;
  cache.fromBlock = 0n;
  let calls = 0;
  const fakeClient: any = {
    getBlockNumber: async () => 100n,
    getLogs: async () => {
      calls++;
      if (calls === 1) return [{
        eventName: "NewCommitment", blockNumber: 95n,
        args: { commitment: 5n, leafIndex: 0n, encryptedOutput: "0x9999" },
      }];
      throw new Error("earliest available block is 80"); // pruned: no full resync
    },
  };
  await assert.rejects(cache.update(fakeClient), /earliest available/);
  assert.equal(cache.events.commitments.length, 0, "poisoned cache dropped, not served");
});

test("H7: loadArchive drops hint whose nullifier is not spent on-chain", async () => {
  const leaves = [5n];
  const archive = archiveWith([cmLog("10:0", 10, "5", "0"), nfLog("11:1", 11, "777")]);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({ ok: true, text: async () => JSON.stringify(archive) })) as any;
  try {
    const mkClient = (spent: boolean): any => ({
      readContract: async ({ functionName }: any) =>
        functionName === "isKnownRoot" ? true : functionName === "nullifierSpent" ? spent : null,
    });
    assert.equal(fullTreeRoot(leaves, TREE_DEPTH) > 0n, true);
    assert.equal(await PoolEventCache.loadArchive(mkClient(false), "https://example.invalid/a"), null,
      "fake nullifier => whole hint dropped");
    const ok = await PoolEventCache.loadArchive(mkClient(true), "https://example.invalid/a");
    assert.equal(ok?.events.nullifiers.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("H7: cache JSON roundtrip keeps nullifier blocks; legacy refunded strings parse; bounds enforced", () => {
  const cache = PoolEventCache.fromArchive(archiveWith([cmLog("10:0", 10, "5", "0"), nfLog("11:1", 11, "777")]));
  const back = PoolEventCache.fromJSON(cache.toJSON());
  assert.equal(back.events.nullifierBlocks?.get(777n), 11n);
  const legacy = JSON.parse(cache.toJSON());
  legacy.refunded = ["3"];
  delete legacy.nullifierBlocks;
  assert.equal(PoolEventCache.fromJSON(JSON.stringify(legacy)).events.refunded[0].id, 3n);
  legacy.commitments = [["5", 999_999_999, "", null]];
  assert.throws(() => PoolEventCache.fromJSON(JSON.stringify(legacy)), /out of bounds/);
  cache.clear();
  assert.equal(cache.events.commitments.length, 0);
  assert.equal(cache.to, cache.fromBlock - 1n);
});

test("H7: clearScanMemo drops memoised plaintexts (lock/forget)", () => {
  const keys = deriveKeys(new Uint8Array(32).fill(9));
  const pool = "0x00000000000000000000000000000000000000e7";
  const pt = { kind: KIND_NOTE, tokenId: 1n, amount: 1000n, secret: 42n };
  const cm = noteCommitment(plaintextToNote(pt, keys.ownerPub));
  const ev: PoolEvents = {
    deposits: [], approved: [], refunded: [], nullifiers: [],
    commitments: [{ cm, leafIndex: 0, enc: encryptNote(pt, keys.viewPub, { chainId: 84532n, pool, cm }).output }],
  };
  assert.equal(scanEvents(ev, keys, 84532n, pool).notes.length, 1);
  assert.equal(scanEvents(ev, keys, 84532n, pool).scanned, 0, "memo hit before clear");
  clearScanMemo();
  const after = scanEvents(ev, keys, 84532n, pool);
  assert.ok(after.scanned > 0, "must trial-decrypt again after clear");
  assert.equal(after.notes.length, 1);
});

// --- Stellar ---
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const pad4 = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const scSymbol = (s: string) => Buffer.concat([u32(15), u32(Buffer.byteLength(s)), pad4(Buffer.from(s))]).toString("base64");
const scBytes32 = (x: bigint) => Buffer.concat([u32(13), u32(32), Buffer.from(x.toString(16).padStart(64, "0"), "hex")]).toString("base64");
const scU64 = (n: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return Buffer.concat([u32(5), b]).toString("base64"); };
const scMapNextIndex = (n: number) => Buffer.concat([
  u32(17), u32(1), u32(1), Buffer.from(scSymbol("next_index"), "base64"), Buffer.from(scU64(n), "base64"),
]).toString("base64");
const EMPTY_MAP = Buffer.concat([u32(17), u32(0)]).toString("base64");
const DEPLOY = STELLAR_TESTNET_DEPLOY_LEDGER;
let seq = 0;
const rawEv = (ledger: number, topic: string[], value = EMPTY_MAP): RawStellarEvent => ({
  id: String(ledger).padStart(10, "0") + "-" + String(seq++).padStart(10, "0"),
  type: "contract", ledger, contractId: STELLAR_TESTNET_POOL,
  txHash: "ab".repeat(32), transactionIndex: 0, operationIndex: 0, topic, value,
});
const stellarHistory = (leaves: bigint[]) => {
  seq = 0;
  return [
    ...leaves.map((cm, i) => rawEv(DEPLOY + 2, [scSymbol("new_commitment"), scBytes32(cm), scU64(i)])),
    rawEv(DEPLOY + 2, [scSymbol("root_added"), scBytes32(fullTreeRoot(leaves, TREE_DEPTH))], scMapNextIndex(leaves.length)),
  ];
};
const stellarArchiveOf = (events: RawStellarEvent[], toLedger = DEPLOY + 10) => ({
  v: 1, network: "stellar-testnet", pool: STELLAR_TESTNET_POOL,
  deployLedger: DEPLOY, fromLedger: DEPLOY, toLedger,
  updatedAt: new Date().toISOString(), events, integrity: undefined,
});
function fakeStellarRpc(events: RawStellarEvent[], { oldest = DEPLOY, latest = DEPLOY + 100 } = {}) {
  return (async (_url: string, init: any) => {
    const params = JSON.parse(init.body).params;
    let pool = events.filter((e) => e.ledger >= oldest);
    if (params.startLedger !== undefined) pool = pool.filter((e) => e.ledger >= params.startLedger);
    if (params.pagination.cursor) {
      const i = pool.findIndex((e) => e.id === params.pagination.cursor);
      pool = i >= 0 ? pool.slice(i + 1) : [];
    }
    const page = pool.slice(0, params.pagination.limit);
    return {
      ok: true, status: 200,
      json: async () => ({
        jsonrpc: "2.0", id: 1,
        result: { events: page, cursor: page.at(-1)?.id ?? params.pagination.cursor ?? "0", latestLedger: latest, oldestLedger: oldest },
      }),
    } as Response;
  }) as typeof fetch;
}

test("H7 Stellar: huge leafIndex in archive refused before allocation", () => {
  const ev = rawEv(DEPLOY + 1, [scSymbol("new_commitment"), scBytes32(5n), scU64(999_999_999n)]);
  assert.throws(() => parseStellarArchive(stellarArchiveOf([ev]) as any), /out of bounds/);
});

test("H7 Stellar: archive event absent from RPC overlap drops archive and resyncs from RPC", async () => {
  const real = stellarHistory([111n, 222n]);
  // Poisoned archive: extra fake nullifier event inside the overlap window,
  // leaves/root still self-consistent.
  const fake = rawEv(DEPLOY + 9, [scSymbol("new_nullifier"), scBytes32(777n)]);
  const archive = parseStellarArchive(stellarArchiveOf([...real, fake]) as any);
  const synced = await syncStellarPoolEvents({
    archive, fetchFn: fakeStellarRpc(real), overlap: 20,
  });
  assert.equal(synced.archiveToLedger, null, "conflicted archive dropped");
  assert.equal(synced.events.length, real.length, "RPC-only history served");
  assert.ok(!synced.events.some((e) => e.id === fake.id));
});

test("H7 Stellar: archive conflict + retention past deploy fails closed", async () => {
  const real = stellarHistory([111n, 222n]);
  const fake = rawEv(DEPLOY + 40, [scSymbol("new_nullifier"), scBytes32(777n)]);
  const archive = parseStellarArchive(stellarArchiveOf([...real, fake], DEPLOY + 50) as any);
  await assert.rejects(
    syncStellarPoolEvents({
      archive, overlap: 20,
      // Tail window retained, deploy ledger aged out: no trustworthy resync.
      fetchFn: fakeStellarRpc(real, { oldest: DEPLOY + 30, latest: DEPLOY + 100 }),
    }),
    /archive conflict.*refusing to sync/);
});

test("H7 Stellar: wallet refuses archive sync without a view source (root unverifiable)", async () => {
  const w = new BatinStellarWallet(new Uint8Array(32).fill(3), {
    archiveUrl: "https://example.invalid/stellar-events",
  });
  await assert.rejects(w.sync(), /view source.*refusing to trust an unverified archive/);
});
