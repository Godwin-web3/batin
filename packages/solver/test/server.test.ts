import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createSolverServer, buildSolver } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";
import { loadEvmPrivateKey, createViemSigner } from "../src/evmSigner.ts";
import { DEST } from "./helpers.ts";

async function startTestServer(envOverrides: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-solver-http-"));
  const config = loadConfig({
    DEMO_MODE: "1",
    SOLVER_HMAC_SECRET: "test-secret-not-for-production",
    LEDGER_PATH: path.join(dir, "ledger.json"),
    PORT: "0",
    WORKER_INTERVAL_MS: "0",
    ...envOverrides,
  });
  const solver = await buildSolver(config);
  const server = createSolverServer({ config, solver });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, server, solver, config };
}

async function jsonFetch(
  base: string,
  route: string,
  options?: RequestInit,
): Promise<{ status: number; body: any }> {
  const res = await fetch(base + route, options);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

test("HTTP demo flow: health, chains, quote, confirm, paid", async (t) => {
  const { base, server } = await startTestServer();
  t.after(() => server.close());

  const health = await jsonFetch(base, "/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.demoMode, true);
  assert.deepEqual(health.body.chainsAvailable, [84532]);

  const chains = await jsonFetch(base, "/chains");
  assert.equal(chains.status, 200);
  const baseChain = chains.body.chains.find((c: any) => c.chainId === 84532);
  assert.equal(baseChain.available, true);
  assert.equal(baseChain.demoInventory, true);
  assert.equal(baseChain.asset, "USDC");
  assert.equal(baseChain.usdcAddress, "0x036CbD53842c5426634e7929541eC2318f3dCF7e");
  assert.equal(baseChain.explorerUrl, "https://sepolia.basescan.org");
  assert.equal(typeof baseChain.inventoryAvailable, "string");
  assert.equal(typeof baseChain.inventoryReserved, "string");
  assert.equal(chains.body.chains.filter((c: any) => c.available).length, 1);

  const created = await jsonFetch(base, "/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 84532, destinationAddress: DEST, amount: "25000000" }),
  });
  assert.equal(created.status, 201);
  const quote = created.body.quote;
  assert.equal(quote.status, "quoted");
  assert.equal(quote.chainId, 84532);
  assert.equal(quote.destinationAddress, DEST);
  assert.equal(quote.amount, "25000000");
  assert.equal(quote.fee, "125000"); // 0.5% of 25 USDC
  assert.equal(quote.payoutAmount, "24875000");
  assert.equal(quote.batinAddress, quote.batinReceivingAddress);
  assert.ok(quote.expiresAt > quote.createdAt);
  assert.equal(quote.payoutTxHash, null);
  assert.equal(quote.explorerUrl, "https://sepolia.basescan.org");
  assert.equal(quote.payoutTxUrl, null);
  assert.equal(quote.viewKeyRef, undefined, "internal fields are not exposed");

  const confirmed = await jsonFetch(base, `/quotes/${quote.id}/confirm-claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ signature: quote.signature }),
  });
  assert.equal(confirmed.status, 200);

  let final: any = null;
  for (let i = 0; i < 100; i++) {
    const polled = await jsonFetch(base, `/quotes/${quote.id}`);
    final = polled.body.quote;
    if (final.status === "paid") break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(final.status, "paid");
  assert.match(final.payoutTxHash, /^0x[0-9a-f]{64}$/);
  assert.equal(final.payoutTxUrl, `https://sepolia.basescan.org/tx/${final.payoutTxHash}`);
});

test("HTTP errors: bad quote input, unknown quote, unknown route", async (t) => {
  const { base, server } = await startTestServer();
  t.after(() => server.close());

  const bad = await jsonFetch(base, "/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 84532, destinationAddress: "nope", amount: "25000000" }),
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, "BAD_ADDRESS");

  const missing = await jsonFetch(base, "/quotes/00000000-0000-4000-8000-000000000000");
  assert.equal(missing.status, 404);

  const noRoute = await jsonFetch(base, "/nope");
  assert.equal(noRoute.status, 404);
});

test("confirm-claim is refused outside demo mode", async (t) => {
  const { base, server } = await startTestServer({
    DEMO_MODE: "0",
    PAYOUT_MODE: "mock",
    SEI_WATCHER: "mock",
    INVENTORY_84532: "10000000000",
  });
  t.after(() => server.close());

  const created = await jsonFetch(base, "/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: 84532, destinationAddress: DEST, amount: "25000000" }),
  });
  assert.equal(created.status, 201);

  const confirmed = await jsonFetch(base, `/quotes/${created.body.quote.id}/confirm-claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(confirmed.status, 403);
  assert.equal(confirmed.body.error.code, "DEMO_DISABLED");
});

test("quote creation is rate limited per IP", async (t) => {
  const { base, server } = await startTestServer({ RATE_LIMIT_PER_MINUTE: "2" });
  t.after(() => server.close());

  const attempt = () =>
    jsonFetch(base, "/quotes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chainId: 84532, destinationAddress: DEST, amount: "25000000" }),
    });
  assert.equal((await attempt()).status, 201);
  assert.equal((await attempt()).status, 201);
  const third = await attempt();
  assert.equal(third.status, 429);
  assert.equal(third.body.error.code, "RATE_LIMITED");
});

test("buildSolver refuses demo mode with real payouts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-solver-guard-"));
  const config = loadConfig({
    DEMO_MODE: "1",
    PAYOUT_MODE: "evm",
    SOLVER_HMAC_SECRET: "test-secret-not-for-production",
    LEDGER_PATH: path.join(dir, "ledger.json"),
  });
  await assert.rejects(buildSolver(config), /DEMO_MODE with PAYOUT_MODE=evm is refused/);
});

test("buildSolver fails fast when the real watcher has no seed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-solver-guard-"));
  const config = loadConfig({
    DEMO_MODE: "0",
    PAYOUT_MODE: "mock",
    SEI_WATCHER: "sdk",
    SOLVER_HMAC_SECRET: "test-secret-not-for-production",
    LEDGER_PATH: path.join(dir, "ledger.json"),
    INVENTORY_84532: "10000000000",
  });
  await assert.rejects(buildSolver(config), /SOLVER_SEED_HEX or SOLVER_SEED_FILE/);
});

test("buildSolver fails fast when evm payout has no key", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-solver-guard-"));
  const config = loadConfig({
    DEMO_MODE: "0",
    PAYOUT_MODE: "evm",
    SEI_WATCHER: "mock",
    SOLVER_HMAC_SECRET: "test-secret-not-for-production",
    LEDGER_PATH: path.join(dir, "ledger.json"),
    INVENTORY_84532: "10000000000",
  });
  await assert.rejects(buildSolver(config), /SOLVER_EVM_PRIVATE_KEY or SOLVER_EVM_KEY_FILE/);
});

test("evm signer: key loading and address derivation (well-known test key)", () => {
  // Hardhat account #0 — a public test key, never use for real funds.
  const testKey = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  assert.equal(loadEvmPrivateKey({ evmPrivateKey: testKey, evmKeyFile: null }), testKey);
  assert.equal(
    loadEvmPrivateKey({ evmPrivateKey: testKey.slice(2), evmKeyFile: null }),
    testKey,
  );
  assert.throws(
    () => loadEvmPrivateKey({ evmPrivateKey: null, evmKeyFile: null }),
    /SOLVER_EVM_PRIVATE_KEY/,
  );
  assert.throws(
    () => loadEvmPrivateKey({ evmPrivateKey: "0x1234", evmKeyFile: null }),
    /32 bytes of hex/,
  );
  const signer = createViemSigner({
    privateKey: testKey as `0x${string}`,
    rpcUrls: { 84532: "http://127.0.0.1:9/unused" },
  });
  assert.equal(signer.address, "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
});
