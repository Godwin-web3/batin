// Configuration from environment only. No secrets in code, and secret values
// are never logged. Amounts are USDC base units (6 decimals) as integer
// strings, never floats.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { CHAINS } from "./chains.ts";
import { loadKeyConfig, type SolverKeyConfig } from "./keys.ts";
import { loadSeedConfig, type SolverSeeds } from "./seeds.ts";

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
  /** Anti-grief reservation caps (H3): concurrent active quotes and
   *  reserved USDC per hashed client key, plus a global active cap. */
  maxActiveQuotesPerClient: number;
  maxActiveQuotesGlobal: number;
  maxReservedPerClientUsdc: string;
  /** Durable creation budget per fixed window (H3). */
  creationBudgetWindowSeconds: number;
  creationBudgetGlobal: number;
  creationBudgetPerClient: number;
  /** Terminal-quote retention for pruning (H3). */
  terminalQuoteRetentionSeconds: number;
  maxTerminalQuotes: number;
  workerIntervalMs: number;
  inventory: Record<string, string>;
  inventoryConfigured: Record<string, boolean>;
  rpcUrls: Record<number, string>;
  /** Sei Atlantic-2 RPC for the pool watcher. */
  seiRpcUrl: string;
  seiPollMs: number;
  /** Where the pool-event cache (public chain data) is persisted between restarts. */
  seiCachePath: string;
  /** Quote seed: hex env var, or a file containing hex. Exactly one, outside demo/mock. */
  solverSeedHex: string | null;
  solverSeedFile: string | null;
  /** Quote/custody/prover seed separation (seeds.ts). Custody = Sei/Stellar
   *  shield operators; prover = shield proving wallet. Production requires
   *  all three present and pairwise distinct. */
  seeds: SolverSeeds;
  /** Legacy single EVM key (migration fallback for every role). Prefer keys.roles. */
  evmPrivateKey: string | null;
  evmKeyFile: string | null;
  /** Least-privilege role keys: payout/cctp/asp/relay/sweeper/inventory + cold rescue address. */
  keys: SolverKeyConfig;
  /** Pool asset id for USDC. Verified against the SDK: ASSET_USDC = 2n (packages/sdk/src/constants.ts). */
  seiUsdcTokenId: string;
  /** Private Base claiming via CCTP (PRIVATE_BASE=1). Needs the sdk watcher + evm payout
   *  key (the solver wallet is burner, wrapper rescue owner and Base ASP poster). */
  privateBaseEnabled: boolean;
  /** Multi-source CctpShieldWrapper on Base Sepolia, source domains Sei 16 + Stellar 27
   *  (deployments/base-sepolia.json). Supersedes the single-source 0xF087... wrapper. */
  cctpWrapperAddress: string;
  /** Circle Iris sandbox (testnet attestation + quote API). */
  irisUrl: string;
  /** Hard cap on the upfront forwarding fee, USDC base units. Quotes above it are refused. */
  cctpFeeCapUsdc: string;
  /** Legacy depth-20 circuit files (Sei/Elysium/BNB/Celo/Stellar pools). */
  circuitWasmPath: string;
  circuitZkeyPath: string;
  /** Depth-27 circuit files for the redeployed Base Sepolia pool. */
  baseCircuitWasmPath: string;
  baseCircuitZkeyPath: string;
  /** Per-asset escrow registry JSON override (chain -> assetId -> factory/token/poseidon5/maxFeeAbs/pool). */
  escrowRegistryJson: string | null;
  /** Batin gas sponsor URL; tops up solver SEI for the unshield/burn when low. */
  sponsorUrl: string;
  relayerUrl: string;
  /** Elysium testnet relay (ELYSIUM_RELAY=1): second BaseRelay instance for the
   *  Elysium pool (chain 99801), sponsoring private sends/unshields and
   *  ASP-approving deposits with the solver wallet. Off unless explicitly set;
   *  the production process is unchanged without it. */
  elysiumRelayEnabled: boolean;
  /** Private-Elysium claiming (PRIVATE_ELYSIUM=1): solver-inventory MockUSDC shield. */
  privateElysiumEnabled: boolean;
  /** Elysium testnet RPC (ELYSIUM_RPC_URL override). */
  elysiumRpcUrl: string;
  /** BNB testnet relay (BNB_RELAY=1) + private-BNB claiming (PRIVATE_BNB=1). */
  bnbRelayEnabled: boolean;
  privateBnbEnabled: boolean;
  bnbRpcUrl: string;
  /** Celo Sepolia relay (CELO_RELAY=1) + private-Celo claiming (PRIVATE_CELO=1). */
  celoRelayEnabled: boolean;
  privateCeloEnabled: boolean;
  celoRpcUrl: string;
  /** Robinhood Chain testnet relay (ROBINHOOD_RELAY=1): gen-3 instant-shield
   *  pool (chain 46630), MockUSDG asset 3, no ASP. Relay only — no
   *  private-Robinhood claim mode. */
  robinhoodRelayEnabled: boolean;
  robinhoodRpcUrl: string;
  /** Private Stellar claiming via CCTP (PRIVATE_STELLAR=1, off by default).
   *  Needs the sdk watcher + evm payout key (Sei unshield/burn) plus separate
   *  Stellar relayer and ASP poster keys below. */
  privateStellarEnabled: boolean;
  /** Stellar testnet Soroban RPC + Horizon (trustline/balance checks). */
  stellarRpcUrl: string;
  stellarHorizonUrl: string;
  /** Batin pool contract id on Stellar testnet (C... strkey). */
  stellarPoolId: string;
  /** Circle CctpForwarder on Stellar testnet (mintRecipient/destinationCaller pin). */
  stellarForwarderId: string;
  /** Stellar cctp_relayer secret: env value, or a 0600 file outside the repo
   *  containing the S... secret seed. Exactly one when PRIVATE_STELLAR=1
   *  outside demo mode. Never logged. */
  stellarRelayerSecret: string | null;
  stellarRelayerKeyFile: string | null;
  /** Stellar ASP poster secret: SEPARATE key/account from the relayer.
   *  Same env/file forms. Never logged. */
  stellarAspSecret: string | null;
  stellarAspKeyFile: string | null;
  /** Solver service fee on top of the CCTP fee, 6-dec USDC base units. Default 0. */
  stellarServiceFeeUsdc: string;
  /** Private-Stellar claim limits, 6-dec USDC base units. Defaults 0.1 / 100
   *  USDC (100 = pool max deposit). */
  stellarMinClaimUsdc: string;
  stellarMaxClaimUsdc: string;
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
    // Shorter reservation hold (H3): 3 minutes to claim into the one-time
    // address. A 10-minute hold let one free quote lock all live inventory.
    quoteTtlSeconds: parseIntEnv(env, "QUOTE_TTL_SECONDS", 180),
    maxActiveQuotesPerClient: parseIntEnv(env, "MAX_ACTIVE_QUOTES_PER_CLIENT", 3),
    maxActiveQuotesGlobal: parseIntEnv(env, "MAX_ACTIVE_QUOTES_GLOBAL", 100),
    maxReservedPerClientUsdc: parseAmountEnv(env, "MAX_RESERVED_PER_CLIENT_USDC", "100000000"), // 100 USDC (beta per-user cap)
    creationBudgetWindowSeconds: parseIntEnv(env, "QUOTE_CREATION_WINDOW_SECONDS", 3600),
    creationBudgetGlobal: parseIntEnv(env, "QUOTE_CREATION_BUDGET_GLOBAL", 120),
    creationBudgetPerClient: parseIntEnv(env, "QUOTE_CREATION_BUDGET_PER_CLIENT", 12),
    terminalQuoteRetentionSeconds: parseIntEnv(env, "TERMINAL_QUOTE_RETENTION_SECONDS", 604800),
    maxTerminalQuotes: parseIntEnv(env, "MAX_TERMINAL_QUOTES", 500),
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
    seeds: loadSeedConfig(env),
    evmPrivateKey: env.SOLVER_EVM_PRIVATE_KEY || null,
    evmKeyFile: env.SOLVER_EVM_KEY_FILE || null,
    keys: loadKeyConfig(env),
    seiUsdcTokenId: "2",
    privateBaseEnabled: parseBool(env.PRIVATE_BASE),
    cctpWrapperAddress: env.CCTP_WRAPPER_ADDRESS || "0x3aeA3E8a51e4A8724c7aC6dbAEaB12Be4e8Bdf28",
    irisUrl: env.IRIS_URL || "https://iris-api-sandbox.circle.com",
    cctpFeeCapUsdc: parseAmountEnv(env, "CCTP_FEE_CAP_USDC", "500000"), // 0.50 USDC cap
    circuitWasmPath:
      env.CIRCUIT_WASM || path.join(solverRoot, "..", "circuits", "legacy-depth20", "main_joinsplit.wasm"),
    circuitZkeyPath: env.CIRCUIT_ZKEY || path.join(solverRoot, "..", "circuits", "legacy-depth20", "joinsplit_final.zkey"),
    baseCircuitWasmPath:
      env.BASE_CIRCUIT_WASM || path.join(solverRoot, "..", "circuits", "build", "main_joinsplit_js", "main_joinsplit.wasm"),
    baseCircuitZkeyPath:
      env.BASE_CIRCUIT_ZKEY || path.join(solverRoot, "..", "circuits", "build", "joinsplit_final.zkey"),
    escrowRegistryJson: env.ESCROW_REGISTRY_JSON || null,
    sponsorUrl: env.SPONSOR_URL || "https://batin.online/api/sponsor/v1/gas",
    relayerUrl: env.RELAYER_URL || "https://batin.online/api/relay",
    elysiumRelayEnabled: parseBool(env.ELYSIUM_RELAY),
    privateElysiumEnabled: parseBool(env.PRIVATE_ELYSIUM),
    elysiumRpcUrl: env.ELYSIUM_RPC_URL || "https://testnet-rpc.elysium.kinetiq.xyz",
    bnbRelayEnabled: parseBool(env.BNB_RELAY),
    privateBnbEnabled: parseBool(env.PRIVATE_BNB),
    bnbRpcUrl: env.BNB_RPC_URL || "https://bsc-testnet-rpc.publicnode.com",
    celoRelayEnabled: parseBool(env.CELO_RELAY),
    privateCeloEnabled: parseBool(env.PRIVATE_CELO),
    celoRpcUrl: env.CELO_RPC_URL || "https://forno.celo-sepolia.celo-testnet.org",
    robinhoodRelayEnabled: parseBool(env.ROBINHOOD_RELAY),
    robinhoodRpcUrl: env.ROBINHOOD_RPC_URL || "https://rpc.testnet.chain.robinhood.com",
    privateStellarEnabled: parseBool(env.PRIVATE_STELLAR),
    stellarRpcUrl: env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org",
    stellarHorizonUrl: env.STELLAR_HORIZON_URL || "https://horizon-testnet.stellar.org",
    stellarPoolId: env.STELLAR_POOL_ID || "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5",
    stellarForwarderId: env.STELLAR_FORWARDER_ID || "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
    stellarRelayerSecret: env.STELLAR_RELAYER_SECRET || null,
    stellarRelayerKeyFile: env.STELLAR_RELAYER_KEY_FILE || null,
    stellarAspSecret: env.STELLAR_ASP_SECRET || null,
    stellarAspKeyFile: env.STELLAR_ASP_KEY_FILE || null,
    stellarServiceFeeUsdc: parseAmountEnv(env, "STELLAR_SERVICE_FEE_USDC", "0"),
    stellarMinClaimUsdc: parseAmountEnv(env, "STELLAR_MIN_CLAIM_USDC", "100000"), // 0.1 USDC
    stellarMaxClaimUsdc: parseAmountEnv(env, "STELLAR_MAX_CLAIM_USDC", "100000000"), // 100 USDC
  };
}
