// Private-Celo solver tests: quote terms (fee 0, real-USDC disclosure, no
// public inventory), validation, full mock flow to paid, reconciliation
// parking on shield-intent crash. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../../sdk/src/keys.ts";
import { Solver, publicQuote } from "../src/solver.ts";
import { MockPayoutAdapter } from "../src/payout.ts";
import { MockSeiWatcher } from "../src/seiWatcher.ts";
import { MockPrivateCeloAdapter, PrivateCeloExecutor, CELO_TRUST_DISCLOSURE } from "../src/privateCelo.ts";
import { makeConfig, waitForStatus } from "./helpers.ts";
import type { PrivateCeloAdapter, Quote } from "../src/types.ts";

const RECEIVER = encodeAddress(deriveKeys(generateSeed()));

function makeSolver(adapter: PrivateCeloAdapter | null) {
  const config = makeConfig();
  const watcher = new MockSeiWatcher();
  const solver = new Solver({
    config, payoutAdapter: new MockPayoutAdapter(), seiWatcher: watcher,
    privateCeloAdapter: adapter,
  });
  return { solver, watcher };
}

test("private-celo quote: fee 0, real-USDC disclosure, chain flag, no public inventory", async () => {
  const { solver } = makeSolver(new MockPrivateCeloAdapter());
  const before = solver.ledger.inventoryFor(11142220);
  const quote = await solver.createQuote({
    chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER,
  });
  assert.equal(quote.mode, "private-celo");
  assert.equal(String(quote.fee), "0");
  assert.equal(String(quote.payoutAmount), "2000000");
  assert.equal(quote.destinationAddress, RECEIVER);
  assert.equal(quote.trustDisclosure, CELO_TRUST_DISCLOSURE);
  assert.match(quote.trustDisclosure!, /real Celo Sepolia testnet USDC/);
  assert.doesNotMatch(quote.trustDisclosure!, /MockUSDC/);
  // H4: the quote now durably reserves Celo inventory (was unreserved).
  const inv = solver.ledger.inventoryFor(11142220);
  assert.equal(inv.reserved, "2000000");
  assert.equal(BigInt(inv.available) + BigInt(inv.reserved), BigInt(inv.onChain!));
  assert.notDeepEqual(inv, before);
  const pub = publicQuote(quote) as any;
  assert.equal(pub.mode, "private-celo");
  assert.equal(pub.celo.stage, "quoted");
  const chain = solver.listChains().find((c) => c.chainId === 11142220)!;
  assert.equal(chain.privateCeloAvailable, true);
  assert.equal(chain.enabled, false, "public Celo payout stays disabled");
  assert.equal(chain.name, "Celo Sepolia Testnet");
  assert.equal(chain.asset, "USDC");
  assert.equal(chain.usdcAddress, "0x01C5C0122039549AD1493B8220cABEdD739BC44E");
  assert.equal(chain.explorerUrl, "https://celo-sepolia.blockscout.com");
  const info = new MockPrivateCeloAdapter().info();
  assert.equal(info.privateCeloAvailable, true);
  assert.equal(info.network, "celo-sepolia");
});

test("private-celo validation: disabled, wrong chain, bad address", async () => {
  const off = makeSolver(null).solver;
  await assert.rejects(
    off.createQuote({ chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER }),
    /not enabled/,
  );
  const { solver } = makeSolver(new MockPrivateCeloAdapter());
  await assert.rejects(
    solver.createQuote({ chainId: 84532, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER }),
    /only available on Celo Sepolia/,
  );
  await assert.rejects(
    solver.createQuote({ chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: "batin1garbage" }),
    /batin1/,
  );
  const chain = off.listChains().find((c) => c.chainId === 11142220)!;
  assert.equal(chain.privateCeloAvailable, false);
});

test("private-celo full flow: claim seen -> shielded -> paid", async () => {
  const { solver, watcher } = makeSolver(new MockPrivateCeloAdapter());
  const quote = await solver.createQuote({
    chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER,
  });
  watcher.simulateClaim(quote);
  const done = await waitForStatus(solver, quote.id, "paid");
  assert.equal(done.celo?.stage, "approved");
  assert.ok(done.celo?.txs.shield);
  assert.ok(done.payoutTxHash);
});

test("private-celo crash after shield intent parks, never blind-retries", async () => {
  const crashing: PrivateCeloAdapter = {
    inventoryBalance: async () => 10_000_000_000n,
    quoteFee: async () => ({ fee: "0", payoutAmount: "2000000", trustDisclosure: CELO_TRUST_DISCLOSURE }),
    execute: async (_q: Quote, onStage) => {
      onStage({ stage: "shielding", intent: { stage: "shielding", at: new Date().toISOString() } });
      throw new Error("process died mid-shield");
    },
  };
  const { solver, watcher } = makeSolver(crashing);
  const quote = await solver.createQuote({
    chainId: 11142220, amount: "2000000", mode: "private-celo", batinAddress: RECEIVER,
  });
  watcher.simulateClaim(quote);
  const done = await waitForStatus(solver, quote.id, "needs_reconciliation" as never).catch(() => null);
  const q = solver.getQuote(quote.id)!;
  assert.ok(q.needsReconciliation || done, "quote parked for reconciliation");
  assert.notEqual(q.status, "paid");
});

// Real-USDC inventory: no mint top-up exists, so an underfunded solver
// must refuse at quote time and park (not silently fail) at payout time.
// Injected public client: balanceOf reads only, no network.
function executorWithBalance(balance: bigint) {
  return new PrivateCeloExecutor({
    seed: new Uint8Array(32).fill(9),
    // Hardhat account #0 — a public test key, never use for real funds.
    evmPrivateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    prover: {} as never,
    publicClient: {
      readContract: async (req: any) => {
        assert.equal(req.address, "0x01C5C0122039549AD1493B8220cABEdD739BC44E");
        assert.equal(req.functionName, "balanceOf");
        return balance;
      },
    } as never,
  });
}

test("private-celo quoteFee refuses when solver USDC inventory is short", async () => {
  const short = executorWithBalance(1_999_999n);
  await assert.rejects(
    short.quoteFee({ receiverBatinAddress: RECEIVER, amountIn: "2000000" }),
    (e: any) => e.code === "INSUFFICIENT_INVENTORY" && e.httpStatus === 503,
  );
  const exact = executorWithBalance(2_000_000n);
  const priced = await exact.quoteFee({ receiverBatinAddress: RECEIVER, amountIn: "2000000" });
  assert.equal(priced.fee, "0");
  assert.equal(priced.payoutAmount, "2000000");
  assert.doesNotMatch(priced.trustDisclosure, /MockUSDC/);
  const info = exact.info();
  assert.equal(info.asset, "USDC");
  assert.equal(info.usdc, "0x01C5C0122039549AD1493B8220cABEdD739BC44E");
  assert.equal(info.pool, "0xcDDFf1160357Ae8980364844A2a90bD7e875843c");
});

test("private-celo execute with short inventory parks for reconciliation, never mints", async () => {
  const short = executorWithBalance(0n);
  const stages: unknown[] = [];
  await assert.rejects(
    short.execute(
      { payoutAmount: "2000000", destinationAddress: RECEIVER, celo: null } as never,
      (patch) => { stages.push(patch); },
    ),
    (e: any) => /inventory insufficient/.test(e.message)
      && /manual reconciliation/.test(e.message)
      && e.definiteFailure !== true, // parks in needsReconciliation, not failed
  );
  assert.deepEqual(stages, [], "no mint/shield stage was attempted");
});
