import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeShieldState, mergeShieldState, parseHexKey, parseSeedHex,
  secretEqual, tickDue, emptyShieldState,
} from "./serverless-shield-core.ts";

const entry = (receiver: string, extra: any = {}) =>
  ({ receiver, vaults: { sei: "0x1111111111111111111111111111111111111111" }, escrowSlot: 0, nextEscrowSlot: 1, slots: [], ...extra });
const receipt = (tx: string, at = "2026-12-22T10:00:00.000Z") =>
  ({ receiver: "batin1a", chain: "base", assetId: 2, amount: "5000000", tx, depositId: "1", at });

test("normalize: bare solver entries array migrates, junk is empty", () => {
  assert.equal(normalizeShieldState([entry("batin1a")]).entries.length, 1);
  assert.deepEqual(normalizeShieldState(null), emptyShieldState());
  assert.deepEqual(normalizeShieldState({ entries: "no" }).entries, []);
});

test("merge: concurrent registration is never clobbered by a tick persist", () => {
  const base = { version: 1, entries: [entry("batin1a")], pending: [], receipts: [] };
  // Tick writer: swept batin1a, recorded a receipt, registry unchanged.
  const local = { ...base, receipts: [receipt("0xaaa")] };
  // Concurrent writer registered batin1b while the tick ran.
  const current = { ...base, entries: [entry("batin1a"), entry("batin1b")] };
  const merged = mergeShieldState(current, base, local);
  assert.deepEqual(merged.entries.map((e: any) => e.receiver).sort(), ["batin1a", "batin1b"]);
  assert.equal(merged.receipts.length, 1);
});

test("merge: same receiver, slot expire vs fresh slot both survive", () => {
  const slotA = { id: "a1", status: "active", vaults: {} };
  const base = { version: 1, entries: [entry("batin1a", { slots: [slotA] })], pending: [], receipts: [] };
  const local = { version: 1, entries: [entry("batin1a", { slots: [{ ...slotA, status: "expired" }] })], pending: [], receipts: [] };
  const current = {
    version: 1, pending: [], receipts: [],
    entries: [entry("batin1a", { nextEscrowSlot: 2, slots: [slotA, { id: "b2", status: "active", vaults: {} }] })],
  };
  const merged = mergeShieldState(current, base, local);
  const slots = Object.fromEntries(merged.entries[0].slots.map((s: any) => [s.id, s.status]));
  assert.deepEqual(slots, { a1: "expired", b2: "active" });
  assert.equal(merged.entries[0].nextEscrowSlot, 2);
});

test("merge: pending deletion applies, concurrent stage change wins, receipts union", () => {
  const p = { chain: "base", id: "7", commitments: ["0x1"], stage: "approve" };
  const base = { version: 1, entries: [], pending: [p], receipts: [receipt("0xaaa")] };
  const local = { version: 1, entries: [], pending: [], receipts: [receipt("0xaaa"), receipt("0xbbb", "2026-12-22T11:00:00.000Z")] };
  // Current unchanged: deletion + new receipt apply.
  let merged = mergeShieldState(base, base, local);
  assert.equal(merged.pending.length, 0);
  assert.deepEqual(merged.receipts.map((r: any) => r.tx), ["0xaaa", "0xbbb"]);
  // Current advanced the stage: keep it (retry next tick is idempotent).
  const current = { ...base, pending: [{ ...p, stage: "claim" }] };
  merged = mergeShieldState(current, base, local);
  assert.equal(merged.pending[0].stage, "claim");
  // Duplicate receipt tx never doubles.
  merged = mergeShieldState(local, base, local);
  assert.equal(merged.receipts.length, 2);
});

test("env parsers + secret compare fail closed", () => {
  assert.equal(parseHexKey("11".repeat(32)), "0x" + "11".repeat(32));
  assert.equal(parseHexKey("0x" + "ab".repeat(32)), "0x" + "ab".repeat(32));
  assert.equal(parseHexKey("nope"), null);
  assert.equal(parseHexKey(undefined), null);
  assert.equal(parseSeedHex("22".repeat(32))?.length, 32);
  assert.equal(parseSeedHex("22".repeat(31)), null);
  assert.equal(secretEqual("s3cret", "s3cret"), true);
  assert.equal(secretEqual("s3cret", "other!"), false);
  assert.equal(secretEqual("", ""), false);
  assert.equal(secretEqual(null, "s3cret"), false);
  assert.equal(secretEqual("Bearer ", "Bearer "), true); // caller must require a set secret
});

test("tick throttle decision", () => {
  assert.equal(tickDue(0, 100_000, 45_000), true);
  assert.equal(tickDue(90_000, 100_000, 45_000), false);
  assert.equal(tickDue(50_000, 100_000, 45_000), true);
});
