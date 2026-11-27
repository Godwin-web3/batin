import { test } from "node:test";
import assert from "node:assert/strict";
import { capProblem, DEPOSIT_CAP, POOL_CAP } from "./caps.ts";

test("caps match the deployed pool", () => {
  assert.equal(DEPOSIT_CAP[1], 100n * 10n ** 18n);
  assert.equal(DEPOSIT_CAP[2], 500_000_000n);
  assert.equal(POOL_CAP[1], 10_000n * 10n ** 18n);
  assert.equal(POOL_CAP[2], 25_000_000_000n);
});
test("per-deposit and total caps", () => {
  assert.equal(capProblem(2, 500_000_000n), null);
  assert.match(capProblem(2, 500_000_001n)!, /at most 500 USDC/);
  assert.match(capProblem(1, 0n)!, /above zero/);
  assert.equal(capProblem(1, 10n ** 18n, 0n), null);
  assert.match(capProblem(2, 10n ** 6n, 25_000_000_000n)!, /near its 25,000 USDC/);
});
