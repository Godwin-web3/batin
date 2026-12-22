import { test } from "node:test";
import assert from "node:assert/strict";
import { Solver, computeFee, publicQuote } from "../src/solver.ts";
import { MockPayoutAdapter, EvmPayoutAdapter, erc20TransferCalldata, type EvmSigner } from "../src/payout.ts";
import { MockSeiWatcher } from "../src/seiWatcher.ts";
import type { SolverConfig } from "../src/config.ts";
import { DEST, DEST2, makeConfig, waitForStatus } from "./helpers.ts";

function makeSolver(opts: {
  config?: SolverConfig;
  adapter?: MockPayoutAdapter;
  nowFn?: () => number;
} = {}) {
  const config = opts.config ?? makeConfig();
  const adapter = opts.adapter ?? new MockPayoutAdapter();
  const solver = new Solver({
    config,
    payoutAdapter: adapter,
    seiWatcher: new MockSeiWatcher(),
    nowFn: opts.nowFn,
  });
  return { solver, adapter, config };
}

test("fee math: percentage fee, minimum fee, ceiling rounding", () => {
  assert.equal(computeFee("100000000", 50, "100000"), 500000n); // 100 USDC -> 0.50 fee
  assert.equal(computeFee("1000000", 50, "100000"), 100000n); // 1 USDC -> minimum 0.10 wins
  assert.equal(computeFee("3333333", 50, "0"), 16667n); // ceil(3.333333 * 0.5%)
});

test("quote creation: amounts, signature, one-time address, inventory reserved", async () => {
  const { solver } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "100000000" });
  assert.equal(quote.status, "quoted");
  assert.equal(quote.fee, "500000");
  assert.equal(quote.payoutAmount, "99500000");
  assert.equal(quote.destinationAddress, DEST);
  assert.match(quote.batinReceivingAddress, /^batin1demo/);
  assert.equal(quote.batinReceivingAddressIsPlaceholder, true);
  assert.equal(solver.verifyQuoteSignature(quote), true);

  const inventory = solver.ledger.inventoryFor(84532);
  assert.equal(inventory.available, (10000000000n - 99500000n).toString());
  assert.equal(inventory.reserved, "99500000");
  assert.equal(inventory.paidOut, "0");

  // API contract aliases, and no internal fields.
  const pub = publicQuote(quote) as Record<string, unknown>;
  assert.equal(pub.amount, "100000000");
  assert.equal(pub.batinAddress, quote.batinReceivingAddress);
  assert.equal(pub.explorerUrl, "https://sepolia.basescan.org");
  assert.equal(pub.payoutTxUrl, null);
  assert.equal(pub.payoutTxHash, null);
  assert.equal(pub.viewKeyRef, undefined);
});

test("quote validation: bad address, bad amount, limits, disabled chain, inventory", async () => {
  const { solver } = makeSolver();
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: "0x123", amount: "10000000" }),
    (err: Error & { code?: string }) => err.code === "BAD_ADDRESS",
  );
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10.5" }),
    (err: Error & { code?: string }) => err.code === "BAD_AMOUNT",
  );
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "999999" }),
    (err: Error & { code?: string }) => err.code === "BELOW_MINIMUM",
  );
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "500000001" }),
    (err: Error & { code?: string }) => err.code === "ABOVE_MAXIMUM",
  );
  await assert.rejects(
    solver.createQuote({ chainId: 421614, destinationAddress: DEST, amount: "10000000" }),
    (err: Error & { code?: string }) => err.code === "CHAIN_DISABLED",
  );
  await assert.rejects(
    solver.createQuote({ chainId: 999999, destinationAddress: DEST, amount: "10000000" }),
    (err: Error & { code?: string }) => err.code === "UNKNOWN_CHAIN",
  );

  const poor = makeSolver({
    config: makeConfig({ inventory: { "84532": "5000000" }, inventoryConfigured: { "84532": true } }),
  }).solver;
  await assert.rejects(
    poor.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" }),
    (err: Error & { code?: string }) => err.code === "INSUFFICIENT_INVENTORY",
  );
});

test("chains list: Base available, others disabled until inventory configured", async () => {
  const { solver } = makeSolver();
  const chains = solver.listChains();
  const base = chains.find((c) => c.chainId === 84532);
  assert.equal(base?.enabled, true);
  assert.equal(base?.available, true);
  assert.equal(base?.usdcAddress, "0x036CbD53842c5426634e7929541eC2318f3dCF7e");
  assert.equal(base?.minClaim, "1000000");
  assert.equal(base?.maxClaim, "500000000");
  assert.equal(base?.feeBps, 50);
  assert.equal(base?.feeMin, "100000");
  for (const chain of chains.filter((c) => c.chainId !== 84532)) {
    assert.equal(chain.enabled, false, chain.name);
    assert.equal(chain.available, false, chain.name);
  }

  const withArb = makeSolver({
    config: makeConfig({
      inventory: { "84532": "10000000000", "421614": "100000000" },
      inventoryConfigured: { "84532": true, "421614": true },
    }),
  }).solver;
  const arb = withArb.listChains().find((c) => c.chainId === 421614);
  assert.equal(arb?.enabled, true);
  assert.equal(arb?.available, true);
});

test("expiry releases the inventory reservation", async () => {
  let now = 1_700_000_000_000;
  const { solver } = makeSolver({ nowFn: () => now });
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "50000000" });
  assert.equal(solver.ledger.inventoryFor(84532).reserved, quote.payoutAmount);

  now += 601_000; // past the 600s TTL
  const after = solver.getQuote(quote.id);
  assert.equal(after?.status, "expired");
  const inventory = solver.ledger.inventoryFor(84532);
  assert.equal(inventory.reserved, "0");
  assert.equal(inventory.available, "10000000000");

  await assert.rejects(
    solver.confirmClaimDemo(quote.id, {}),
    (err: Error & { code?: string }) =>
      err.code === "QUOTE_EXPIRED" || solver.ledger.data.quotes[quote.id].status === "expired",
  );
});

test("demo confirm flow end to end: paid once, inventory settled", async () => {
  const { solver, adapter } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "25000000" });
  await solver.confirmClaimDemo(quote.id, { signature: quote.signature });
  const paid = await waitForStatus(solver, quote.id, "paid");
  assert.match(paid.payoutTxHash ?? "", /^0x[0-9a-f]{64}$/);
  assert.equal(adapter.payments.size, 1);
  const [payment] = adapter.payments.values();
  assert.equal(payment.to, DEST);
  assert.equal(payment.amount, quote.payoutAmount);

  const pub = publicQuote(paid) as Record<string, unknown>;
  assert.equal(pub.payoutTxUrl, `https://sepolia.basescan.org/tx/${paid.payoutTxHash}`);

  const inventory = solver.ledger.inventoryFor(84532);
  assert.equal(inventory.reserved, "0");
  assert.equal(inventory.paidOut, quote.payoutAmount);
  assert.equal(inventory.available, (10000000000n - BigInt(quote.payoutAmount)).toString());

  // Confirming again and reprocessing must never pay twice.
  await solver.confirmClaimDemo(quote.id, {});
  await solver.processPending();
  await solver.processQuote(quote.id);
  assert.equal(adapter.payments.size, 1);
  assert.equal(solver.ledger.data.quotes[quote.id].status, "paid");
});

test("same-amount concurrent quotes get distinct ids/addresses and both pay", async () => {
  const { solver, adapter } = makeSolver();
  const [a, b] = await Promise.all([
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" }),
    solver.createQuote({ chainId: 84532, destinationAddress: DEST2, amount: "10000000" }),
  ]);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.batinReceivingAddress, b.batinReceivingAddress);
  await solver.confirmClaimDemo(a.id, {});
  await solver.confirmClaimDemo(b.id, {});
  await waitForStatus(solver, a.id, "paid");
  await waitForStatus(solver, b.id, "paid");
  assert.equal(adapter.payments.size, 2);
  const inventory = solver.ledger.inventoryFor(84532);
  assert.equal(inventory.paidOut, (BigInt(a.payoutAmount) * 2n).toString());
});

test("signature tampering is rejected and blocks payout", async () => {
  const { solver, adapter } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });

  const tampered = { ...quote, destinationAddress: DEST2 };
  assert.equal(solver.verifyQuoteSignature(tampered), false);

  await assert.rejects(
    solver.confirmClaimDemo(quote.id, { signature: "00".repeat(32) }),
    (err: Error & { code?: string }) => err.code === "BAD_SIGNATURE",
  );

  // Tamper with the stored quote, then let the claim arrive: payout must
  // be refused and the reservation released.
  solver.ledger.data.quotes[quote.id].payoutAmount = "999000000";
  await solver.handleClaimSeen({ quoteId: quote.id, amount: quote.amountIn, source: "test" });
  const failed = await waitForStatus(solver, quote.id, "failed");
  assert.match(failed.lastError ?? "", /signature/i);
  assert.equal(adapter.payments.size, 0);
});

test("claim amount mismatch fails the quote and releases inventory", async () => {
  const { solver, adapter } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  await assert.rejects(
    solver.confirmClaimDemo(quote.id, { amount: "9000000" }),
    (err: Error & { code?: string }) => err.code === "CLAIM_AMOUNT_MISMATCH",
  );
  assert.equal(solver.ledger.data.quotes[quote.id].status, "failed");
  assert.equal(adapter.payments.size, 0);
  assert.equal(solver.ledger.inventoryFor(84532).available, "10000000000");
});

test("claim token mismatch (SEI note instead of USDC) fails the quote", async () => {
  const { solver, adapter } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  await assert.rejects(
    solver.handleClaimSeen({ quoteId: quote.id, amount: quote.amountIn, tokenId: "1", source: "test" }),
    (err: Error & { code?: string }) => err.code === "CLAIM_TOKEN_MISMATCH",
  );
  assert.equal(solver.ledger.data.quotes[quote.id].status, "failed");
  assert.equal(adapter.payments.size, 0);
  assert.equal(solver.ledger.inventoryFor(84532).available, "10000000000");
});

test("definite payout failure fails the quote and releases inventory", async () => {
  const adapter = new MockPayoutAdapter({ failMode: "definite" });
  const { solver } = makeSolver({ adapter });
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  await solver.confirmClaimDemo(quote.id, {});
  const failed = await waitForStatus(solver, quote.id, "failed");
  assert.match(failed.lastError ?? "", /refused/i);
  const inventory = solver.ledger.inventoryFor(84532);
  assert.equal(inventory.available, "10000000000");
  assert.equal(inventory.reserved, "0");
  assert.equal(inventory.paidOut, "0");
});

test("restart recovery: broadcast-but-unconfirmed payout reconciles to paid, never double-pays", async () => {
  const config = makeConfig();
  const adapter = new MockPayoutAdapter({ failMode: "unknown-after-broadcast" });
  const first = makeSolver({ config, adapter }).solver;
  const quote = await first.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  await first.confirmClaimDemo(quote.id, {});
  const paying = await waitForStatus(first, quote.id, "paying");
  // `paying` is observable before the ambiguous outcome parks the quote.
  for (let i = 0; i < 200 && !paying.needsReconciliation; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(paying.payoutTxHash, "tx hash persisted before confirmation");
  assert.equal(paying.needsReconciliation, true);
  assert.equal(adapter.payments.size, 1);

  // Simulate a restart: new Solver over the same ledger file, same adapter
  // (the chain remembers the payment even though the process forgot).
  const restarted = new Solver({ config, payoutAdapter: adapter, seiWatcher: new MockSeiWatcher() });
  await restarted.recover();
  const recovered = restarted.ledger.data.quotes[quote.id];
  assert.equal(recovered.status, "paid");
  assert.equal(recovered.payoutTxHash, paying.payoutTxHash);
  assert.equal(adapter.payments.size, 1, "still exactly one payment");
  assert.equal(restarted.ledger.inventoryFor(84532).paidOut, quote.payoutAmount);
});

test("restart recovery: paying with no tx hash parks for reconciliation, does not repay", async () => {
  const config = makeConfig();
  const adapter = new MockPayoutAdapter({ failMode: "unknown-no-hash" });
  const first = makeSolver({ config, adapter }).solver;
  const quote = await first.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  await first.confirmClaimDemo(quote.id, {});
  const paying = await waitForStatus(first, quote.id, "paying");
  for (let i = 0; i < 200 && !paying.needsReconciliation; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(paying.payoutTxHash, null);
  assert.equal(paying.needsReconciliation, true);

  adapter.failMode = "none"; // even if payouts would work now...
  const restarted = new Solver({ config, payoutAdapter: adapter, seiWatcher: new MockSeiWatcher() });
  await restarted.recover();
  await restarted.processPending();
  const after = restarted.ledger.data.quotes[quote.id];
  assert.equal(after.status, "paying", "parked, not repaid");
  assert.equal(after.needsReconciliation, true);
  assert.equal(adapter.payments.size, 0, "no second payment attempted");
});

test("ledger persists across restarts (quotes and inventory)", async () => {
  const config = makeConfig();
  const first = makeSolver({ config }).solver;
  const quote = await first.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });

  const restarted = new Solver({
    config,
    payoutAdapter: new MockPayoutAdapter(),
    seiWatcher: new MockSeiWatcher(),
  });
  const loaded = restarted.getQuote(quote.id);
  assert.equal(loaded?.status, "quoted");
  assert.equal(loaded?.signature, quote.signature);
  assert.equal(restarted.ledger.inventoryFor(84532).reserved, quote.payoutAmount);
});

test("EVM adapter: calldata, balance check, chain check, confirmed payout (fake RPC + signer)", async () => {
  assert.equal(
    erc20TransferCalldata(DEST, "99500000"),
    "0xa9059cbb" +
      "0000000000000000000000001111111111111111111111111111111111111111" +
      (99500000n).toString(16).padStart(64, "0"),
  );

  const calls: string[] = [];
  const fakeFetch = (async (_url: string, options: { body: string }) => {
    const body = JSON.parse(options.body) as { method: string; id: number };
    calls.push(body.method);
    let result: unknown;
    if (body.method === "eth_chainId") result = "0x14a34"; // 84532
    else if (body.method === "eth_call") result = "0x" + (200000000n).toString(16).padStart(64, "0");
    else if (body.method === "eth_getTransactionReceipt") result = { status: "0x1" };
    else throw new Error(`unexpected RPC ${body.method}`);
    return { ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: body.id, result }) };
  }) as unknown as typeof fetch;

  let signerArgs: Parameters<EvmSigner>[0] | null = null;
  const signer: EvmSigner = Object.assign(
    async (args: Parameters<EvmSigner>[0]) => {
      signerArgs = args;
      return "0x" + "ab".repeat(32);
    },
    { address: "0x3333333333333333333333333333333333333333" },
  );

  const adapter = new EvmPayoutAdapter({
    rpcUrls: { 84532: "http://fake-rpc.invalid" },
    signer,
    fetchImpl: fakeFetch,
    pollMs: 1,
  });
  assert.equal(await adapter.getUsdcBalance(84532, signer.address as string), 200000000n);

  let broadcastHash: string | null = null;
  const { txHash } = await adapter.pay({
    chainId: 84532,
    to: DEST,
    amount: "99500000",
    idempotencyKey: "quote-1",
    onBroadcast: (hash) => { broadcastHash = hash; },
  });
  assert.equal(txHash, "0x" + "ab".repeat(32));
  assert.equal(broadcastHash, txHash);
  assert.equal((signerArgs as Parameters<EvmSigner>[0] | null)?.tokenAddress, "0x036CbD53842c5426634e7929541eC2318f3dCF7e");
  assert.equal((signerArgs as Parameters<EvmSigner>[0] | null)?.data, erc20TransferCalldata(DEST, "99500000"));
  assert.deepEqual(calls, ["eth_call", "eth_chainId", "eth_call", "eth_getTransactionReceipt"]);
});

test("EVM adapter refuses to pay when the RPC reports the wrong chain", async () => {
  const fakeFetch = (async (_url: string, options: { body: string }) => {
    const body = JSON.parse(options.body) as { id: number };
    return {
      ok: true,
      status: 200,
      json: async () => ({ jsonrpc: "2.0", id: body.id, result: "0x1" }), // chain 1, not Base Sepolia
    };
  }) as unknown as typeof fetch;
  let signerCalled = false;
  const adapter = new EvmPayoutAdapter({
    rpcUrls: { 84532: "http://fake-rpc.invalid" },
    signer: async () => { signerCalled = true; return "0x" + "cd".repeat(32); },
    fetchImpl: fakeFetch,
  });
  await assert.rejects(
    adapter.pay({ chainId: 84532, to: DEST, amount: "1000000", idempotencyKey: "q" }),
    (err: Error & { definiteFailure?: boolean }) =>
      err.definiteFailure === true && /chain id 1/.test(err.message),
  );
  assert.equal(signerCalled, false);
});

test("EVM adapter definite-fails when the solver wallet lacks USDC", async () => {
  const fakeFetch = (async (_url: string, options: { body: string }) => {
    const body = JSON.parse(options.body) as { method: string; id: number };
    const result = body.method === "eth_chainId" ? "0x14a34" : "0x" + (10n).toString(16).padStart(64, "0");
    return { ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: body.id, result }) };
  }) as unknown as typeof fetch;
  const signer: EvmSigner = Object.assign(
    async () => "0x" + "cd".repeat(32),
    { address: "0x3333333333333333333333333333333333333333" },
  );
  const adapter = new EvmPayoutAdapter({
    rpcUrls: { 84532: "http://fake-rpc.invalid" },
    signer,
    fetchImpl: fakeFetch,
  });
  await assert.rejects(
    adapter.pay({ chainId: 84532, to: DEST, amount: "1000000", idempotencyKey: "q" }),
    (err: Error & { definiteFailure?: boolean }) =>
      err.definiteFailure === true && /holds 10 USDC/.test(err.message),
  );
});

test("quote assetId: stored, signed, exposed; non-USDC refused, not coerced", async () => {
  const { solver } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  assert.equal(quote.assetId, 2);
  assert.equal(solver.verifyQuoteSignature(quote), true);
  const pub = publicQuote(quote) as Record<string, unknown>;
  assert.equal(pub.assetId, 2);
  assert.equal(pub.asset, "USDC");
  // Flipping or deleting the signed assetId breaks the signature.
  assert.equal(solver.verifyQuoteSignature({ ...quote, assetId: 4 }), false);
  assert.equal(solver.verifyQuoteSignature({ ...quote, assetId: 3 }), false);
  const { assetId: _dropped, ...noAsset } = quote;
  assert.equal(solver.verifyQuoteSignature(noAsset as typeof quote), false);
  // Explicit USDC is fine; USDG/cNGN are refused plainly (no USDC coercion),
  // and unknown ids are bad requests. No quote is persisted for refusals.
  const explicit = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000", assetId: 2 });
  assert.equal(explicit.assetId, 2);
  const before = Object.keys(solver.ledger.data.quotes).length;
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000", assetId: 4 }),
    (err: Error & { code?: string }) => err.code === "UNSUPPORTED_ASSET",
  );
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000", assetId: 3 }),
    (err: Error & { code?: string }) => err.code === "UNSUPPORTED_ASSET",
  );
  await assert.rejects(
    solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000", assetId: 9 }),
    (err: Error & { code?: string }) => err.code === "BAD_ASSET",
  );
  assert.equal(Object.keys(solver.ledger.data.quotes).length, before);
});

test("legacy quote without assetId still verifies; adding one breaks it", async () => {
  const { solver } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  // Rebuild a pre-assetId quote: no assetId field, signed over legacy fields.
  const { assetId: _a, ...legacy } = quote;
  const legacyQuote = { ...legacy, signature: "" } as typeof quote;
  legacyQuote.signature = solver.signQuote(legacyQuote);
  assert.equal(solver.verifyQuoteSignature(legacyQuote), true);
  assert.equal((publicQuote(legacyQuote) as Record<string, unknown>).assetId, 2);
  // Someone stamping a different asset onto the legacy quote is tampering.
  assert.equal(solver.verifyQuoteSignature({ ...legacyQuote, assetId: 4 }), false);
  assert.equal(solver.verifyQuoteSignature({ ...legacyQuote, assetId: 2 }), false);
});

test("claim note asset must match the quote assetId", async () => {
  const { solver, adapter } = makeSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  // A cNGN note (token 4) of the same numeric amount must not settle it.
  await assert.rejects(
    solver.confirmClaimDemo(quote.id, { tokenId: "4" }),
    (err: Error & { code?: string }) => err.code === "CLAIM_TOKEN_MISMATCH",
  );
  assert.equal(solver.ledger.data.quotes[quote.id].status, "failed");
  assert.equal(adapter.payments.size, 0);
  assert.equal(solver.ledger.inventoryFor(84532).available, "10000000000");
});
