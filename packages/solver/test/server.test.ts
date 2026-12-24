import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createSolverServer, buildSolver, buildElysiumRelay, buildCeloRelay, buildRobinhoodRelay } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";
import { loadEvmPrivateKey, createViemSigner } from "../src/evmSigner.ts";
import { BaseRelay, ELYSIUM_POOL, elysiumChain, CELO_POOL, celoChain, ROBINHOOD_POOL, ROBINHOOD_MOCK_USDG, robinhoodChain } from "../src/baseRelay.ts";
import type { ApproveOptions } from "../src/aspApprove.ts";
import type { Hex } from "viem";
import { DEST } from "./helpers.ts";

// Hardhat account #0 — a public test key, never use for real funds.
const TEST_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const TEST_ADDR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const C0 = "0x" + "11".repeat(32);
const C1 = "0x" + "22".repeat(32);

async function startTestServer(
  envOverrides: Record<string, string> = {},
  relays: { baseRelay?: BaseRelay | null; elysiumRelay?: BaseRelay | null; celoRelay?: BaseRelay | null; robinhoodRelay?: BaseRelay | null } = {},
) {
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
  const server = createSolverServer({ config, solver, ...relays });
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
  await assert.rejects(buildSolver(config), /SOLVER_PAYOUT_KEY_FILE/);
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
    /SOLVER_PAYOUT_KEY_FILE/,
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

function fakeRelay(over: Record<string, unknown> = {}): BaseRelay {
  return new BaseRelay({
    evmPrivateKey: TEST_KEY,
    approveDeposits: async (opts: ApproveOptions) => {
      const id = opts.items[0].id;
      if (id === 8n) throw new Error("AlreadyApproved: deposit 8 is already approved");
      if (id !== 7n) throw new Error(`NotPending: deposit ${id} does not exist`);
      return ("0x" + "ab".repeat(32)) as Hex;
    },
    ...over,
  } as any);
}

function postJson(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

test("relay routes answer 503 and health flags are false without relays", async (t) => {
  const { base, server } = await startTestServer();
  t.after(() => server.close());

  const health = await jsonFetch(base, "/health");
  assert.equal(health.body.baseRelayAvailable, false);
  assert.equal(health.body.baseSendAvailable, false);
  assert.equal(health.body.elysiumRelayAvailable, false);
  assert.equal(health.body.elysiumSendAvailable, false);
  assert.equal(health.body.celoRelayAvailable, false);
  assert.equal(health.body.celoSendAvailable, false);
  assert.equal(health.body.robinhoodRelayAvailable, false);
  assert.equal(health.body.robinhoodSendAvailable, false);
  assert.equal(health.body.privateCeloAvailable, false);
  assert.equal(health.body.celo, null);

  for (const [route, init, code] of [
    ["/base-relay/info", undefined, "BASE_RELAY_DISABLED"],
    ["/base-relay/transact", postJson({}), "BASE_RELAY_DISABLED"],
    ["/base-relay/approve", postJson({ id: "7", commitments: [C0, C1] }), "BASE_RELAY_DISABLED"],
    ["/elysium-relay/info", undefined, "ELYSIUM_RELAY_DISABLED"],
    ["/elysium-relay/transact", postJson({}), "ELYSIUM_RELAY_DISABLED"],
    ["/elysium-relay/approve", postJson({ id: "7", commitments: [C0, C1] }), "ELYSIUM_RELAY_DISABLED"],
    ["/celo-relay/info", undefined, "CELO_RELAY_DISABLED"],
    ["/celo-relay/transact", postJson({}), "CELO_RELAY_DISABLED"],
    ["/celo-relay/approve", postJson({ id: "7", commitments: [C0, C1] }), "CELO_RELAY_DISABLED"],
    ["/celo-relay/gas", postJson({ address: DEST }), "CELO_RELAY_DISABLED"],
    ["/robinhood-relay/info", undefined, "ROBINHOOD_RELAY_DISABLED"],
    ["/robinhood-relay/transact", postJson({}), "ROBINHOOD_RELAY_DISABLED"],
    ["/robinhood-relay/approve", postJson({ id: "7", commitments: [C0, C1] }), "ROBINHOOD_RELAY_DISABLED"],
    ["/robinhood-relay/gas", postJson({ address: DEST }), "ROBINHOOD_RELAY_DISABLED"],
  ] as const) {
    const r = await jsonFetch(base, route, init);
    assert.equal(r.status, 503, route);
    assert.equal(r.body.error.code, code, route);
  }
});

test("base + elysium relay HTTP: info, approve, idempotent approve, gate errors", async (t) => {
  const { base, server } = await startTestServer({}, {
    baseRelay: fakeRelay(),
    elysiumRelay: fakeRelay({ chain: elysiumChain, pool: ELYSIUM_POOL, label: "Elysium testnet" }),
  });
  t.after(() => server.close());

  const health = await jsonFetch(base, "/health");
  assert.equal(health.body.baseRelayAvailable, true);
  assert.equal(health.body.baseSendAvailable, true);
  assert.equal(health.body.elysiumRelayAvailable, true);
  assert.equal(health.body.elysiumSendAvailable, true);

  const info = await jsonFetch(base, "/base-relay/info");
  assert.equal(info.status, 200);
  assert.equal(info.body.relayer, TEST_ADDR);
  assert.equal(info.body.chainId, 84532);
  assert.equal(info.body.pool, "0xCbdDF68bb92B75e094533de26b0e287b9fB435BF");
  assert.equal(info.body.fee, "0");
  assert.equal(info.body.capabilities.privateSend, true);
  assert.equal(info.body.capabilities.unshield, true);
  assert.equal(info.body.capabilities.aspApprove, false); // gen-3 instant shield
  assert.equal(info.body.capabilities.shield, false);

  // Gen-3 Base pool shields instantly: approve is an idempotent no-op.
  const approved = await jsonFetch(base, "/base-relay/approve", postJson({ id: "7", commitments: [C0, C1] }));
  assert.equal(approved.status, 200);
  assert.deepEqual(approved.body, { hash: null, alreadyApproved: true, id: "7", instantShield: true, aspRequired: false });

  const elyInfo = await jsonFetch(base, "/elysium-relay/info");
  assert.equal(elyInfo.status, 200);
  assert.equal(elyInfo.body.chainId, 99801);
  assert.equal(elyInfo.body.pool, "0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e");
  assert.equal(elyInfo.body.capabilities.privateSend, true);

  const elyApproved = await jsonFetch(base, "/elysium-relay/approve", postJson({ id: "7", commitments: [C0, C1] }));
  assert.equal(elyApproved.status, 200);
  assert.equal(elyApproved.body.alreadyApproved, true);
  assert.equal(elyApproved.body.instantShield, true);
});

test("base-relay transact gate rejects shields and junk before any RPC", async (t) => {
  const { base, server } = await startTestServer({}, { baseRelay: fakeRelay() });
  t.after(() => server.close());

  const junk = await jsonFetch(base, "/base-relay/transact", postJson({}));
  assert.equal(junk.status, 422);
  assert.equal(junk.body.error.code, "BAD_TX");

  const proved = (extAmount: string, recipient: string, publicAssetId = "2") => ({
    kind: "shield",
    proof: { a: ["1", "2"], b: [["1", "2"], ["3", "4"]], c: ["1", "2"] },
    publicSignals: ["1"], nullifiers: ["1", "2"], commitments: ["1", "2"],
    extAmount, fee: "0", publicAssetId,
    ext: {
      recipient, relayer: TEST_ADDR,
      encryptedOutput0Hex: "0x00", encryptedOutput1Hex: "0x00",
    },
    proveMs: 0,
  });
  const shield = await jsonFetch(
    base, "/base-relay/transact",
    postJson(proved("500000", "0x0000000000000000000000000000000000000000")),
  );
  assert.equal(shield.status, 422);
  assert.equal(shield.body.error.code, "SHIELD_NOT_SPONSORED");

  const sendToPublic = await jsonFetch(
    base, "/base-relay/transact",
    postJson(proved("0", "0x1111111111111111111111111111111111111111", "0")),
  );
  assert.equal(sendToPublic.status, 422);
  assert.equal(sendToPublic.body.error.code, "BAD_RECIPIENT");
});

test("base-relay approve is rate limited like transact", async (t) => {
  const { base, server } = await startTestServer(
    { RATE_LIMIT_PER_MINUTE: "1" },
    { baseRelay: fakeRelay() },
  );
  t.after(() => server.close());

  const first = await jsonFetch(base, "/base-relay/approve", postJson({ id: "7", commitments: [C0, C1] }));
  assert.equal(first.status, 200);
  const second = await jsonFetch(base, "/base-relay/approve", postJson({ id: "7", commitments: [C0, C1] }));
  assert.equal(second.status, 429);
  assert.equal(second.body.error.code, "RATE_LIMITED");
});

test("elysium relay enablement: ELYSIUM_RELAY=1 only, never in demo mode", () => {
  const off = loadConfig({ SOLVER_HMAC_SECRET: "x" });
  assert.equal(off.elysiumRelayEnabled, false);
  assert.equal(buildElysiumRelay(off), null);

  const demo = loadConfig({ DEMO_MODE: "1", ELYSIUM_RELAY: "1", SOLVER_EVM_PRIVATE_KEY: TEST_KEY });
  assert.equal(demo.elysiumRelayEnabled, true);
  assert.equal(buildElysiumRelay(demo), null);

  const on = loadConfig({ ELYSIUM_RELAY: "1", SOLVER_EVM_PRIVATE_KEY: TEST_KEY });
  assert.equal(on.elysiumRpcUrl, "https://testnet-rpc.elysium.kinetiq.xyz");
  const relay = buildElysiumRelay(on);
  assert.ok(relay);
  assert.equal(relay.info().chainId, 99801);
  assert.equal(relay.info().pool, "0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e");
  assert.equal(relay.info().relayer, TEST_ADDR);

  const noKey = loadConfig({ ELYSIUM_RELAY: "1" });
  assert.throws(() => buildElysiumRelay(noKey), /SOLVER_RELAY_KEY_FILE/);
});

test("celo relay HTTP: info + approve pinned to Celo Sepolia; health/chains flags", async (t) => {
  const { base, server } = await startTestServer({ PRIVATE_CELO: "1" }, {
    celoRelay: fakeRelay({ chain: celoChain, pool: CELO_POOL, label: "Celo Sepolia testnet", generation: 3 }),
  });
  t.after(() => server.close());

  const health = await jsonFetch(base, "/health");
  assert.equal(health.body.celoRelayAvailable, true);
  assert.equal(health.body.celoSendAvailable, true);
  assert.equal(health.body.privateCeloAvailable, true);
  assert.equal(health.body.celo.network, "celo-sepolia");

  const chains = await jsonFetch(base, "/chains");
  const celo = chains.body.chains.find((c: any) => c.chainId === 11142220);
  assert.equal(celo.name, "Celo Sepolia Testnet");
  assert.equal(celo.asset, "USDC");
  assert.equal(celo.enabled, false, "public Celo payout stays disabled");
  assert.equal(celo.privateCeloAvailable, true);
  assert.equal(chains.body.celo.network, "celo-sepolia");

  const info = await jsonFetch(base, "/celo-relay/info");
  assert.equal(info.status, 200);
  assert.equal(info.body.chainId, 11142220);
  assert.equal(info.body.pool, "0xcDDFf1160357Ae8980364844A2a90bD7e875843c");
  assert.equal(info.body.label, "Celo Sepolia testnet");
  assert.equal(info.body.capabilities.privateSend, true);
  assert.equal(info.body.capabilities.shield, false);

  assert.equal(info.body.capabilities.aspApprove, false); // gen-3 instant shield
  const approved = await jsonFetch(base, "/celo-relay/approve", postJson({ id: "7", commitments: [C0, C1] }));
  assert.equal(approved.status, 200);
  assert.equal(approved.body.alreadyApproved, true); // gen-3: idempotent no-op
});

test("celo relay enablement: CELO_RELAY=1 only, never in demo mode", () => {
  const off = loadConfig({ SOLVER_HMAC_SECRET: "x" });
  assert.equal(off.celoRelayEnabled, false);
  assert.equal(off.privateCeloEnabled, false);
  assert.equal(off.celoRpcUrl, "https://forno.celo-sepolia.celo-testnet.org");
  assert.equal(buildCeloRelay(off), null);

  const demo = loadConfig({ DEMO_MODE: "1", CELO_RELAY: "1", SOLVER_EVM_PRIVATE_KEY: TEST_KEY });
  assert.equal(demo.celoRelayEnabled, true);
  assert.equal(buildCeloRelay(demo), null);

  const on = loadConfig({ CELO_RELAY: "1", PRIVATE_CELO: "1", SOLVER_EVM_PRIVATE_KEY: TEST_KEY });
  assert.equal(on.privateCeloEnabled, true);
  const relay = buildCeloRelay(on);
  assert.ok(relay);
  assert.equal(relay.info().chainId, 11142220);
  assert.equal(relay.info().pool, "0xcDDFf1160357Ae8980364844A2a90bD7e875843c");
  assert.equal(relay.info().relayer, TEST_ADDR);

  const noKey = loadConfig({ CELO_RELAY: "1" });
  assert.throws(() => buildCeloRelay(noKey), /SOLVER_RELAY_KEY_FILE/);
});

test("robinhood relay HTTP: info + approve instant/no-ASP; health flags", async (t) => {
  const { base, server } = await startTestServer({}, {
    robinhoodRelay: fakeRelay({
      chain: robinhoodChain, pool: ROBINHOOD_POOL, label: "Robinhood Chain testnet",
      generation: 3, token: ROBINHOOD_MOCK_USDG, publicAssetId: 3, assetLabel: "MockUSDG",
    }),
  });
  t.after(() => server.close());
  const health = await jsonFetch(base, "/health");
  assert.equal(health.body.robinhoodRelayAvailable, true);
  assert.equal(health.body.robinhoodSendAvailable, true);
  const info = await jsonFetch(base, "/robinhood-relay/info");
  assert.equal(info.status, 200);
  assert.equal(info.body.chainId, 46630);
  assert.equal(info.body.pool, "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca");
  assert.equal(info.body.publicAssetId, 3);
  assert.equal(info.body.token, "0x6A57A748771f2d499E4B499B51075feB382218A2");
  assert.equal(info.body.instantShield, true);
  assert.equal(info.body.capabilities.aspApprove, false);
  assert.equal(info.body.capabilities.depositGas, true);
  const approved = await jsonFetch(base, "/robinhood-relay/approve", postJson({ id: "7", commitments: [C0, C1] }));
  assert.equal(approved.status, 200);
  assert.deepEqual(approved.body, { hash: null, alreadyApproved: true, id: "7", instantShield: true, aspRequired: false });
  // Transact gate rejects junk before any RPC.
  const junk = await jsonFetch(base, "/robinhood-relay/transact", postJson({}));
  assert.equal(junk.status, 422);
  // Gas validates the address before any RPC.
  const gas = await jsonFetch(base, "/robinhood-relay/gas", postJson({ address: "nope" }));
  assert.equal(gas.status, 422);
  assert.equal(gas.body.error.code, "BAD_ADDRESS");
});

test("robinhood relay enablement: ROBINHOOD_RELAY=1 only, never in demo mode", () => {
  const off = loadConfig({ SOLVER_HMAC_SECRET: "x" });
  assert.equal(off.robinhoodRelayEnabled, false);
  assert.equal(off.robinhoodRpcUrl, "https://rpc.testnet.chain.robinhood.com");
  assert.equal(buildRobinhoodRelay(off), null);
  const demo = loadConfig({ DEMO_MODE: "1", ROBINHOOD_RELAY: "1", SOLVER_EVM_PRIVATE_KEY: TEST_KEY });
  assert.equal(demo.robinhoodRelayEnabled, true);
  assert.equal(buildRobinhoodRelay(demo), null);
  const on = loadConfig({ ROBINHOOD_RELAY: "1", ROBINHOOD_RPC_URL: "https://example.invalid/rpc", SOLVER_EVM_PRIVATE_KEY: TEST_KEY });
  assert.equal(on.robinhoodRpcUrl, "https://example.invalid/rpc");
  const relay = buildRobinhoodRelay(on);
  assert.ok(relay);
  assert.equal(relay.info().chainId, 46630);
  assert.equal(relay.info().pool, "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca");
  assert.equal(relay.info().publicAssetId, 3);
  assert.equal(relay.info().relayer, TEST_ADDR);
  const noKey = loadConfig({ ROBINHOOD_RELAY: "1" });
  assert.throws(() => buildRobinhoodRelay(noKey), /SOLVER_RELAY_KEY_FILE/);
});
