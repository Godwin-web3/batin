import { test } from "node:test";
import assert from "node:assert/strict";
import {
  emptyBudgetDoc, reserveBudget, releaseBudget,
} from "./durable-budget-core.ts";
import {
  emptyShieldState, mergeShieldState,
} from "./serverless-shield-core.ts";

test("durable budget: all-or-none, wei ceiling, release, window roll", () => {
  const now = 1_700_000_000_000;
  const req = [
    { key: "global", maxCount: 2, windowMs: 86_400_000, holdWei: "10", maxWei: "25" },
    { key: "addr:x", maxCount: 1, windowMs: 86_400_000 },
  ];
  let doc = reserveBudget(emptyBudgetDoc(), req, now)!;
  assert.ok(doc);
  // Per-address cap blocks the second, global not consumed (all-or-none).
  assert.equal(reserveBudget(doc, req, now), null);
  assert.equal(doc.windows.global.count, 1);
  doc = releaseBudget(doc, req, now);
  assert.equal(doc.windows.global.count, 0);
  doc = reserveBudget(doc, [req[0]], now)!;
  doc = reserveBudget(doc, [req[0]], now)!;
  assert.equal(reserveBudget(doc, [req[0]], now), null, "count/wei ceiling");
  // Next window resets.
  assert.ok(reserveBudget(doc, [req[0]], now + 86_400_000));
});

test("shield merge: entry deletion applies, concurrent change wins", () => {
  const base = { ...emptyShieldState(), entries: [{ receiver: "r1", vaults: {} }, { receiver: "r2", vaults: {} }] };
  const local = { ...emptyShieldState(), entries: [{ receiver: "r2", vaults: {} }] };
  const merged = mergeShieldState(base, base, local);
  assert.deepEqual(merged.entries.map((e: any) => e.receiver), ["r2"]);
  const current = { ...emptyShieldState(), entries: [{ receiver: "r1", vaults: { sei: "0x1" } }, { receiver: "r2", vaults: {} }] };
  const merged2 = mergeShieldState(current, base, local);
  assert.deepEqual(merged2.entries.map((e: any) => e.receiver).sort(), ["r1", "r2"]);
});

test("shield merge: receipts per-receiver cap cannot evict victim", () => {
  const victim = { receiver: "victim", chain: "base", tx: "0xv", at: "2026-01-01T00:00:00Z" };
  const flood = Array.from({ length: 600 }, (_, i) => ({
    receiver: "attacker", chain: "base", tx: `0xa${i}`,
    at: `2026-01-02T00:${String(i % 60).padStart(2, "0")}:00Z`,
  }));
  const base = { ...emptyShieldState(), receipts: [victim] };
  const local = { ...emptyShieldState(), receipts: [victim, ...flood] };
  const merged = mergeShieldState(base, base, local);
  assert.ok(merged.receipts.some((r: any) => r.tx === "0xv"));
  assert.equal(merged.receipts.filter((r: any) => r.receiver === "attacker").length, 100);
});

test("shield merge: meta budgets union, intent clear applies", () => {
  const intent = { receiver: "r1", chain: "base", addr: "0x1", at: 100 };
  const base = {
    ...emptyShieldState(),
    meta: { cursor: 1, registrations: [10], perReceiver: {}, backoff: {}, intents: { k: intent } },
  };
  const local = {
    ...emptyShieldState(),
    meta: { cursor: 3, registrations: [20], perReceiver: { r1: [20] }, backoff: {}, intents: {} },
  };
  const merged = mergeShieldState(base, base, local);
  assert.equal(merged.meta!.cursor, 3);
  assert.deepEqual(merged.meta!.registrations, [10, 20]);
  assert.deepEqual(merged.meta!.intents, {});
});
