import { test } from "node:test";
import assert from "node:assert/strict";
import { UNSHIELD_NETWORK_FEE, unshieldFeeCap, sponsoredFeeProblem } from "../src/gas-policy.ts";

test("quoted withdrawal fee per asset doubles as the sponsor cap", () => {
  assert.deepEqual({ ...UNSHIELD_NETWORK_FEE }, { 2: 50_000n, 3: 50_000n, 4: 75_000_000n });
  assert.equal(unshieldFeeCap(2n), 50_000n);
  assert.equal(unshieldFeeCap(3), 50_000n);
  assert.equal(unshieldFeeCap(4n), 75_000_000n);
  assert.equal(unshieldFeeCap(1n), null); // SEI is gas only
  assert.equal(unshieldFeeCap(0n), null);
});

test("private sends and claims are fee 0, exact amount for the receiver", () => {
  assert.equal(sponsoredFeeProblem(0n, 0n, 0n), null);
  assert.equal(sponsoredFeeProblem(0n, 0n, 1n)?.code, "FEE_NOT_ZERO");
  assert.equal(sponsoredFeeProblem(0n, 2n, 50_000n)?.code, "FEE_NOT_ZERO");
});

test("unshields may carry the quoted network fee, never above it", () => {
  for (const [asset, cap] of [[2n, 50_000n], [3n, 50_000n], [4n, 75_000_000n]] as const) {
    assert.equal(sponsoredFeeProblem(-1_000_000n, asset, 0n), null);
    assert.equal(sponsoredFeeProblem(-1_000_000n, asset, cap), null);
    assert.equal(sponsoredFeeProblem(-1_000_000n, asset, cap + 1n)?.code, "FEE_TOO_HIGH");
  }
  assert.equal(sponsoredFeeProblem(-1n, 1n, 0n)?.code, "NOT_STABLECOIN");
  assert.equal(sponsoredFeeProblem(-1n, 2n, -1n)?.code, "FEE_NEGATIVE");
});

test("shields are not judged by the fee gate (caller rejects them)", () => {
  assert.equal(sponsoredFeeProblem(1_000_000n, 2n, 0n), null);
});
