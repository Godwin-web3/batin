// Leaf-fee msg.value rules + escrow fee claim/refund timing (pure helpers;
// the on-chain reads/sends around them are exercised live, not here).
import { test } from "node:test";
import assert from "node:assert/strict";
import { shieldValue, transactValue } from "../src/leafFee.ts";
import { escrowFeeAction, ESCROW_REFUND_DELAY_SEC } from "../src/shieldAddress.ts";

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

const SWEEPER = "0x1111111111111111111111111111111111111111";
const base = {
  sweeper: SWEEPER, sweptAtSec: 1_000_000,
  refundDelaySec: ESCROW_REFUND_DELAY_SEC, nowSec: 1_000_000,
};

test("escrowFeeAction: claim only after ASP approval", () => {
  assert.equal(escrowFeeAction({ ...base, depositState: 2 }), "claim");
  assert.equal(escrowFeeAction({ ...base, depositState: 1 }), "wait");
  assert.equal(escrowFeeAction({ ...base, depositState: 0 }), "wait"); // RPC lag
});

test("escrowFeeAction: pending deposit refunds only after the timelock", () => {
  const justBefore = base.sweptAtSec + ESCROW_REFUND_DELAY_SEC - 1;
  const atDelay = base.sweptAtSec + ESCROW_REFUND_DELAY_SEC;
  assert.equal(escrowFeeAction({ ...base, depositState: 1, nowSec: justBefore }), "wait");
  assert.equal(escrowFeeAction({ ...base, depositState: 1, nowSec: atDelay }), "refund");
  // Approved after the delay still claims, never refunds.
  assert.equal(escrowFeeAction({ ...base, depositState: 2, nowSec: atDelay + 1 }), "claim");
});

test("escrowFeeAction: resolved records are done", () => {
  assert.equal(escrowFeeAction({ ...base, depositState: 3 }), "done"); // refunded
  assert.equal(
    escrowFeeAction({ ...base, sweeper: "0x0000000000000000000000000000000000000000", depositState: 2 }),
    "done",
  ); // already claimed / never swept here
});
