import { test } from "node:test";
import assert from "node:assert/strict";
import { exitRoute, exitAmount, isExactExit, checkExitAmount, exitRemainder, DRILL_USDC } from "./exit.ts";

const fmt = (v: bigint) => (Number(v) / 1e6).toString();
const base = { balance: 10_000_000n, maxSpendable: 8_000_000n, notes: 3, symbol: "USDC", chainName: "Sei", fmt };

test("routing: emergencyExit only on 12-input pools with an exact exit", () => {
  assert.equal(exitRoute(true, true), "emergencyExit");
  assert.equal(exitRoute(true, false), "transact"); // change note still inserts
  assert.equal(exitRoute(false, true), "transact"); // legacy pools have no emergencyExit()
  assert.equal(exitRoute(false, false), "transact");
});

test("sweep amount is the two largest notes; exact detection", () => {
  assert.equal(exitAmount(null, 8_000_000n), 8_000_000n);
  assert.equal(exitAmount(1_000_000n, 8_000_000n), 1_000_000n);
  assert.equal(isExactExit(null, 8_000_000n), true);
  assert.equal(isExactExit(8_000_000n, 8_000_000n), true);
  assert.equal(isExactExit(1_000_000n, 8_000_000n), false);
  assert.equal(DRILL_USDC, 1_000_000n);
});

test("checks: empty, zero, over, split, ok — fee is always 0", () => {
  assert.equal(checkExitAmount({ ...base, amount: 1n, balance: 0n }).ok, false);
  const zero = checkExitAmount({ ...base, amount: 0n });
  assert.equal(zero.ok, false);
  if (!zero.ok) assert.equal(zero.kind, "zero");
  const over = checkExitAmount({ ...base, amount: 11_000_000n });
  assert.equal(over.ok, false);
  if (!over.ok) assert.equal(over.kind, "over");
  const split = checkExitAmount({ ...base, amount: 9_000_000n });
  assert.equal(split.ok, false);
  if (!split.ok) {
    assert.equal(split.kind, "split");
    assert.match(split.message, /Exit that, then exit again/);
  }
  assert.equal(checkExitAmount({ ...base, amount: 8_000_000n }).ok, true);
  assert.equal(checkExitAmount({ ...base, amount: DRILL_USDC }).ok, true);
});

test("remainder says when another exit is needed", () => {
  assert.deepEqual(exitRemainder(10_000_000n, 8_000_000n), { left: 2_000_000n, repeat: true });
  assert.deepEqual(exitRemainder(8_000_000n, 8_000_000n), { left: 0n, repeat: false });
  assert.deepEqual(exitRemainder(1_000_000n, 2_000_000n), { left: 0n, repeat: false });
});
