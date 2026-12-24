// Audit H7 regression tests for web pool-event log handling: archives and
// the local cache are hints, RPC is authoritative on overlap, conflicts
// drop the hint, everything is size-bounded. Testnet only, unaudited.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRpcWindow, leavesOfLogs, mergeHintLogs, validateLogs, type RawLog } from "./event-logs.ts";

const TX = "0x" + "a".repeat(64);
const cm = (b: number, i: number, leafIndex: string, enc = "0x0102", commitment = "5"): RawLog =>
  ({ k: `${b}:${i}`, b, i, e: "NewCommitment", a: { commitment, leafIndex, encryptedOutput: enc }, tx: TX });
const nf = (b: number, i: number, nullifier = "777"): RawLog =>
  ({ k: `${b}:${i}`, b, i, e: "NewNullifier", a: { nullifier }, tx: TX });

test("H7 bounds: huge leafIndex, oversized ciphertext, key mismatch, unknown event refused", () => {
  assert.equal(validateLogs([cm(10, 0, "999999999")]), null);
  assert.equal(validateLogs([cm(10, 0, "0", "0x" + "ab".repeat(600))]), null);
  assert.equal(validateLogs([{ ...cm(10, 0, "0"), k: "11:0" }]), null);
  assert.equal(validateLogs([{ ...cm(10, 0, "0"), e: "SomethingElse" }]), null);
  assert.equal(validateLogs(Array(100_001).fill(cm(10, 0, "0")), { untrustedPage: true }), null, "one untrusted page capped (B-04)");
  assert.equal(leavesOfLogs([cm(10, 0, "999999999")]), null, "no allocation from unvalidated hint");
});

test("H7: identical duplicates dedupe; same key/leaf with different content is a conflict", () => {
  assert.equal(validateLogs([cm(10, 0, "0"), cm(10, 0, "0")])?.length, 1);
  assert.equal(validateLogs([cm(10, 0, "0", "0x0102"), cm(10, 0, "0", "0x9999")]), null,
    "same position, poisoned ciphertext: not first-write-wins");
  assert.equal(validateLogs([cm(10, 0, "0", "0x0102"), cm(11, 0, "0", "0x9999")]), null,
    "same leaf, different ciphertext at another position");
  assert.equal(mergeHintLogs([cm(10, 0, "0", "0x0102")], [cm(10, 0, "0", "0x9999")]), null,
    "conflicting hint dropped whole");
  assert.equal(mergeHintLogs([cm(10, 0, "0")], [nf(11, 1)])?.length, 2);
});

test("H7: RPC window drops fake cached nullifier and reports conflict", () => {
  const cached = [cm(10, 0, "0"), nf(95, 1)]; // fake nullifier inside window
  const applied = applyRpcWindow(cached, [], 71, 100);
  assert.equal(applied.conflict, true);
  assert.deepEqual(applied.logs.map((l) => l.e), ["NewCommitment"], "fake nullifier dropped, old leaf kept");
});

test("H7: RPC copy replaces poisoned cached ciphertext in window, conflict flagged", () => {
  const cached = [cm(95, 0, "0", "0x9999")];
  const rpc = [cm(95, 0, "0", "0x0102")];
  const applied = applyRpcWindow(cached, rpc, 71, 100);
  assert.equal(applied.conflict, true);
  assert.equal(applied.logs[0].a.encryptedOutput, "0x0102", "RPC authoritative, never skip-over");
});

test("H7: agreeing overlap is not a conflict; pre-window logs kept", () => {
  const cached = [cm(10, 0, "0"), nf(95, 1)];
  const applied = applyRpcWindow(cached, [nf(95, 1)], 71, 100);
  assert.equal(applied.conflict, false);
  assert.equal(applied.logs.length, 2);
});

test("H7: semantic conflict between pre-window cache and RPC window flagged", () => {
  const cached = [cm(10, 0, "0", "0x9999")]; // poisoned leaf, older than window
  const rpc = [cm(95, 0, "0", "0x0102")]; // RPC reports same leaf differently
  const applied = applyRpcWindow(cached, rpc, 71, 100);
  assert.equal(applied.conflict, true, "caller drops cache and resyncs");
});

test("B-04: validated total above 100k logs/leaves; sparse leaf refused", () => {
  const logs = Array.from({ length: 100_001 }, (_, i) => cm(10 + i, 0, String(i), "0x0102", String(i + 1)));
  assert.equal(validateLogs(logs)?.length, 100_001);
  assert.equal(leavesOfLogs(logs)?.length, 100_001);
  assert.equal(leavesOfLogs([cm(10, 0, "50000000")]), null);
});

test("real viem bytes32 hex args validate and normalise to decimal", () => {
  const hex = "0x" + "ab".repeat(32);
  const logs = [
    { k: "10:0", b: 10, i: 0, e: "NewCommitment", a: { commitment: hex, leafIndex: "0", encryptedOutput: "0x0102" }, tx: TX },
    { k: "11:0", b: 11, i: 0, e: "NewNullifier", a: { nullifier: hex }, tx: TX },
    { k: "12:0", b: 12, i: 0, e: "Shielded", a: { depositor: "0x" + "1".repeat(40), assetId: "2", amount: "5", firstLeafIndex: "1", outputCount: "1", commitment0: hex, commitment1: "0x" + "cd".repeat(32), encryptedOutput0: "0x0102", encryptedOutput1: "0x0102" }, tx: TX },
  ] as RawLog[];
  const v = validateLogs(logs);
  assert.equal(v?.length, 3);
  assert.equal(v?.[0].a.commitment, BigInt(hex).toString());
  assert.equal(leavesOfLogs(v!)?.[0], BigInt(hex));
  // hex and decimal copies of the same log are the same history, not a conflict
  const dec = [{ ...logs[0], a: { ...logs[0].a, commitment: BigInt(hex).toString() } }] as RawLog[];
  assert.equal(mergeHintLogs(dec, [logs[0]])?.length, 1);
  assert.equal(validateLogs([{ ...logs[1], a: { nullifier: "0xzz" } }]), null);
});
