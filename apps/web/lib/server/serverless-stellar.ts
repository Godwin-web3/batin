// Zero-cost serverless Stellar relay: the Stellar sponsor + ASP approver
// runs inside Vercel functions (same StellarRelay class the standalone
// solver process uses), so Stellar private sends/withdrawals and deposit
// approvals need no solver process, tunnel or VPS. Testnet only.
//
// Env (names only; values live in deployment env, never code/repo/logs):
//   BATIN_STELLAR_RELAYER_SECRET / STELLAR_RELAYER_SECRET  sponsor key
//   BATIN_STELLAR_ASP_SECRET / STELLAR_ASP_SECRET          ASP poster key
//   STELLAR_RPC_URL, STELLAR_POOL_ID                       optional overrides
// Relayer and ASP must be separate accounts. Unconfigured returns null
// and /api/solver/stellar-relay/* falls through to the SOLVER_URL proxy.
// See serverless-stellar-core.ts for the config rules and cap model.
import "server-only";
import { buildStellarRelay, stellarRelayConfigProblem } from "./serverless-stellar-core";
import type { StellarRelay } from "../../../../packages/solver/src/stellarRelay.ts";

export type { StellarRelay };

const g = globalThis as any;

/** Cached per warm instance, like the EVM serverless relays. Null when
 *  unconfigured or misconfigured (fail closed; reason logged once,
 *  env names only, never secret values). */
export function stellarRelay(): StellarRelay | null {
  if (g.__batinServerlessStellarRelay !== undefined) return g.__batinServerlessStellarRelay;
  const relay = buildStellarRelay(process.env);
  if (!relay) {
    const problem = stellarRelayConfigProblem(process.env);
    if (problem) console.warn(`stellar-relay serverless disabled: ${problem}`);
  }
  return (g.__batinServerlessStellarRelay = relay);
}

/** Truthful availability for health: true only when both split keys are
 *  present, valid and distinct (and pool/RPC config parses). */
export function stellarRelayConfigured(): boolean {
  return stellarRelay() !== null;
}

/** Public Stellar role addresses for health (relayer != ASP is enforced
 *  in serverless-stellar-core; same-account config never builds). */
export function stellarKeyRoles(): { relayer: string | null; aspPoster: string | null; separated: boolean } {
  const relay = stellarRelay();
  if (!relay) return { relayer: null, aspPoster: null, separated: false };
  const info = relay.info();
  return {
    relayer: info.relayer,
    aspPoster: info.aspPoster,
    separated: info.relayer !== info.aspPoster,
  };
}
