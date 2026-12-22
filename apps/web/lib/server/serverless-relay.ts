// Zero-cost serverless solver relay: the per-chain EVM relay sponsor runs
// inside Vercel functions (same BaseRelay class the standalone solver
// process uses), so private sends/claims/withdrawals on Base, Elysium,
// BNB, Celo and Robinhood testnets need no tunnel, VPS or always-on host.
// The Stellar relay runs serverless too (serverless-stellar.ts). Cross-
// chain quotes and shield-address watching remain solver-process services
// and are proxied only when SOLVER_URL is set.
//
// Keys: split role env vars, never code/repo, never logged.
//   BATIN_SOLVER_RELAY_KEY  relay sponsor + gas drip (gas float only)
//   BATIN_SOLVER_ASP_KEY    legacy-pool ASP approve only
// Production is fail-closed (audit H2): the legacy shared
// SOLVER_EVM_PRIVATE_KEY fills NEITHER role, and relay == ASP address
// disables the relays entirely. Outside production the legacy fallback
// keeps previews running (legacy ASP poster address is immutable on
// deployed pools, so the ASP role cannot rotate until those pools
// retire; in production that means legacy-pool ASP approval stays off
// until a split ASP key is funded -- see docs/key-rotation.md).
import "server-only";
import {
  BaseRelay, elysiumChain, bnbChain, celoChain, robinhoodChain,
  ELYSIUM_POOL, BNB_POOL, CELO_POOL, ROBINHOOD_POOL, ROBINHOOD_MOCK_USDG,
} from "../../../../packages/solver/src/baseRelay.ts";
import { SolverError } from "../../../../packages/solver/src/errors.ts";
import { reserveDurableBudget, releaseDurableBudget } from "./durable-budget.ts";
import {
  resolveRoleKey, duplicateRoleProblems, isProductionEnv, keyRolesHealth,
} from "./key-separation-core.ts";

export { SolverError };

function resolveRelayKeys() {
  const relay = resolveRoleKey(
    process.env,
    ["BATIN_SOLVER_RELAY_KEY", "SOLVER_RELAY_PRIVATE_KEY", "SOLVER_RELAY_KEY"],
    ["SOLVER_EVM_PRIVATE_KEY"],
  );
  const asp = resolveRoleKey(
    process.env,
    ["BATIN_SOLVER_ASP_KEY", "SOLVER_ASP_PRIVATE_KEY", "SOLVER_ASP_KEY"],
    ["SOLVER_EVM_PRIVATE_KEY"],
  );
  const problems = duplicateRoleProblems({ relay, asp });
  return { relay, asp, problems };
}

export const relayKeyConfigured = () => {
  const { relay, problems } = resolveRelayKeys();
  return relay.key !== null && !(isProductionEnv(process.env) && problems.length > 0);
};

const g = globalThis as any;
function relays(): Record<string, BaseRelay> | null {
  if (g.__batinServerlessRelays !== undefined) return g.__batinServerlessRelays;
  const { relay, asp, problems } = resolveRelayKeys();
  if (!relay.key) {
    if (relay.legacy) {
      console.error("serverless relay disabled: production refuses legacy shared SOLVER_EVM_PRIVATE_KEY for the relay role");
    }
    return (g.__batinServerlessRelays = null);
  }
  if (problems.length > 0) {
    // Relay == ASP: one key is sponsor + ASP poster. Fail closed in
    // production; warn outside it (migration).
    if (isProductionEnv(process.env)) {
      console.error(`serverless relay disabled: ${problems[0].problem}`);
      return (g.__batinServerlessRelays = null);
    }
    console.warn(`WARNING key-separation: ${problems[0].problem}`);
  }
  const relayPrivateKey = relay.key;
  const aspPrivateKey = asp.key ?? undefined;
  const rpc = (name: string, fallback: string) => process.env[name]?.trim() || fallback;
  const budgetStore = {
    reserve: reserveDurableBudget,
    release: releaseDurableBudget,
  };
  g.__batinServerlessRelays = {
    "base-relay": new BaseRelay({
      relayPrivateKey, budgetStore,
      baseRpcUrl: rpc("BASE_SEPOLIA_RPC_URL", "https://base-sepolia-rpc.publicnode.com"),
    }),
    "elysium-relay": new BaseRelay({
      relayPrivateKey, aspPrivateKey, budgetStore, chain: elysiumChain, pool: ELYSIUM_POOL,
      rpcUrl: rpc("ELYSIUM_RPC_URL", "https://testnet-rpc.elysium.kinetiq.xyz"), label: "Elysium testnet",
    }),
    "bnb-relay": new BaseRelay({
      relayPrivateKey, aspPrivateKey, budgetStore, chain: bnbChain, pool: BNB_POOL,
      rpcUrl: rpc("BNB_RPC_URL", "https://bsc-testnet-rpc.publicnode.com"), label: "BNB Smart Chain testnet",
    }),
    "celo-relay": new BaseRelay({
      relayPrivateKey, aspPrivateKey, budgetStore, chain: celoChain, pool: CELO_POOL,
      rpcUrl: rpc("CELO_RPC_URL", "https://forno.celo-sepolia.celo-testnet.org"), label: "Celo Sepolia testnet",
    }),
    "robinhood-relay": new BaseRelay({
      relayPrivateKey, budgetStore, chain: robinhoodChain, pool: ROBINHOOD_POOL,
      rpcUrl: rpc("ROBINHOOD_RPC_URL", "https://rpc.testnet.chain.robinhood.com"),
      label: "Robinhood Chain testnet", generation: 3, token: ROBINHOOD_MOCK_USDG,
      publicAssetId: 3, assetLabel: "MockUSDG",
    }),
  };
  return g.__batinServerlessRelays;
}

export const SERVERLESS_RELAYS = ["base-relay", "elysium-relay", "bnb-relay", "celo-relay", "robinhood-relay"] as const;

export function serverlessRelay(name: string): BaseRelay | null {
  return relays()?.[name] ?? null;
}

/** Health without a solver process: relay availability is config truth,
 *  quote/shield-watcher availability depends on the optional solver.
 *  stellarRelayAvailable is the serverless Stellar sponsor/ASP relay
 *  (serverless-stellar.ts); privateStellarAvailable stays the solver-
 *  process cross-chain claim into Stellar, as in the solver's health. */
export function serverlessHealth(solverConfigured: boolean, stellarRelayAvailable = false) {
  const r = relays();
  const avail = (n: string) => Boolean(r?.[n]);
  return {
    ok: Boolean(r) || stellarRelayAvailable,
    service: "batin-serverless-relay",
    mode: "serverless",
    demoMode: false,
    testnetOnly: true,
    baseRelayAvailable: avail("base-relay"),
    elysiumRelayAvailable: avail("elysium-relay"),
    bnbRelayAvailable: avail("bnb-relay"),
    celoRelayAvailable: avail("celo-relay"),
    robinhoodRelayAvailable: avail("robinhood-relay"),
    stellarRelayAvailable,
    stellarSendAvailable: stellarRelayAvailable,
    keyRoles: keyRolesHealth(process.env),
    // Solver-process services (cross-chain quotes, shield watcher):
    quotesAvailable: solverConfigured,
    privateBaseAvailable: solverConfigured,
    privateStellarAvailable: solverConfigured,
    note: solverConfigured
      ? "Relays run serverless on Vercel; cross-chain quotes proxy to the configured solver."
      : "Relays run serverless on Vercel (no tunnel/VPS). Cross-chain quotes and shield-address watching need the optional solver process and are off.",
  };
}
