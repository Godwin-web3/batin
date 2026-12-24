import { test } from "node:test";
import assert from "node:assert/strict";
import { sumUsdTotal, extraBalances, unlistedSymbol, unlistedNote } from "./asset-rows.ts";

test("dollar total counts USDC and USDG only", () => {
  const { total, known } = sumUsdTotal([
    { asset: 2, usdTotal: true, amount: 5_000_000n },   // USDC
    { asset: 3, usdTotal: true, amount: 7_000_000n },   // USDG
    { asset: 2, usdTotal: true, amount: 1_000_000n },   // USDC, another chain
  ]);
  assert.equal(total, 13_000_000n);
  assert.equal(known, true);
});

test("failed chain settles partial total, unsynced chain does not", () => {
  const failed = sumUsdTotal([
    { asset: 2, usdTotal: true, amount: 5_000_000n },
    { asset: 2, usdTotal: true, amount: null, failed: true },
  ]);
  assert.deepEqual(failed, { total: 5_000_000n, known: true, partial: true });
  const pending = sumUsdTotal([{ asset: 2, usdTotal: true, amount: null }]);
  assert.deepEqual(pending, { total: 0n, known: false, partial: false });
});

test("cNGN never enters the dollar total, even if flagged", () => {
  const { total, known } = sumUsdTotal([
    { asset: 2, usdTotal: true, amount: 5_000_000n },
    { asset: 4, usdTotal: true, amount: 750_000_000_000n }, // 750,000 cNGN, wrongly flagged
    { asset: 4, amount: 1_000_000n },
  ]);
  assert.equal(total, 5_000_000n);
  assert.equal(known, true);
});

test("mock, native and unflagged assets never count; unsynced counted part hides total", () => {
  const r = sumUsdTotal([
    { asset: 2, usdTotal: true, mock: true, amount: 9_000_000n }, // MockUSDC
    { asset: 1, usdTotal: true, amount: 9n * 10n ** 18n },          // native
    { asset: 3, amount: 9_000_000n },                               // not flagged
    { asset: 2, usdTotal: true, amount: null },                     // still syncing
  ]);
  assert.equal(r.total, 0n);
  assert.equal(r.known, false);
});

test("extra balances surface unlisted and unknown assets, never hide money", () => {
  const extras = extraBalances({ "2": 5n, "4": 750_000_000n, "9": 3n, "3": 0n }, [2, 1]);
  assert.deepEqual(extras, [
    { asset: 4, amount: 750_000_000n },
    { asset: 9, amount: 3n },
  ]);
  assert.deepEqual(extraBalances(undefined, [2]), []);
  assert.deepEqual(extraBalances({ "2": 5n }, [2]), []);
});

test("unlisted symbols and notes stay honest", () => {
  assert.equal(unlistedSymbol(4), "cNGN");
  assert.equal(unlistedSymbol(9), "asset 9");
  assert.match(unlistedNote(4), /Naira/);
  assert.match(unlistedNote(9), /Unknown asset/);
});
