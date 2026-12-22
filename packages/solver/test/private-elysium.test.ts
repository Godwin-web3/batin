// Private-Elysium solver tests: quote terms (fee 0, MockUSDC disclosure, no
// public inventory), validation, full mock flow to paid, reconciliation
// parking on shield-intent crash. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../../sdk/src/keys.ts";
import { Solver, publicQuote } from "../src/solver.ts";
import { MockPayoutAdapter } from "../src/payout.ts";
import { MockSeiWatcher } from "../src/seiWatcher.ts";
import { MockPrivateElysiumAdapter, ELYSIUM_TRUST_DISCLOSURE } from "../src/privateElysium.ts";
import { makeConfig, waitForStatus } from "./helpers.ts";
import type { PrivateElysiumAdapter, Quote } from "../src/types.ts";

const RECEIVER = encodeAddress(deriveKeys(generateSeed()));

function makeSolver(adapter: PrivateElysiumAdapter | null) {
  const config = makeConfig();
  const watcher = new MockSeiWatcher();
  const solver = new Solver({
    config, payoutAdapter: new MockPayoutAdapter(), seiWatcher: watcher,
    privateElysiumAdapter: adapter,
  });
  return { solver, watcher };
}

test("private-elysium quote: fee 0, MockUSDC disclosure, chain flag, no inventory", async () => {
  const { solver } = makeSolver(new MockPrivateElysiumAdapter());
  const before = solver.ledger.inventoryFor(99801);
  const quote = await solver.createQuote({
    chainId: 99801, amount: "2000000", mode: "private-elysium", batinAddress: RECEIVER,
  });
  assert.equal(quote.mode, "private-elysium");
  assert.equal(String(quote.fee), "0");
  assert.equal(String(quote.payoutAmount), "2000000");
  assert.equal(quote.destinationAddress, RECEIVER);
  assert.equal(quote.trustDisclosure, ELYSIUM_TRUST_DISCLOSURE);
  assert.match(quote.trustDisclosure!, /MockUSDC/);
  assert.match(quote.trustDisclosure!, /no value/);
  assert.equal(solver.ledger.inventoryFor(99801).reserved, "2000000", "H4 durable reservation");
  const pub = publicQuote(quote) as any;
  assert.equal(pub.mode, "private-elysium");
  assert.equal(pub.elysium.stage, "quoted");
  const chain = solver.listChains().find((c) => c.chainId === 99801)!;
  assert.equal(chain.privateElysiumAvailable, true);
  assert.equal(chain.enabled, false, "public Elysium payout stays disabled");
});

test("private-elysium validation: disabled, wrong chain, bad address", async () => {
  const off = makeSolver(null).solver;
  await assert.rejects(
    off.createQuote({ chainId: 99801, amount: "2000000", mode: "private-elysium", batinAddress: RECEIVER }),
    /not enabled/,
  );
  const { solver } = makeSolver(new MockPrivateElysiumAdapter());
  await assert.rejects(
    solver.createQuote({ chainId: 84532, amount: "2000000", mode: "private-elysium", batinAddress: RECEIVER }),
    /only available on Elysium/,
  );
  await assert.rejects(
    solver.createQuote({ chainId: 99801, amount: "2000000", mode: "private-elysium", batinAddress: "batin1garbage" }),
    /batin1/,
  );
  const chain = off.listChains().find((c) => c.chainId === 99801)!;
  assert.equal(chain.privateElysiumAvailable, false);
});

test("private-elysium full flow: claim seen -> shielded -> paid", async () => {
  const { solver, watcher } = makeSolver(new MockPrivateElysiumAdapter());
  const quote = await solver.createQuote({
    chainId: 99801, amount: "2000000", mode: "private-elysium", batinAddress: RECEIVER,
  });
  watcher.simulateClaim(quote);
  const done = await waitForStatus(solver, quote.id, "paid");
  assert.equal(done.elysium?.stage, "approved");
  assert.ok(done.elysium?.txs.shield);
  assert.ok(done.payoutTxHash);
});

test("private-elysium crash after shield intent parks, never blind-retries", async () => {
  const crashing: PrivateElysiumAdapter = {
    mintableInventory: true,
    quoteFee: async () => ({ fee: "0", payoutAmount: "2000000", trustDisclosure: ELYSIUM_TRUST_DISCLOSURE }),
    execute: async (_q: Quote, onStage) => {
      onStage({ stage: "shielding", intent: { stage: "shielding", at: new Date().toISOString() } });
      throw new Error("process died mid-shield");
    },
  };
  const { solver, watcher } = makeSolver(crashing);
  const quote = await solver.createQuote({
    chainId: 99801, amount: "2000000", mode: "private-elysium", batinAddress: RECEIVER,
  });
  watcher.simulateClaim(quote);
  const done = await waitForStatus(solver, quote.id, "needs_reconciliation" as never).catch(() => null);
  const q = solver.getQuote(quote.id)!;
  assert.ok(q.needsReconciliation || done, "quote parked for reconciliation");
  assert.notEqual(q.status, "paid");
});
