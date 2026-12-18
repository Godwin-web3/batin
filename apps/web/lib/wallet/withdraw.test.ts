import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkWithdrawAmount, maxWithdrawable } from "./withdraw.ts";

const fmt = (v: bigint) => (Number(v) / 1e6).toString();
const base = { fee: 0n, symbol: "USDC", chainName: "Base", fmt };

describe("checkWithdrawAmount", () => {
  it("accepts an amount inside the two largest notes", () => {
    assert.equal(checkWithdrawAmount({ ...base, amount: 5_000_000n, balance: 20_000_000n, maxSpendable: 20_000_000n, notes: 1 }).ok, true);
  });
  it("names an empty balance plainly", () => {
    const r = checkWithdrawAmount({ ...base, amount: 1n, balance: 0n, maxSpendable: 0n, notes: 0 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.kind, "empty");
  });
  it("flags split notes as combine-fixable, not over-balance", () => {
    const r = checkWithdrawAmount({ ...base, amount: 15_000_000n, balance: 20_000_000n, maxSpendable: 10_000_000n, notes: 4 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.kind, "split");
  });
  it("counts the Sei relayer fee against the amount", () => {
    const r = checkWithdrawAmount({ ...base, chainName: "Sei", fee: 50_000n, amount: 1_000_000n, balance: 1_000_000n, maxSpendable: 1_000_000n, notes: 1 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.kind, "over");
  });
  it("flags a balance that cannot cover the fee", () => {
    const r = checkWithdrawAmount({ ...base, chainName: "Sei", fee: 50_000n, amount: 1n, balance: 40_000n, maxSpendable: 40_000n, notes: 1 });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.kind, "fee");
  });
});

describe("maxWithdrawable", () => {
  it("subtracts the fee and never goes negative", () => {
    assert.equal(maxWithdrawable(1_000_000n, 50_000n), 950_000n);
    assert.equal(maxWithdrawable(40_000n, 50_000n), 0n);
    assert.equal(maxWithdrawable(1_000_000n, 0n), 1_000_000n);
  });
});
