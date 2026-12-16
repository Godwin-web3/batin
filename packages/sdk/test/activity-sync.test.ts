import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sealActivitySync, openActivitySync, validateActivitySyncBlob, isActivitySyncId,
  activitySyncLookupId, activitySyncWriteToken, mergeActivityEntries,
  ACTIVITY_SYNC_MAX_ENTRIES,
} from "../src/activity-sync.ts";
import { generateSeed } from "../src/keys.ts";

const seed = generateSeed();
const entries = [
  { at: "2026-12-15T22:00:00.000Z", kind: "link", asset: 2, amount: "5000000", hash: "0xabc", chain: "sei", note: "QR cash 5 USDC" },
  { at: "2026-12-15T21:00:00.000Z", kind: "deposit", asset: 2, amount: "20000000", hash: "0xdef", chain: "base" },
];

test("activity sync round-trips through ciphertext only", async () => {
  const { lookupId, writeToken, blob } = await sealActivitySync(entries, seed);
  assert.ok(isActivitySyncId(lookupId));
  assert.equal(lookupId, activitySyncLookupId(seed));
  assert.equal(writeToken, activitySyncWriteToken(seed));
  assert.notEqual(lookupId, writeToken);
  assert.equal(validateActivitySyncBlob(blob), null);
  const wire = JSON.stringify(blob);
  assert.ok(!wire.includes("QR cash") && !wire.includes("0xabc"));
  assert.ok(!wire.includes(Buffer.from(seed).toString("base64url")));
  assert.deepEqual(await openActivitySync(blob, seed), entries);
});

test("wrong seed cannot open or address the blob", async () => {
  const { blob } = await sealActivitySync(entries, seed);
  const other = generateSeed();
  await assert.rejects(openActivitySync(blob, other));
  assert.notEqual(activitySyncLookupId(other), activitySyncLookupId(seed));
});

test("tampered blob is refused", async () => {
  const { blob } = await sealActivitySync(entries, seed);
  assert.ok(validateActivitySyncBlob({ ...blob, extra: 1 }));
  assert.ok(validateActivitySyncBlob({ ...blob, ct: "AAAA" }));
  await assert.rejects(openActivitySync({ ...blob, ct: blob.ct.slice(0, -4) + "AAAA" }, seed));
});

test("merge is a deduped union, newest first, richer copy wins", () => {
  const phone = [
    { at: "2026-12-15T22:00:00.000Z", kind: "link", hash: "0xABC", chain: "stellar" },
    { at: "2026-12-15T20:00:00.000Z", kind: "deposit", hash: "0x111", chain: "sei" },
  ];
  const laptop = [
    { at: "2026-12-15T22:00:00.000Z", kind: "link", hash: "0xabc", chain: "stellar", link: "https://batin.online/c#secret" },
    { at: "2026-12-15T23:00:00.000Z", kind: "reclaim", hash: "0x222", chain: "sei" },
  ];
  const merged = mergeActivityEntries(phone, laptop);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].kind, "reclaim");
  assert.equal(merged[1].link, "https://batin.online/c#secret");
  // deterministic both ways
  assert.deepEqual(mergeActivityEntries(laptop, phone), merged);
  // same hash, different kind/chain are different rows
  assert.equal(mergeActivityEntries(
    [{ at: "2026-12-15T22:00:00.000Z", kind: "deposit", hash: "0xabc", chain: "sei" }],
    [{ at: "2026-12-15T22:00:00.000Z", kind: "approval", hash: "0xabc", chain: "sei" }],
  ).length, 2);
});

test("merge caps at the entry ceiling", () => {
  const many = Array.from({ length: 300 }, (_, i) => ({
    at: new Date(Date.UTC(2026, 11, 15, 0, 0, i)).toISOString(), kind: "payment", hash: `0x${i}`,
  }));
  assert.equal(mergeActivityEntries(many, []).length, ACTIVITY_SYNC_MAX_ENTRIES);
});
