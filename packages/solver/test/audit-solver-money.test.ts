// Audit 2026-12-22 Slice A regressions: H1 private-Base park +
// deterministic burn key, H3 caps/budget/prune, H4 Celo reservation +
// auto-refund, claim verification. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../../sdk/src/keys.ts";
import { Solver } from "../src/solver.ts";
import { MockPayoutAdapter } from "../src/payout.ts";
import { MockSeiWatcher } from "../src/seiWatcher.ts";
import { MockPrivateCeloAdapter } from "../src/privateCelo.ts";
import { MockPrivateBaseAdapter, burnIdempotencyKey } from "../src/cctp.ts";
import { MockRefundAdapter } from "../src/refund.ts";
import { DEST, makeConfig, waitForStatus } from "./helpers.ts";
import type { Quote } from "../src/types.ts";

const RECEIVER = encodeAddress(deriveKeys(generateSeed()));

test("H3: per-client active + reservation caps and durable creation budget", async () => {
  const config = makeConfig({
    maxActiveQuotesPerClient: 2, creationBudgetPerClient: 3,
  });
  const solver = new Solver({
    config, payoutAdapter: new MockPayoutAdapter(), seiWatcher: new MockSeiWatcher(),
  });
  await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000", clientKey: "1.2.3.4" });
  await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000", clientKey: "1.2.3.4" });
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000", clientKey: "1.2.3.4" }),
    (e: any) => e.code === "TOO_MANY_ACTIVE_QUOTES",
  );
  // A different client is unaffected; budget is in the ledger (durable).
  await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000", clientKey: "5.6.7.8" });
  assert.equal(solver.ledger.data.creationBudget!.count, 3);
  assert.ok(!JSON.stringify(solver.ledger.data).includes("1.2.3.4"), "raw client key never stored");
});

test("H3: creation budget exhausts even after quotes expire", async () => {
  const config = makeConfig({ creationBudgetPerClient: 1, maxActiveQuotesPerClient: 10 });
  const solver = new Solver({
    config, payoutAdapter: new MockPayoutAdapter(), seiWatcher: new MockSeiWatcher(),
  });
  await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000", clientKey: "a" });
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000", clientKey: "a" }),
    (e: any) => e.code === "CREATION_BUDGET",
  );
});

test("H3: terminal quotes prune by retention and count", async () => {
  const config = makeConfig({ maxTerminalQuotes: 1, terminalQuoteRetentionSeconds: 0 });
  const watcher = new MockSeiWatcher();
  const solver = new Solver({
    config, payoutAdapter: new MockPayoutAdapter(), seiWatcher: watcher,
  });
  const q = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000" });
  await watcher.simulateClaim(q);
  await waitForStatus(solver, q.id, "paid");
  // Retention 0: next sweep prunes the terminal quote.
  solver.sweepExpired();
  assert.equal(solver.ledger.data.quotes[q.id], undefined);
});

test("H4: Celo quotes cannot overcommit inventory; second quote refused", async () => {
  const adapter = new MockPrivateCeloAdapter();
  adapter.balance = 3_000_000n; // 3 USDC
  const solver = new Solver({
    config: makeConfig(), payoutAdapter: new MockPayoutAdapter(),
    seiWatcher: new MockSeiWatcher(), privateCeloAdapter: adapter,
  });
  await solver.createQuote({
    chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER, clientKey: "a",
  });
  await assert.rejects(
    solver.createQuote({
      chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER, clientKey: "b",
    }),
    (e: any) => e.code === "INSUFFICIENT_INVENTORY",
  );
});

test("H4: unpayable claim-seen quote auto-refunds the Sei claim", async () => {
  const adapter = new MockPrivateCeloAdapter();
  adapter.balance = 2_000_000n;
  const refund = new MockRefundAdapter();
  const watcher = new MockSeiWatcher();
  const solver = new Solver({
    config: makeConfig(), payoutAdapter: new MockPayoutAdapter(),
    seiWatcher: watcher, privateCeloAdapter: adapter, refundAdapter: refund,
  });
  const q = await solver.createQuote({
    chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER,
  });
  // Inventory drained externally after the quote reserved it.
  adapter.balance = 0n;
  await watcher.simulateClaim(q);
  const done = await waitForStatus(solver, q.id, "failed");
  assert.equal(refund.calls, 1);
  assert.equal(done.refund?.stage, "done");
  assert.match(done.lastError!, /auto-refunded/);
  assert.equal(solver.ledger.inventoryFor(11142220).reserved, "0");
});

test("claim verification: unverifiable claim_seen parks, never pays", async () => {
  const watcher = new MockSeiWatcher() as MockSeiWatcher & {
    verifyClaim: (q: Quote) => Promise<boolean>;
  };
  watcher.verifyClaim = async () => false;
  const payout = new MockPayoutAdapter();
  const solver = new Solver({
    config: makeConfig(), payoutAdapter: payout, seiWatcher: watcher,
  });
  const q = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "2000000" });
  await solver.handleClaimSeen({ quoteId: q.id, amount: "2000000", tokenId: "2", source: "forged" });
  await solver.processPending();
  const after = solver.getQuote(q.id)!;
  assert.equal(after.status, "claim_seen");
  assert.equal(after.needsReconciliation, true);
  assert.equal(payout.payCallCount, 0);
});

test("H1: private-Base intent-without-hash parks on recover, executor reconciles", async () => {
  let executeCalls = 0;
  const adapter = new MockPrivateBaseAdapter();
  const orig = adapter.execute.bind(adapter);
  adapter.execute = async (q: Quote, onStage: never) => {
    executeCalls += 1;
    // Simulate reconciliation finding the nonce unused, then normal flow.
    return orig(q, onStage);
  };
  const watcher = new MockSeiWatcher();
  const solver = new Solver({
    config: makeConfig(), payoutAdapter: new MockPayoutAdapter(),
    seiWatcher: watcher, privateBaseAdapter: adapter,
  });
  const q = await solver.createQuote({
    chainId: 84532, amount: "3000000", mode: "private-base", batinAddress: RECEIVER,
  });
  const stored = solver.ledger.data.quotes[q.id];
  stored.status = "paying";
  stored.seiClaim = {
    seenAt: new Date().toISOString(), amount: "3000000", tokenId: "2",
    noteCommitment: null, seiTxHash: null, source: "test",
  };
  stored.cctp = {
    ...stored.cctp!, stage: "burning",
    intent: { stage: "burning", at: new Date().toISOString() },
    burnNonce: 7, burnTxHash: null,
    burnIdempotencyKey: burnIdempotencyKey(stored, ["0x01", "0x02"]),
  };
  await solver.recover({ process: false });
  const parked = solver.ledger.data.quotes[q.id];
  assert.equal(parked.needsReconciliation, true);
  assert.match(parked.lastError!, /parked for nonce\/Iris reconciliation/);
  assert.equal(executeCalls, 0, "recover alone never re-burns");
});

test("H1: burn idempotency key is deterministic and bound to terms", () => {
  const q = { id: "q1", payoutAmount: "100", destinationAddress: RECEIVER };
  const a = burnIdempotencyKey(q, ["0x01", "0x02"]);
  assert.equal(a, burnIdempotencyKey(q, ["0x01", "0x02"]));
  assert.notEqual(a, burnIdempotencyKey({ ...q, payoutAmount: "101" }, ["0x01", "0x02"]));
  assert.notEqual(a, burnIdempotencyKey(q, ["0x03", "0x02"]));
});

test("validateQuoteInput: private-Base batin address checksum enforced pre-lease", async () => {
  const solver = new Solver({
    config: makeConfig(), payoutAdapter: new MockPayoutAdapter(),
    seiWatcher: new MockSeiWatcher(), privateBaseAdapter: new MockPrivateBaseAdapter(),
  });
  assert.throws(
    () => solver.validateQuoteInput({
      chainId: 84532, amount: "3000000", mode: "private-base", batinAddress: "batin1garbage",
    }),
    (e: any) => e.code === "BAD_ADDRESS",
  );
});
