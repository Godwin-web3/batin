// Configuration from environment only. No secrets in code, and secret values
// are never logged. Amounts are USDC base units (6 decimals) as integer
// strings, never floats.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHAINS } from "./chains.ts";

const solverRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export interface SolverConfig {
  host: string;
  port: number;
  demoMode: boolean;
  demoInventorySeeded: boolean;
  hmacSecret: string | null;
  ledgerPath: string;
  payoutMode: "mock" | "evm";
  watcherMode: "mock" | "sdk";
  feeBps: number;
  feeMin: string;
  minClaim: string;
  maxClaim: string;
  quoteTtlSeconds: number;
  rateLimitPerMinute: number;
  workerIntervalMs: number;
  inventory: Record<string, string>;
  inventoryConfigured: Record<string, boolean>;
  rpcUrls: Record<number, string>;
  /** Sei Atlantic-2 RPC for the pool watcher. */
  seiRpcUrl: string;
  seiPollMs: number;
  /** Where the pool-event cache (public chain data) is persisted between restarts. */
  seiCachePath: string;
  /** Solver Batin seed: hex env var, or a file containing hex. Exactly one, outside demo/mock. */
  solverSeedHex: string | null;
  solverSeedFile: string | null;
  /** Destination-chain payout key: hex env var, or a file containing hex. Only for PAYOUT_MODE=evm. */
  evmPrivateKey: string | null;
  evmKeyFile: string | null;
  /** Pool asset id for USDC. Verified against the SDK: ASSET_USDC = 2n (packages/sdk/src/constants.ts). */
  seiUsdcTokenId: string;
  /** Private Base claiming via CCTP (PRIVATE_BASE=1). Needs the sdk watcher + evm payout
   *  key (the solver wallet is burner, wrapper rescue owner and Base ASP poster). */
  privateBaseEnabled: boolean;
  /** CctpShieldWrapper on Base Sepolia (deployments/base-sepolia.json). */
  cctpWrapperAddress: string;
  /** Circle Iris sandbox (testnet attestation + quote API). */
  irisUrl: string;
  /** Hard cap on the upfront forwarding fee, USDC base units. Quotes above it are refused. */
  cctpFeeCapUsdc: string;
  /** Join-split circuit files for proving (hashes verified at startup, see src/cctp.ts). */
  circuitWasmPath: string;
  circuitZkeyPath: string;
  /** Batin gas sponsor URL; tops up solver SEI for the unshield/burn when low. */
  sponsorUrl: string;
  relayerUrl: string;
  /** Elysium testnet relay (ELYSIUM_RELAY=1): second BaseRelay instance for the
   *  Elysium pool (chain 99801), sponsoring private sends/unshields and
   *  ASP-approving deposits with the solver wallet. Off unless explicitly set;
   *  the production process is unchanged without it. */
  elysiumRelayEnabled: boolean;
  /** Elysium testnet RPC (ELYSIUM_RPC_URL override). */
  elysiumRpcUrl: string;
}

function parseBool(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

function parseIntEnv(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${name} must be a non-negative integer, got: ${raw}`);
  }
  return n;
}

function parseAmountEnv(env: Record<string, string | undefined>, name: string, fallback: string): string {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^[0-9]+$/.test(raw)) {
    throw new Error(`${name} must be an integer string in USDC base units, got: ${raw}`);
  }
  return raw;
}

function parseMode<T extends string>(
  env: Record<string, string | undefined>,
  name: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new Error(`${name} must be one of ${allowed.join("|")}, got: ${raw}`);
  }
  return raw as T;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): SolverConfig {
  const demoMode = parseBool(env.DEMO_MODE);

  // Inventory per chain, in USDC base units. Presence of the env var is what
  // enables a non-default chain. In demo mode with nothing configured, seed
  // fake Base Sepolia inventory so the demo flow works end to end. That
  // inventory is pretend money and is labelled as such in /chains and README.
  const inventory: Record<string, string> = {};
  const inventoryConfigured: Record<string, boolean> = {};
  for (const chain of CHAINS) {
    const raw = env[`INVENTORY_${chain.chainId}`];
    if (raw !== undefined && raw !== "") {
      inventory[String(chain.chainId)] = parseAmountEnv(env, `INVENTORY_${chain.chainId}`, "0");
      inventoryConfigured[String(chain.chainId)] = true;
    }
  }
  let demoInventorySeeded = false;
  if (demoMode && Object.keys(inventory).length === 0) {
    inventory["84532"] = "10000000000"; // 10,000 pretend USDC
    inventoryConfigured["84532"] = true;
    demoInventorySeeded = true;
  }

  const rpcUrls: Record<number, string> = {};
  for (const chain of CHAINS) {
    rpcUrls[chain.chainId] = env[`RPC_${chain.chainId}`] || chain.defaultRpcUrl;
  }

  const ledgerPath = env.LEDGER_PATH || path.join(solverRoot, "data", "ledger.json");

  return {
    host: env.HOST || "127.0.0.1",
    port: parseIntEnv(env, "PORT", 8787),
    demoMode,
    demoInventorySeeded,
    // HMAC secret for signing quotes. Required outside demo mode; in demo
    // mode main.ts generates an ephemeral one if unset (quotes then do not
    // survive a restart, which is fine for a demo).
    hmacSecret: env.SOLVER_HMAC_SECRET || null,
    ledgerPath,
    // Demo mode is explicit: mock payout + mock watcher unless the operator
    // says otherwise, and buildSolver refuses demo + real payout outright.
    payoutMode: parseMode(env, "PAYOUT_MODE", ["mock", "evm"] as const, demoMode ? "mock" : "evm"),
    watcherMode: parseMode(env, "SEI_WATCHER", ["mock", "sdk"] as const, demoMode ? "mock" : "sdk"),
    // Fee: max(percentage, minimum). Default 0.5% with a 0.10 USDC minimum.
    feeBps: parseIntEnv(env, "FEE_BPS", 50),
    feeMin: parseAmountEnv(env, "FEE_MIN_USDC", "100000"),
    minClaim: parseAmountEnv(env, "MIN_CLAIM_USDC", "1000000"), // 1 USDC
    maxClaim: parseAmountEnv(env, "MAX_CLAIM_USDC", "500000000"), // 500 USDC
    quoteTtlSeconds: parseIntEnv(env, "QUOTE_TTL_SECONDS", 600),
    rateLimitPerMinute: parseIntEnv(env, "RATE_LIMIT_PER_MINUTE", 20),
    workerIntervalMs: parseIntEnv(env, "WORKER_INTERVAL_MS", 5000),
    inventory,
    inventoryConfigured,
    rpcUrls,
    seiRpcUrl: env.SEI_RPC_URL || "https://evm-rpc-testnet.sei-apis.com",
    seiPollMs: parseIntEnv(env, "SEI_POLL_MS", 5000),
    seiCachePath: env.SEI_CACHE_PATH || path.join(path.dirname(ledgerPath), "pool-events.json"),
    solverSeedHex: env.SOLVER_SEED_HEX || null,
    solverSeedFile: env.SOLVER_SEED_FILE || null,
    evmPrivateKey: env.SOLVER_EVM_PRIVATE_KEY || null,
    evmKeyFile: env.SOLVER_EVM_KEY_FILE || null,
    seiUsdcTokenId: "2",
    privateBaseEnabled: parseBool(env.PRIVATE_BASE),
    cctpWrapperAddress: env.CCTP_WRAPPER_ADDRESS || "0xF0873772F0fA5c9c1ad22017F267a8eDB95D69B1",
    irisUrl: env.IRIS_URL || "https://iris-api-sandbox.circle.com",
    cctpFeeCapUsdc: parseAmountEnv(env, "CCTP_FEE_CAP_USDC", "500000"), // 0.50 USDC cap
    circuitWasmPath:
      env.CIRCUIT_WASM || path.join(solverRoot, "..", "circuits", "build", "main_joinsplit_js", "main_joinsplit.wasm"),
    circuitZkeyPath: env.CIRCUIT_ZKEY || path.join(solverRoot, "..", "circuits", "build", "joinsplit_final.zkey"),
    sponsorUrl: env.SPONSOR_URL || "https://batin.online/api/sponsor/v1/gas",
    relayerUrl: env.RELAYER_URL || "https://batin.online/api/relay",
    elysiumRelayEnabled: parseBool(env.ELYSIUM_RELAY),
    elysiumRpcUrl: env.ELYSIUM_RPC_URL || "https://testnet-rpc.elysium.kinetiq.xyz",
  };
}
