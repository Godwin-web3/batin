// Leaf-fee msg.value rules (pure helpers; reads are exercised live).
import { test } from "node:test";
import assert from "node:assert/strict";
import { shieldValue, transactValue } from "./leaf-fee.ts";

test("shieldValue: USDC sends leaf fee only, native sends amount + fee", () => {
  assert.equal(shieldValue(2n, 5_000_000n, 123n), 123n);
  assert.equal(shieldValue(2n, 5_000_000n, 0n), 0n);
  assert.equal(shieldValue(1n, 10n ** 18n, 123n), 10n ** 18n + 123n);
  assert.throws(() => shieldValue(0n, 1n, 1n), /unknown assetId/);
});

test("transactValue: transact pays leaf fee, emergencyExit pays nothing", () => {
  assert.equal(transactValue("transact", 123n), 123n);
  assert.equal(transactValue("emergencyExit", 123n), 0n);
});
