import { test } from "node:test";
import assert from "node:assert/strict";
import {
  stubStellarAdapter, StellarNotWiredError, isStellarNotWired,
  fmtStellar, parseStellarAmount, usdc6ToStellar7, stellar7ToUsdc6,
  isStellarAddress, isEvmAddress, isBatinAddress, stellarDestinationProblem,
} from "./stellar-adapter.ts";

const ctx = { batinAddress: "batin1" + "q".repeat(40) };

test("stub never fakes funds: every fund operation refuses, status is honest", async () => {
  const st = await stubStellarAdapter.status();
  assert.equal(st.wired, false);
  assert.match(st.pool, /^C[A-Z2-7]{55}$/);
  const ops = [
    () => stubStellarAdapter.getBalance(ctx),
    () => stubStellarAdapter.quoteClaimToStellar({ ctx, linkAmount: 5_000_000n }),
    () => stubStellarAdapter.executeClaimToStellar({
      ctx,
      quote: { id: "q", linkAmount: 5_000_000n, fee: 0n, payoutAmount: 50_000_000n, solverBatinAddress: ctx.batinAddress, commitment: "0x0", expiresAt: "" },
      claimOnSei: async () => ({ status: "claimed" as const }),
    }),
    () => stubStellarAdapter.quoteSendFromStellar({ ctx, asset: "USDC", amount: 10_000_000n, destination: { kind: "link" } }),
    () => stubStellarAdapter.executeSendFromStellar({
      ctx,
      quote: { id: "q", asset: "USDC" as const, amount: 10_000_000n, fee: 0n, payoutAmount: 10_000_000n, destination: { kind: "link" as const }, expiresAt: "" },
    }),
  ];
  for (const op of ops) {
    await assert.rejects(op, (e: unknown) => e instanceof StellarNotWiredError && isStellarNotWired(e) && /nothing was/.test((e as Error).message));
  }
});

test("7dp formatting, parsing, and exact 6dp<->7dp USDC conversion", () => {
  assert.equal(fmtStellar(0n), "0");
  assert.equal(fmtStellar(49_000_000n), "4.9");
  assert.equal(fmtStellar(12_345_678_900n), "1,234.5678");
  assert.equal(parseStellarAmount("4.9", "USDC"), 49_000_000n);
  assert.equal(parseStellarAmount("0.0000001", "XLM"), 1n);
  assert.throws(() => parseStellarAmount("0.00000001", "USDC"), /7 decimal/);
  assert.throws(() => parseStellarAmount("0", "USDC"), /above zero/);
  assert.equal(usdc6ToStellar7(4_900_000n), 49_000_000n);
  assert.equal(stellar7ToUsdc6(49_000_000n), 4_900_000n);
  assert.equal(stellar7ToUsdc6(49_000_001n), null);
});

test("address shapes and destination rules", () => {
  assert.equal(isStellarAddress("GCMKUVPFJE27KHK7YFB2KSXYUPLL2YAMQLBMDOGEPGLQL2UMHXUU2Z24"), true);
  assert.equal(isStellarAddress("G" + "A".repeat(54)), false);
  assert.equal(isStellarAddress("0x" + "a".repeat(40)), false);
  assert.equal(isEvmAddress("0x" + "a".repeat(40)), true);
  assert.equal(isEvmAddress("0x" + "0".repeat(40)), false);
  assert.equal(isBatinAddress(ctx.batinAddress), true);
  assert.equal(stellarDestinationProblem("USDC", { kind: "link" }), null);
  assert.match(stellarDestinationProblem("XLM", { kind: "private", chain: "sei", batinAddress: ctx.batinAddress })!, /XLM can only stay on Stellar/);
  assert.equal(stellarDestinationProblem("XLM", { kind: "public", chain: "stellar", address: "GCMKUVPFJE27KHK7YFB2KSXYUPLL2YAMQLBMDOGEPGLQL2UMHXUU2Z24" }), null);
  assert.match(stellarDestinationProblem("XLM", { kind: "public", chain: "stellar", address: "G" + "B".repeat(55) })!, /checksum/);
  assert.match(stellarDestinationProblem("USDC", { kind: "public", chain: "stellar", address: "0x" + "a".repeat(40) })!, /EVM address.*lose it/);
  assert.match(stellarDestinationProblem("USDC", { kind: "private", chain: "base", batinAddress: "@ada" })!, /batin1/);
});
