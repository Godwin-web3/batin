// Regression tests for Dave's private report, findings 1, 7, 8, 12 (SDK track).
// #1 scan memo cross-wallet leak, #7 archive trust, #8 address-object
// validation, #12 duplicate commitment.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, validateAddress } from "../src/keys.ts";
import { scanEvents, type PoolEvents } from "../src/scan.ts";
import { encryptNote, encryptNoteStellar, plaintextToNote, KIND_NOTE, KIND_LINK } from "../src/noteenc.ts";
import { noteCommitment } from "../src/poseidon.ts";
import { FIELD } from "../src/constants.ts";
import { PoolEventCache } from "../src/cache.ts";
import { DEPLOYMENT } from "../src/chain.ts";
import { escrowShieldAddress } from "../src/escrow.ts";
import { scanStellarEvents } from "../src/stellar/scan.ts";
import type { StellarPoolEvents } from "../src/stellar/events.ts";
import {
  parseStellarArchive, STELLAR_TESTNET_POOL, STELLAR_TESTNET_DEPLOY_LEDGER,
  type RawStellarEvent,
} from "../src/stellar-archive/index.ts";
import { fullTreeRoot } from "../src/merkle.ts";
import { TREE_DEPTH } from "../src/constants.ts";

const CHAIN = 84532n;
const victim = deriveKeys(new Uint8Array(32).fill(7));
// Attacker: own view/spend keys, but the victim's PUBLIC ownerPub (it is in
// every batin1 address). This is Dave's exact PoC setup.
const attacker = { ...deriveKeys(new Uint8Array(32).fill(8)), ownerPub: victim.ownerPub };
const linkSecret = new Uint8Array(32).fill(0xab);

function victimEvents(pool: string): PoolEvents {
  const notePt = { kind: KIND_NOTE, tokenId: 1n, amount: 777000n, secret: 12345n };
  const noteCm = noteCommitment(plaintextToNote(notePt, victim.ownerPub));
  const linkPt = { kind: KIND_LINK, tokenId: 1n, amount: 5000n, secret: BigInt("0x" + "ab".repeat(32)) };
  const linkCm = noteCommitment(plaintextToNote(linkPt, victim.ownerPub));
  return {
    deposits: [], approved: [], refunded: [], nullifiers: [],
    commitments: [
      { cm: noteCm, leafIndex: 0, enc: encryptNote(notePt, victim.viewPub, { chainId: CHAIN, pool, cm: noteCm }).output },
      { cm: linkCm, leafIndex: 1, enc: encryptNote(linkPt, victim.viewPub, { chainId: CHAIN, pool, cm: linkCm }).output },
    ],
  };
}

test("Dave #1: victim scans first — attacker with victim ownerPub + wrong viewKey gets nothing", () => {
  const pool = "0x00000000000000000000000000000000000000d1";
  const ev = victimEvents(pool);
  const v = scanEvents(ev, victim, CHAIN, pool);
  assert.equal(v.notes.length, 2);
  assert.equal(v.balances["1"], 777000n);
  assert.deepEqual(v.notes.find((n) => n.kind === "link")?.linkSecret, linkSecret);

  const a = scanEvents(ev, attacker, CHAIN, pool);
  assert.equal(a.notes.length, 0, "attacker must not read victim plaintexts from the memo");
  assert.equal(a.balances["1"] ?? 0n, 0n);
  assert.ok(a.scanned > 0, "attacker must actually trial-decrypt (no memo hit)");

  // Same-key repeat scan still memo-hits (the optimisation survives).
  assert.equal(scanEvents(ev, victim, CHAIN, pool).scanned, 0);
});

test("Dave #1 reverse: attacker scans first — cached negative must not hide victim notes", () => {
  const pool = "0x00000000000000000000000000000000000000d2";
  const ev = victimEvents(pool);
  const a = scanEvents(ev, attacker, CHAIN, pool);
  assert.equal(a.notes.length, 0);
  const v = scanEvents(ev, victim, CHAIN, pool);
  assert.equal(v.notes.length, 2, "victim must see notes despite attacker's cached negatives");
  assert.equal(v.balances["1"], 777000n);
  assert.ok(v.scanned > 0);
  assert.deepEqual(v.notes.find((n) => n.kind === "link")?.linkSecret, linkSecret);
});

test("Dave #8: object-form addresses reject ownerPub>=FIELD, off-curve and small-subgroup viewPub", () => {
  const good = { ownerPub: victim.ownerPub, viewPub: victim.viewPub };
  assert.equal(validateAddress(good), good);
  assert.ok(encodeAddress(good).startsWith("batin1"));

  assert.throws(() => encodeAddress({ ownerPub: FIELD, viewPub: victim.viewPub }), /ownerPub/);
  assert.throws(() => encodeAddress({ ownerPub: FIELD + 5n, viewPub: victim.viewPub }), /ownerPub/);
  assert.throws(() => encodeAddress({ ownerPub: 0n, viewPub: victim.viewPub }), /ownerPub/);
  assert.throws(() => encodeAddress({ ownerPub: -1n, viewPub: victim.viewPub }), /ownerPub/);
  // identity, order-2 point (0,-1), off-curve, non-canonical coordinate
  for (const viewPub of [[0n, 1n], [0n, FIELD - 1n], [1n, 1n], [victim.viewPub[0], victim.viewPub[1] + FIELD]] as [bigint, bigint][]) {
    assert.throws(() => encodeAddress({ ownerPub: victim.ownerPub, viewPub }), /viewPub/);
    assert.throws(
      () => encryptNote({ kind: KIND_NOTE, tokenId: 1n, amount: 1n, secret: 1n }, viewPub,
        { chainId: CHAIN, pool: "0x00000000000000000000000000000000000000d3", cm: 1n }),
      /viewPub/);
  }
  const cfg = {
    factory: "0x" + "11".repeat(20), pool: "0x" + "22".repeat(20),
    usdc: "0x" + "33".repeat(20), poseidon5: "0x" + "44".repeat(20),
  };
  assert.throws(() => escrowShieldAddress(cfg, victim.ownerPub, [0n, FIELD - 1n]), /viewPub/);
  assert.ok(escrowShieldAddress(cfg, victim.ownerPub, victim.viewPub).startsWith("0x"));
});

const archiveWith = (logs: any[]) => ({ v: 1, pool: DEPLOYMENT.pool.toLowerCase(), to: 500, logs });
const cmLog = (k: string, cm: string, leafIndex: string, enc: string) =>
  ({ k, b: 10, i: 0, e: "NewCommitment", a: { commitment: cm, leafIndex, encryptedOutput: enc }, tx: "0x" + "a".repeat(64) });

test("Dave #7: EVM archive conflicting entries are refused, identical duplicates dedupe", () => {
  // identical duplicate: fine
  const ok = PoolEventCache.fromArchive(archiveWith([cmLog("10:0", "5", "0", "0x0102"), cmLog("10:0", "5", "0", "0x0102")]));
  assert.equal(ok.events.commitments.length, 1);
  // same log key, different ciphertext: refuse (was first-write-wins)
  assert.throws(() => PoolEventCache.fromArchive(archiveWith(
    [cmLog("10:0", "5", "0", "0x0102"), cmLog("10:0", "5", "0", "0x9999")])), /conflicting archive log/);
  // different log keys, same leaf, different ciphertext/commitment: refuse
  assert.throws(() => PoolEventCache.fromArchive(archiveWith(
    [cmLog("10:0", "5", "0", "0x0102"), cmLog("11:0", "5", "0", "0x9999")])), /conflicting leaf/);
  assert.throws(() => PoolEventCache.fromArchive(archiveWith(
    [cmLog("10:0", "5", "0", "0x0102"), cmLog("11:0", "6", "0", "0x0102")])), /conflicting leaf/);
  // conflicting deposit metadata for one id: refuse
  const dep = (k: string, amount: string) => ({
    k, b: 10, i: 0, e: "DepositPending", tx: "0x" + "b".repeat(64),
    a: { id: "0", depositor: "0x" + "1".repeat(40), assetId: "2", amount, commitment0: "5", commitment1: "6", encryptedOutput0: "0x01", encryptedOutput1: "0x02" },
  });
  assert.throws(() => PoolEventCache.fromArchive(archiveWith([dep("10:0", "100"), dep("11:0", "999")])), /conflicting deposit/);
});

test("Dave #7/H7: RPC overlap disagreement drops the poisoned cache and resyncs from RPC", async () => {
  const cache = PoolEventCache.fromArchive(archiveWith([cmLog("10:0", "5", "0", "0x0102")]));
  cache.to = 90n;
  cache.fromBlock = 0n;
  const fakeClient: any = {
    getBlockNumber: async () => 100n,
    getLogs: async () => [{
      eventName: "NewCommitment", blockNumber: 95n,
      args: { commitment: 5n, leafIndex: 0n, encryptedOutput: "0x9999" },
    }],
  };
  // Was: merge threw and sync failed forever with the poison persisted.
  // Now: conflict drops the whole cache, RPC copy wins, sync succeeds.
  const ev = await cache.update(fakeClient);
  assert.equal(ev.commitments.length, 1);
  assert.deepEqual([...ev.commitments[0].enc], [0x99, 0x99]);
});

test("Dave #7/#12: EVM scan refuses conflicting leaf; duplicate commitment garbage enc does not hide note", () => {
  const pool = "0x00000000000000000000000000000000000000d4";
  const ev = victimEvents(pool);
  assert.throws(() => scanEvents(
    { ...ev, commitments: [...ev.commitments, { cm: 999n, leafIndex: 0, enc: new Uint8Array(0) }] },
    victim, CHAIN, pool), /conflicting leaf 0/);
  // garbage candidate first, legit second, same commitment/leaf
  const garbage = new Uint8Array(113); garbage[0] = 1;
  const dup: PoolEvents = {
    deposits: [], approved: [], refunded: [], nullifiers: [],
    commitments: [
      { cm: ev.commitments[0].cm, leafIndex: 0, enc: garbage },
      { cm: ev.commitments[0].cm, leafIndex: 0, enc: ev.commitments[0].enc },
    ],
  };
  assert.equal(scanEvents(dup, victim, CHAIN, pool).balances["1"], 777000n);
});

test("Dave #7/#12: Stellar scan tries every ciphertext candidate for a duplicate commitment", () => {
  const binding = { chainSignal: 11n, poolSignal: 22n };
  const pt = { kind: KIND_NOTE, tokenId: 2n, amount: 4242n, secret: 777n };
  const cm = noteCommitment(plaintextToNote(pt, victim.ownerPub));
  const legit = encryptNoteStellar(pt, victim.viewPub, { ...binding, cm }).output;
  const garbage = new Uint8Array(113); garbage[0] = 1;
  const mk = (encs: Uint8Array[]): StellarPoolEvents => ({
    deposits: [], approved: [], refunded: [], nullifiers: [], roots: [], unshields: [],
    fromLedger: 0, latestLedger: null, oldestLedger: null,
    commitments: encs.map((enc) => ({ cm, leafIndex: 0, enc, ledger: 1, txHash: "ab" })),
  });
  // garbage last (was last-write-wins: hid the note) and garbage first
  assert.equal(scanStellarEvents(mk([legit, garbage]), victim, binding).balances["2"], 4242n);
  assert.equal(scanStellarEvents(mk([garbage, legit]), victim, binding).balances["2"], 4242n);
});

// --- Stellar archive rootMatches=null (Dave #7) ---
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const pad4 = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const scSymbol = (s: string) => Buffer.concat([u32(15), u32(Buffer.byteLength(s)), pad4(Buffer.from(s))]).toString("base64");
const scBytes32 = (x: bigint) => Buffer.concat([u32(13), u32(32), Buffer.from(x.toString(16).padStart(64, "0"), "hex")]).toString("base64");
const scU64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return Buffer.concat([u32(5), b]).toString("base64"); };
const scMapNextIndex = (n: number) => Buffer.concat([
  u32(17), u32(1), u32(1), Buffer.from(scSymbol("next_index"), "base64"), Buffer.from(scU64(n), "base64"),
]).toString("base64");
const EMPTY_MAP = Buffer.concat([u32(17), u32(0)]).toString("base64");
let seq = 0;
const rawEv = (topic: string[], value = EMPTY_MAP): RawStellarEvent => ({
  id: String(seq++).padStart(10, "0"), type: "contract",
  ledger: STELLAR_TESTNET_DEPLOY_LEDGER + 1, contractId: STELLAR_TESTNET_POOL,
  txHash: "ab".repeat(32), transactionIndex: 0, operationIndex: 0, topic, value,
});
const stellarArchive = (events: RawStellarEvent[]) => ({
  v: 1, network: "stellar-testnet", pool: STELLAR_TESTNET_POOL,
  deployLedger: STELLAR_TESTNET_DEPLOY_LEDGER, fromLedger: STELLAR_TESTNET_DEPLOY_LEDGER,
  toLedger: STELLAR_TESTNET_DEPLOY_LEDGER + 10, updatedAt: new Date().toISOString(),
  events, integrity: undefined,
});

test("Dave #7: Stellar archive with leaves but rootMatches=null is refused", () => {
  const leaves = [111n, 222n];
  const cms = leaves.map((cm, i) => rawEv([scSymbol("new_commitment"), scBytes32(cm), scU64(i)]));
  // no root_added at all
  assert.throws(() => parseStellarArchive(stellarArchive(cms) as any), /not authenticated/);
  // root_added covering only the first leaf, second leaf appended past it
  const partialRoot = rawEv(
    [scSymbol("root_added"), scBytes32(fullTreeRoot(leaves.slice(0, 1), TREE_DEPTH))], scMapNextIndex(1));
  assert.throws(() => parseStellarArchive(stellarArchive([...cms, partialRoot]) as any), /not authenticated/);
  // root covering exactly the leaves: accepted
  const root = rawEv(
    [scSymbol("root_added"), scBytes32(fullTreeRoot(leaves, TREE_DEPTH))], scMapNextIndex(2));
  const parsed = parseStellarArchive(stellarArchive([...cms, root]) as any);
  assert.equal(parsed.integrity.rootMatches, true);
  // empty pool (no leaves): rootMatches=null still fine
  assert.equal(parseStellarArchive(stellarArchive([]) as any).integrity.leafCount, 0);
});
