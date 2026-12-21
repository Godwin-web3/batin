import { test } from "node:test";
import assert from "node:assert/strict";
import { stopOutcome, sameUnresolved, settleOnLoad, type Inflight } from "./inflight-rules.ts";

const steps = (...s: [string, string][]) => s.map(([id, state]) => ({ id, state }));

test("a stop during local steps means nothing left the wallet", () => {
  assert.equal(stopOutcome(steps(["sync", "done"], ["prove", "error"], ["submit", "todo"], ["final", "todo"])), "nothing");
  assert.equal(stopOutcome(steps(["sync", "error"], ["prove", "todo"], ["submit", "todo"])), "nothing");
});

test("a stop while sending means it may have gone", () => {
  assert.equal(stopOutcome(steps(["sync", "done"], ["prove", "done"], ["submit", "error"], ["final", "todo"])), "maybe");
  assert.equal(stopOutcome(steps(["sync", "done"], ["prove", "done"], ["submit", "active"])), "maybe");
});

test("a stop after sending finished means it went out but isn't confirmed", () => {
  assert.equal(stopOutcome(steps(["sync", "done"], ["prove", "done"], ["submit", "done"], ["final", "error"])), "sent");
});

test("a step the list doesn't know counts as one that can move money", () => {
  assert.equal(stopOutcome(steps(["check", "done"], ["cctp", "error"])), "maybe");
  assert.equal(stopOutcome(steps(["approve", "done"], ["submit", "error"])), "sent");
});

const row = (p: Partial<Inflight>): Inflight => ({ id: "a", at: "2026-12-21T09:00:00Z", kind: "payment", chain: "sei", asset: 2, amount: "5000000", to: "@ada", phase: "unknown", ...p });

test("the same payment is found while it is unresolved", () => {
  const rows = [row({})];
  assert.equal(sameUnresolved(rows, { kind: "payment", chain: "sei", asset: 2, amount: "5000000", to: "@Ada " })?.id, "a");
  assert.equal(sameUnresolved(rows, { kind: "payment", chain: "sei", asset: 2, amount: "5000001", to: "@ada" }), null);
  assert.equal(sameUnresolved(rows, { kind: "payment", chain: "base", asset: 2, amount: "5000000", to: "@ada" }), null);
  assert.equal(sameUnresolved(rows, { kind: "payment", chain: "sei", asset: 2, amount: "5000000", to: "@bo" }), null);
  assert.equal(sameUnresolved(rows, { kind: "link", chain: "sei", asset: 2, amount: "5000000" }), null);
});

test("rows left sending by a closed page read as unknown, and junk is dropped", () => {
  const out = settleOnLoad([row({ phase: "sending" }), row({ id: "b" }), { nope: 1 } as unknown as Inflight]);
  assert.deepEqual(out.map((r) => [r.id, r.phase]), [["a", "unknown"], ["b", "unknown"]]);
});
