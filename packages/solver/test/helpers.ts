import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SolverConfig } from "../src/config.ts";
import type { Solver } from "../src/solver.ts";
import type { Quote, QuoteStatus } from "../src/types.ts";

export const DEST = "0x1111111111111111111111111111111111111111";
export const DEST2 = "0x2222222222222222222222222222222222222222";

export function makeConfig(overrides: Partial<SolverConfig> = {}): SolverConfig {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-solver-test-"));
  return {
    host: "127.0.0.1",
    port: 0,
    demoMode: true,
    demoInventorySeeded: false,
    hmacSecret: "test-secret-not-for-production",
    ledgerPath: path.join(dir, "ledger.json"),
    payoutMode: "mock",
    watcherMode: "mock",
    feeBps: 50, // 0.5%
    feeMin: "100000", // 0.10 USDC
    minClaim: "1000000", // 1 USDC
    maxClaim: "500000000", // 500 USDC
    quoteTtlSeconds: 600,
    rateLimitPerMinute: 1000,
    workerIntervalMs: 0,
    inventory: { "84532": "10000000000" }, // 10,000 USDC on Base Sepolia
    inventoryConfigured: { "84532": true },
    rpcUrls: { 84532: "http://127.0.0.1:9/unused" },
    seiRpcUrl: "http://127.0.0.1:9/unused",
    seiPollMs: 0,
    seiCachePath: path.join(dir, "pool-events.json"),
    solverSeedHex: null,
    solverSeedFile: null,
    evmPrivateKey: null,
    evmKeyFile: null,
    seiUsdcTokenId: "2",
    ...overrides,
  };
}

export async function waitForStatus(
  solver: Solver,
  quoteId: string,
  status: QuoteStatus,
  timeoutMs = 2000,
): Promise<Quote> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const quote = solver.ledger.data.quotes[quoteId];
    if (quote.status === status) return quote;
    if (Date.now() > deadline) throw new Error(`Quote stuck at ${quote.status}, wanted ${status}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
