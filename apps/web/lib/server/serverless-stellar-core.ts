// Serverless Stellar relay, core logic (no Next/server-only imports, so it
// is unit-testable; serverless-stellar.ts is the server-only wrapper).
//
// The Stellar sponsor (private-send/unshield transact + ASP approve) runs
// inside Vercel functions with the same StellarRelay class the standalone
// solver process uses, so /api/solver/stellar-relay/* needs no solver
// process or tunnel. Testnet only, unaudited. Shields are never sponsored
// (enforced by StellarRelay/checkStellarSponsored, unchanged here).
//
// Keys: split role env vars, never code/repo, never logged.
//   BATIN_STELLAR_RELAYER_SECRET  sponsor: submits fee-0 proved transacts,
//                                 pays XLM fees (small float only)
//   BATIN_STELLAR_ASP_SECRET      ASP poster: approve() only
// Legacy solver-process names STELLAR_RELAYER_SECRET / STELLAR_ASP_SECRET
// are accepted as fallback (BATIN_* wins when both are set), matching the
// EVM serverless relay's env pattern. Relayer and ASP must be separate
// accounts; same-account config is refused. Optional overrides:
// STELLAR_RPC_URL, STELLAR_POOL_ID (defaults are the deployed testnet
// pool/RPC from the SDK config).
//
// Unconfigured (neither secret set) is a normal off state: build returns
// null and the route falls through to the SOLVER_URL proxy, exactly as
// before. Partial/invalid config also returns null (fail closed, other
// relays in the same function keep working) with a names-only problem
// string for the wrapper to log once — secret values are never included.
//
// Daily sponsored cap: StellarRelay's in-memory 200/day counter, per warm
// function instance (resets on cold start; parallel instances each get
// their own). Same soft-cap model as the EVM serverless relays; the hard
// ceiling is the relayer account's deliberately small testnet XLM float.
// A durable cross-instance counter (solver-state Blob CAS) would need a
// reserve/release hook in StellarRelay plus a Blob token coupling relay
// availability to that store, so it is deliberately not wired here.
import * as StellarSdk from "@stellar/stellar-sdk";
import { StellarRelay } from "../../../../packages/solver/src/stellarRelay.ts";

export type StellarRelayEnv = Record<string, string | undefined>;

const RELAYER_NAMES = ["BATIN_STELLAR_RELAYER_SECRET", "STELLAR_RELAYER_SECRET"] as const;
const ASP_NAMES = ["BATIN_STELLAR_ASP_SECRET", "STELLAR_ASP_SECRET"] as const;
const SECRET_RE = /^S[A-Z2-7]{55}$/;

type Keypair = InstanceType<typeof StellarSdk.Keypair>;

/** First valid secret among the names (BATIN_* before legacy), else null.
 *  A malformed value never shadows a valid fallback, mirroring keyFromEnv
 *  in serverless-relay.ts. Values are never returned in errors/logs. */
function keypairFromEnv(env: StellarRelayEnv, names: readonly string[]): Keypair | null {
  for (const name of names) {
    const raw = env[name]?.trim();
    if (!raw || !SECRET_RE.test(raw)) continue;
    try {
      return StellarSdk.Keypair.fromSecret(raw);
    } catch {
      continue; // format-valid but bad checksum/version: not a usable secret
    }
  }
  return null;
}

function anySet(env: StellarRelayEnv, names: readonly string[]): boolean {
  return names.some((n) => Boolean(env[n]?.trim()));
}

interface Attempt {
  relay: StellarRelay | null;
  /** Names-only misconfiguration reason; null when simply unconfigured. */
  problem: string | null;
}

function attempt(env: StellarRelayEnv): Attempt {
  const relayerSet = anySet(env, RELAYER_NAMES);
  const aspSet = anySet(env, ASP_NAMES);
  if (!relayerSet && !aspSet) return { relay: null, problem: null };
  const relayerKp = keypairFromEnv(env, RELAYER_NAMES);
  if (!relayerKp) {
    return {
      relay: null,
      problem: `Stellar relayer secret missing or invalid (set ${RELAYER_NAMES.join(" or ")})`,
    };
  }
  const aspKp = keypairFromEnv(env, ASP_NAMES);
  if (!aspKp) {
    return {
      relay: null,
      problem: `Stellar ASP secret missing or invalid (set ${ASP_NAMES.join(" or ")})`,
    };
  }
  if (relayerKp.publicKey() === aspKp.publicKey()) {
    return {
      relay: null,
      problem: "Stellar relayer and ASP secrets are the same account; split keys are required",
    };
  }
  const rpcUrl = env.STELLAR_RPC_URL?.trim() || undefined;
  const poolId = env.STELLAR_POOL_ID?.trim() || undefined;
  try {
    return { relay: new StellarRelay({ relayerKp, aspKp, rpcUrl, poolId }), problem: null };
  } catch {
    // Bad STELLAR_POOL_ID strkey or STELLAR_RPC_URL. Generic on purpose:
    // the underlying error may echo config values.
    return {
      relay: null,
      problem: "Stellar relay config invalid (check STELLAR_POOL_ID / STELLAR_RPC_URL)",
    };
  }
}

/** Build the relay from env, or null when unconfigured/misconfigured.
 *  Construction is offline (no RPC call); availability is config truth. */
export function buildStellarRelay(env: StellarRelayEnv): StellarRelay | null {
  return attempt(env).relay;
}

/** Why the relay is off despite partial config, for a one-time log line.
 *  Null when unconfigured (normal) or when the relay builds fine. */
export function stellarRelayConfigProblem(env: StellarRelayEnv): string | null {
  return attempt(env).problem;
}
