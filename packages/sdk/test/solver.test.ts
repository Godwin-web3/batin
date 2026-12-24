import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SolverClient, SolverError, availableSolverChains, formatUsdcAmount,
  isSolverQuoteExpired, planClaimToAddress, claimLinkToSolver,
  privateCeloChains,
  type SolverFetch, type SolverQuote,
} from "../src/solver.ts";
import { CELO_SEPOLIA, CELO_SEPOLIA_DEPLOYMENT } from "../src/chain.ts";
import { deriveKeys, encodeAddress, generateSeed } from "../src/keys.ts";
import { newLink } from "../src/link.ts";
import { ASSET_USDC } from "../src/constants.ts";

const DEST = "0x1111111111111111111111111111111111111111";
const solverKeys = deriveKeys(generateSeed());
const BATIN_ADDR = encodeAddress({ ownerPub: solverKeys.ownerPub, viewPub: solverKeys.viewPub });

function chainJson(over: Record<string, unknown> = {}) {
  return {
    chainId: 84532, name: "Base Sepolia", asset: "USDC",
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    explorerUrl: "https://sepolia.basescan.org",
    enabled: true, available: true,
    inventoryAvailable: "500000000", inventoryReserved: "1000000",
    minClaim: "1000000", maxClaim: "100000000",
    feeBps: 50, feeMin: "100000",
    ...over,
  };
}

function quoteJson(over: Record<string, unknown> = {}) {
  return {
    id: "q_123", status: "quoted", chainId: 84532, destinationAddress: DEST,
    amount: "10000000", fee: "100000", payoutAmount: "9900000",
    batinAddress: BATIN_ADDR,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    createdAt: new Date().toISOString(),
    payoutTxHash: null, explorerUrl: "https://sepolia.basescan.org",
    signature: "test-signature",
    ...over,
  };
}

/** A fetch mock that answers from a queue and records every call. */
function mockFetch(answers: { status?: number; body: unknown }[]) {
  const calls: { url: string; init?: any }[] = [];
  const fetchFn: SolverFetch = async (url, init) => {
    calls.push({ url, init });
    const a = answers.shift();
    if (!a) throw new Error("mock fetch ran out of answers");
    const status = a.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => a.body };
  };
  return { fetchFn, calls };
}

test("listChains parses base-unit amounts as BigInt and keeps availability flags", async () => {
  const { fetchFn, calls } = mockFetch([{
    body: { chains: [chainJson(), chainJson({ chainId: 421614, name: "Arbitrum Sepolia", available: false }), chainJson({ chainId: 11155111, name: "Ethereum Sepolia", enabled: false })] },
  }]);
  const solver = new SolverClient("https://solver.example/", { fetch: fetchFn });
  const chains = await solver.listChains();
  assert.equal(calls[0].url, "https://solver.example/chains");
  assert.equal(chains.length, 3);
  assert.equal(chains[0].inventoryAvailable, 500_000_000n);
  assert.equal(chains[0].minClaim, 1_000_000n);
  assert.equal(chains[0].feeMin, 100_000n);
  assert.equal(chains[0].feeBps, 50);
  // Only enabled + available chains are offered to the receiver.
  assert.deepEqual(availableSolverChains(chains).map((c) => c.chainId), [84532]);
});

test("createQuote sends the amount as a base-unit string and parses the quote", async () => {
  const { fetchFn, calls } = mockFetch([{ status: 201, body: { quote: quoteJson() } }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const q = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 10_000_000n });
  assert.equal(calls[0].url, "https://solver.example/quotes");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].init.body), { chainId: 84532, assetId: 2, destinationAddress: DEST, amount: "10000000" });
  assert.equal(q.assetId, 2n); // legacy quote without assetId parses as USDC
  assert.equal(q.amount, 10_000_000n);
  assert.equal(q.fee, 100_000n);
  assert.equal(q.payoutAmount, 9_900_000n);
  assert.equal(q.batinAddress, BATIN_ADDR);
  assert.equal(q.payoutTxHash, null);
  assert.equal((q.raw as any).signature, "test-signature");
});

test("createQuote rejects a bad destination address before any request", async () => {
  const { fetchFn, calls } = mockFetch([]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  await assert.rejects(() => solver.createQuote({ chainId: 84532, destinationAddress: "not-an-address", amount: 1n }), TypeError);
  await assert.rejects(() => solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 0n }), TypeError);
  assert.equal(calls.length, 0);
});

test("pollQuote follows quoted -> claim_seen -> paying -> paid", async () => {
  const statuses = ["quoted", "claim_seen", "paying", "paid"];
  const { fetchFn, calls } = mockFetch(statuses.map((s) => ({
    body: { quote: quoteJson({ status: s, payoutTxHash: s === "paid" ? "0xabc" : null }) },
  })));
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const seen: string[] = [];
  const final = await solver.pollQuote("q_123", {
    intervalMs: 1, timeoutMs: 5000, sleep: async () => {},
    onUpdate: (q) => seen.push(q.status),
  });
  assert.deepEqual(seen, statuses);
  assert.equal(final.status, "paid");
  assert.equal(final.payoutTxHash, "0xabc");
  assert.ok(calls.every((c) => c.url === "https://solver.example/quotes/q_123"));
});

test("pollQuote stops on failed and expired without extra requests", async () => {
  for (const status of ["failed", "expired"]) {
    const { fetchFn, calls } = mockFetch([{ body: { quote: quoteJson({ status }) } }]);
    const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
    const final = await solver.pollQuote("q_123", { sleep: async () => {} });
    assert.equal(final.status, status);
    assert.equal(calls.length, 1);
  }
});

test("pollQuote rides out a dropped connection, then times out with the last quote", async () => {
  let n = 0;
  const fetchFn: SolverFetch = async () => {
    n++;
    if (n === 1) throw new Error("socket hang up");
    return { ok: true, status: 200, json: async () => ({ quote: quoteJson({ status: "paying" }) }) };
  };
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  await assert.rejects(
    () => solver.pollQuote("q_123", { intervalMs: 1, timeoutMs: 30, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }),
    (e: any) => e instanceof SolverError && e.code === "poll_timeout" && e.quote?.status === "paying",
  );
  assert.ok(n >= 2);
});

test("pollQuote honours an abort signal", async () => {
  const { fetchFn } = mockFetch([{ body: { quote: quoteJson() } }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () => solver.pollQuote("q_123", { signal: ac.signal, sleep: async () => {} }),
    (e: any) => e instanceof SolverError && e.code === "aborted",
  );
});

test("pollQuote rethrows a binding mismatch immediately without saving or reporting it", async () => {
  const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
  const { fetchFn, calls } = mockFetch([
    { status: 201, body: { quote: quoteJson({ expiresAt }) } },
    { body: { quote: quoteJson({ expiresAt, status: "paying" }) } },
    {
      body: {
        quote: quoteJson({
          expiresAt,
          status: "paid",
          destinationAddress: "0x2222222222222222222222222222222222222222",
          payoutTxHash: "0x" + "ab".repeat(32),
        }),
      },
    },
  ]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const accepted = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 10_000_000n });
  const seen: string[] = [];
  await assert.rejects(
    () => solver.pollQuote(accepted.id, {
      accepted,
      intervalMs: 1,
      timeoutMs: 5000,
      sleep: async () => {},
      onUpdate: (q) => seen.push(q.status),
    }),
    (e: any) => e instanceof SolverError && e.code === "quote_binding_mismatch" && e.quote === undefined,
  );
  assert.deepEqual(seen, ["paying"]);
  assert.equal(calls.length, 3);
});

test("pollQuote rethrows a different quote id immediately", async () => {
  const { fetchFn, calls } = mockFetch([
    { body: { quote: quoteJson({ id: "q_other", status: "paid", payoutTxHash: "0x" + "cd".repeat(32) }) } },
  ]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const seen: string[] = [];
  await assert.rejects(
    () => solver.pollQuote("q_123", { sleep: async () => {}, onUpdate: (q) => seen.push(q.id) }),
    (e: any) => e instanceof SolverError && e.code === "quote_binding_mismatch" && e.quote === undefined,
  );
  assert.deepEqual(seen, []);
  assert.equal(calls.length, 1);
});

test("solver errors carry the message, code and HTTP status", async () => {
  const { fetchFn } = mockFetch([{ status: 422, body: { error: "That amount is below the minimum for this chain.", code: "below_min" } }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  await assert.rejects(
    () => solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 1n }),
    (e: any) => e instanceof SolverError && e.status === 422 && e.code === "below_min" && /below the minimum/.test(e.message),
  );
});

test("an unreachable solver is reported plainly, not as a crash", async () => {
  const solver = new SolverClient("https://solver.example", { fetch: async () => { throw new Error("ECONNREFUSED"); } });
  await assert.rejects(
    () => solver.listChains(),
    (e: any) => e instanceof SolverError && e.code === "unreachable",
  );
});

test("a quote with a float amount or a broken batinAddress is refused", async () => {
  const bad1 = new SolverClient("https://solver.example", {
    fetch: mockFetch([{ status: 201, body: { quote: quoteJson({ amount: 10.5 }) } }]).fetchFn,
  });
  await assert.rejects(() => bad1.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 10_000_000n }), SolverError);

  const bad2 = new SolverClient("https://solver.example", {
    fetch: mockFetch([{ status: 201, body: { quote: quoteJson({ batinAddress: "batin1notarealaddress" }) } }]).fetchFn,
  });
  await assert.rejects(() => bad2.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 10_000_000n }), SolverError);
});

test("formatUsdcAmount and quote expiry use plain exact values", () => {
  assert.equal(formatUsdcAmount(0n), "0");
  assert.equal(formatUsdcAmount(1n), "0.000001");
  assert.equal(formatUsdcAmount(1_437_500_000n), "1,437.5");
  assert.equal(formatUsdcAmount(10_000_000n), "10");
  const q = { status: "quoted", expiresAt: new Date(Date.now() - 1000).toISOString() } as SolverQuote;
  assert.equal(isSolverQuoteExpired(q), true);
  assert.equal(isSolverQuoteExpired({ ...q, expiresAt: new Date(Date.now() + 60_000).toISOString() }), false);
  assert.equal(isSolverQuoteExpired({ ...q, status: "expired", expiresAt: "" }), true);
});

test("planClaimToAddress spends the link note into the solver address, zero change to self", () => {
  const me = deriveKeys(generateSeed());
  const link = newLink(1328n, "0x0000000000000000000000000000000000000001", ASSET_USDC, 10_000_000n);
  const plan = planClaimToAddress(me, link, 7, { ownerPub: solverKeys.ownerPub, viewPub: solverKeys.viewPub });
  assert.equal(plan.kind, "transfer");
  assert.equal(plan.tokenId, ASSET_USDC);
  assert.equal(plan.extAmount, 0n);
  assert.equal(plan.fee, 0n);
  assert.equal(plan.inputs[0].leafIndex, 7);
  assert.equal(plan.inputs[0].note.amount, 10_000_000n);
  const out0 = plan.outputs[0];
  assert.equal(out0.amount, 10_000_000n);
  assert.equal(out0.to.kind, "address");
  if (out0.to.kind === "address") assert.equal(out0.to.address.ownerPub, solverKeys.ownerPub);
  const out1 = plan.outputs[1];
  assert.equal(out1.amount, 0n);
  if (out1.to.kind === "address") assert.equal(out1.to.address.ownerPub, me.ownerPub);
});

test("claimLinkToSolver refuses SEI links, amount mismatches and expired quotes before touching the pool", async () => {
  const wallet: any = { chainId: 1328n, pool: "0x0000000000000000000000000000000000000001", sync: async () => { throw new Error("must not sync"); } };
  const submit = async () => { throw new Error("must not submit"); };
  const quote = {
    id: "q_1", status: "quoted", assetId: ASSET_USDC, chainId: 84532, destinationAddress: DEST,
    amount: 10_000_000n, fee: 100_000n, payoutAmount: 9_900_000n, batinAddress: BATIN_ADDR,
    expiresAt: new Date(Date.now() + 60_000).toISOString(), createdAt: "", payoutTxHash: null, explorerUrl: null, raw: {},
  } as SolverQuote;

  const seiLink = newLink(1328n, wallet.pool, 1n, 10_000_000n);
  await assert.rejects(() => claimLinkToSolver(wallet, seiLink, quote, submit),
    (e: any) => e instanceof SolverError && e.code === "unsupported_asset");

  // A cNGN link of the same numeric amount must not settle a USDC quote.
  const cngnLink = newLink(1328n, wallet.pool, 4n, 10_000_000n);
  await assert.rejects(() => claimLinkToSolver(wallet, cngnLink, quote, submit),
    (e: any) => e instanceof SolverError && e.code === "unsupported_asset");

  const usdcLink = newLink(1328n, wallet.pool, ASSET_USDC, 5_000_000n);
  await assert.rejects(() => claimLinkToSolver(wallet, usdcLink, quote, submit),
    (e: any) => e instanceof SolverError && e.code === "quote_amount_mismatch");

  const matching = newLink(1328n, wallet.pool, ASSET_USDC, 10_000_000n);
  const expired = { ...quote, expiresAt: new Date(Date.now() - 1000).toISOString() };
  await assert.rejects(() => claimLinkToSolver(wallet, matching, expired, submit),
    (e: any) => e instanceof SolverError && e.code === "quote_expired");
});

test("default fetch is called with the global receiver, like browsers require", async () => {
  // Browsers throw "Illegal invocation" when window.fetch is stored and
  // called as someone else's method; Node tolerates it. Simulate the
  // browser rule so this regression cannot hide in server tests again.
  const realFetch = globalThis.fetch;
  const browserLikeFetch = function (this: unknown) {
    if (this !== globalThis) throw new TypeError("Illegal invocation");
    return Promise.resolve({
      ok: true, status: 200,
      json: async () => ({ chains: [chainJson()] }),
    });
  };
  globalThis.fetch = browserLikeFetch as unknown as typeof fetch;
  try {
    const solver = new SolverClient("https://solver.example");
    const chains = await solver.listChains();
    assert.equal(chains.length, 1);
    assert.equal(chains[0].chainId, 84532);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("private-base quote: sends mode+batinAddress, parses batin destination and CCTP stages", async () => {
  const receiver = encodeAddress({ ownerPub: deriveKeys(generateSeed()).ownerPub, viewPub: deriveKeys(generateSeed()).viewPub });
  const { fetchFn, calls } = mockFetch([{
    body: { quote: quoteJson({
      mode: "private-base", destinationAddress: receiver, destinationBatinAddress: receiver,
      fee: "57240", payoutAmount: "9942760",
      cctp: { stage: "quoted", unshieldTxHash: null, burnTxHash: null, forwardTxHash: null, selfRelayed: false, depositId: null, feePaid: null },
    }) },
  }, {
    body: { quote: quoteJson({
      mode: "private-base", destinationAddress: receiver, destinationBatinAddress: receiver,
      status: "paid", fee: "57240", payoutAmount: "9942760", payoutTxHash: "0xabc",
      cctp: { stage: "approved", unshieldTxHash: "0x1", burnTxHash: "0x2", forwardTxHash: "0x3", selfRelayed: false, depositId: "7", feePaid: "57240" },
    }) },
  }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const q = await solver.createPrivateBaseQuote({ batinAddress: receiver, amount: 10_000_000n });
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.mode, "private-base");
  assert.equal(sent.batinAddress, receiver);
  assert.equal(sent.destinationAddress, undefined);
  assert.equal(q.mode, "private-base");
  assert.equal(q.destinationBatinAddress, receiver);
  assert.equal(q.cctp?.stage, "quoted");
  assert.equal(q.fee + q.payoutAmount, q.amount);
  const done = await solver.pollQuote(q.id, { sleep: async () => {} });
  assert.equal(done.status, "paid");
  assert.equal(done.cctp?.stage, "approved");
  assert.equal(done.cctp?.burnTxHash, "0x2");
  assert.equal(done.cctp?.feePaid, 57240n);
});

test("private-base quote rejects a bad batinAddress before any request; public parsing unchanged", async () => {
  const { fetchFn, calls } = mockFetch([{ body: { quote: quoteJson() } }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  await assert.rejects(() => solver.createPrivateBaseQuote({ batinAddress: "0x1111111111111111111111111111111111111111", amount: 1n }), TypeError);
  assert.equal(calls.length, 0);
  const q = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 10_000_000n });
  assert.equal(q.mode, "public");
  assert.equal(q.destinationBatinAddress, null);
  assert.equal(q.cctp, null);
});

test("listChains surfaces privateBaseAvailable", async () => {
  const { fetchFn } = mockFetch([{ body: { chains: [chainJson({ privateBaseAvailable: true })] } }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const [c] = await solver.listChains();
  assert.equal(c.privateBaseAvailable, true);
});

test("private-stellar quote: chainId 0, idempotency header, 7-dec payout + trust disclosure", async () => {
  const receiverKeys = deriveKeys(generateSeed());
  const receiver = encodeAddress(receiverKeys);
  const stellar = {
    stage: "quoted", poolId: "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5",
    relayer: "GDN2NMB3QIJARRLVVGDRYUCZ5T3PR6IWXJOAQHWFHFSLN3IUYD6NMRFE",
    cctpFee: "0", serviceFee: "0", maxFee: "0", payoutAmount7: "5000000",
    commitment0: "0x" + "11".repeat(32), commitment1: "0x" + "22".repeat(32),
    txs: { unshield: null, burn: null, mint: null, cctpShield: null, aspApprove: null },
    depositId: null, feeExecuted: null,
  };
  const { fetchFn, calls } = mockFetch([{
    body: { quote: quoteJson({
      mode: "private-stellar", chainId: 0, destinationAddress: receiver,
      destinationBatinAddress: receiver, amount: "500000", fee: "0",
      payoutAmount: "500000", payoutAmount7: "5000000",
      commitment0: stellar.commitment0, stellar,
      trustDisclosure: "Testnet only, unaudited. This is NOT trustless: ...",
      explorerUrl: null,
    }) },
  }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const q = await solver.createPrivateStellarQuote({
    batinAddress: receiver, amount: 500_000n, idempotencyKey: "k-stellar-1",
  });
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.mode, "private-stellar");
  assert.equal(sent.chainId, 0);
  assert.equal(sent.batinAddress, receiver);
  assert.equal(calls[0].init.headers["idempotency-key"], "k-stellar-1");
  assert.equal(q.mode, "private-stellar");
  assert.equal(q.payoutAmount7, 5_000_000n);
  assert.equal(q.commitment0, stellar.commitment0);
  assert.equal(q.stellar?.stage, "quoted");
  assert.ok(q.trustDisclosure?.includes("NOT trustless"));
  await assert.rejects(
    () => solver.createPrivateStellarQuote({ batinAddress: DEST, amount: 1n }),
    TypeError,
  );
});

test("Celo Sepolia chain + deployment constants", () => {
  assert.equal(CELO_SEPOLIA.id, 11142220);
  assert.equal(CELO_SEPOLIA.nativeCurrency.symbol, "CELO");
  assert.equal(CELO_SEPOLIA.rpcUrls.default.http[0], "https://forno.celo-sepolia.celo-testnet.org");
  assert.equal(CELO_SEPOLIA.blockExplorers?.default.url, "https://celo-sepolia.blockscout.com");
  assert.equal(CELO_SEPOLIA_DEPLOYMENT.chainId, 11142220n);
  assert.equal(CELO_SEPOLIA_DEPLOYMENT.pool, "0xcDDFf1160357Ae8980364844A2a90bD7e875843c");
  assert.equal(CELO_SEPOLIA_DEPLOYMENT.usdc, "0x01C5C0122039549AD1493B8220cABEdD739BC44E");
  assert.equal(CELO_SEPOLIA_DEPLOYMENT.deployBlock, 44837591n, "depth-27 pool redeployed 2026-12-24");
});

test("private-celo quote: chainId 11142220, mode+batinAddress, celo leg state", async () => {
  const receiverKeys = deriveKeys(generateSeed());
  const receiver = encodeAddress(receiverKeys);
  const { fetchFn, calls } = mockFetch([{
    body: { quote: quoteJson({
      mode: "private-celo", chainId: 11142220, destinationAddress: receiver,
      destinationBatinAddress: receiver, amount: "2000000", fee: "0",
      payoutAmount: "2000000",
      celo: { stage: "quoted", depositId: null, txs: { mint: null, shield: null, aspApprove: null } },
      trustDisclosure: "Testnet only, unaudited. This Celo Sepolia route pays real Celo Sepolia testnet USDC...",
      explorerUrl: "https://celo-sepolia.blockscout.com",
    }) },
  }, {
    body: { chains: [chainJson({
      chainId: 11142220, name: "Celo Sepolia Testnet", asset: "USDC",
      usdcAddress: "0x01C5C0122039549AD1493B8220cABEdD739BC44E",
      explorerUrl: "https://celo-sepolia.blockscout.com",
      enabled: false, available: false, privateCeloAvailable: true,
    })] },
  }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  const q = await solver.createPrivateCeloQuote({ batinAddress: receiver, amount: 2_000_000n });
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.mode, "private-celo");
  assert.equal(sent.chainId, 11142220);
  assert.equal(sent.batinAddress, receiver);
  assert.equal(sent.destinationAddress, undefined);
  assert.equal(q.mode, "private-celo");
  assert.equal(q.chainId, 11142220);
  assert.equal(q.destinationBatinAddress, receiver);
  assert.equal(q.celo?.stage, "quoted");
  assert.equal(q.fee + q.payoutAmount, q.amount);
  assert.ok(q.trustDisclosure?.includes("real Celo Sepolia testnet USDC"));
  const chains = await solver.listChains();
  assert.equal(chains[0].privateCeloAvailable, true);
  assert.deepEqual(privateCeloChains(chains).map((c) => c.chainId), [11142220]);
  await assert.rejects(
    () => solver.createPrivateCeloQuote({ batinAddress: DEST, amount: 1n }),
    TypeError,
  );
});

test("quote assetId: parsed when present, mismatch and unknown refused", async () => {
  // Solver returns a cNGN-denominated quote for a USDC request: refused.
  const { fetchFn } = mockFetch([{ status: 201, body: { quote: quoteJson({ assetId: 4 }) } }]);
  const solver = new SolverClient("https://solver.example", { fetch: fetchFn });
  await assert.rejects(
    () => solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: 10_000_000n }),
    (e: any) => e instanceof SolverError && e.code === "bad_response",
  );
  // Matching assetId round-trips and is sent explicitly.
  const ok = mockFetch([{ status: 201, body: { quote: quoteJson({ assetId: 4 }) } }]);
  const solver2 = new SolverClient("https://solver.example", { fetch: ok.fetchFn });
  const q = await solver2.createQuote({ chainId: 84532, assetId: 4n, destinationAddress: DEST, amount: 10_000_000n });
  assert.equal(q.assetId, 4n);
  assert.equal(JSON.parse(ok.calls[0].init.body).assetId, 4);
  // Unknown assetId in a quote is a bad response, never folded into USDC.
  const bogus = mockFetch([{ body: { quote: quoteJson({ assetId: 9 }) } }]);
  const solver3 = new SolverClient("https://solver.example", { fetch: bogus.fetchFn });
  await assert.rejects(() => solver3.getQuote("q_123"), (e: any) => e instanceof SolverError && e.code === "bad_response");
  // Bad assetId in the request never reaches the solver.
  const none = mockFetch([]);
  const solver4 = new SolverClient("https://solver.example", { fetch: none.fetchFn });
  await assert.rejects(
    () => solver4.createQuote({ chainId: 84532, assetId: 1n, destinationAddress: DEST, amount: 1n }),
    TypeError,
  );
  assert.equal(none.calls.length, 0);
});

test("quote terms are validated client-side: fee+payout, expiry, 7-dec payout", async () => {
  const ask = (over: Record<string, unknown>) => {
    const { fetchFn } = mockFetch([{ body: { quote: quoteJson(over) } }]);
    return new SolverClient("https://solver.example", { fetch: fetchFn })
      .createQuote({ chainId: 84532, destinationAddress: DEST, amount: 10_000_000n });
  };
  await assert.rejects(ask({ payoutAmount: "1" }), /does not understand/); // fee+payout != amount
  await assert.rejects(ask({ fee: "10000000", payoutAmount: "0" }), /does not understand/); // zero payout
  await assert.rejects(ask({ expiresAt: "soon" }), /does not understand/);
  await assert.rejects(ask({ payoutAmount7: "99000001" }), /does not understand/); // != payout*10
  // Substituted quote: different amount / chain / destination than requested.
  await assert.rejects(ask({ amount: "20000000", fee: "0", payoutAmount: "20000000" }), /does not understand/);
  await assert.rejects(ask({ chainId: 1 }), /does not understand/);
  await assert.rejects(ask({ destinationAddress: "0x2222222222222222222222222222222222222222" }), /does not understand/);
});
