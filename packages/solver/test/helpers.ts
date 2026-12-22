import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SolverConfig } from "../src/config.ts";
import { loadKeyConfig } from "../src/keys.ts";
import { loadSeedConfig } from "../src/seeds.ts";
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
    maxActiveQuotesPerClient: 3,
    maxActiveQuotesGlobal: 100,
    maxReservedPerClientUsdc: "100000000",
    creationBudgetWindowSeconds: 3600,
    creationBudgetGlobal: 120,
    creationBudgetPerClient: 12,
    terminalQuoteRetentionSeconds: 604800,
    maxTerminalQuotes: 500,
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
    keys: loadKeyConfig({}),
    seeds: loadSeedConfig({}),
    seiUsdcTokenId: "2",
    privateBaseEnabled: false,
    cctpWrapperAddress: "0xF0873772F0fA5c9c1ad22017F267a8eDB95D69B1",
    irisUrl: "https://iris-api-sandbox.circle.com",
    cctpFeeCapUsdc: "500000",
    circuitWasmPath: "/unused/main_joinsplit.wasm",
    circuitZkeyPath: "/unused/joinsplit_final.zkey",
    baseCircuitWasmPath: "unused",
    baseCircuitZkeyPath: "unused",
    escrowRegistryJson: null,
    sponsorUrl: "http://127.0.0.1:9/unused",
    relayerUrl: "http://127.0.0.1:9/unused",
    elysiumRelayEnabled: false,
    bnbRelayEnabled: false,
    privateBnbEnabled: false,
    bnbRpcUrl: "https://bsc-testnet-rpc.publicnode.com",
    celoRelayEnabled: false,
    privateCeloEnabled: false,
    celoRpcUrl: "https://forno.celo-sepolia.celo-testnet.org",
    robinhoodRelayEnabled: false,
    robinhoodRpcUrl: "https://rpc.testnet.chain.robinhood.com",
    privateElysiumEnabled: false,
    elysiumRpcUrl: "http://127.0.0.1:9/unused",
    privateStellarEnabled: false,
    stellarRpcUrl: "http://127.0.0.1:9/unused",
    stellarHorizonUrl: "http://127.0.0.1:9/unused",
    stellarPoolId: "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5",
    stellarForwarderId: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
    stellarRelayerSecret: null,
    stellarRelayerKeyFile: null,
    stellarAspSecret: null,
    stellarAspKeyFile: null,
    stellarServiceFeeUsdc: "0",
    stellarMinClaimUsdc: "100000",
    stellarMaxClaimUsdc: "100000000",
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
