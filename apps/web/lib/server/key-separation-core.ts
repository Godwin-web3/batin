// Fail-closed split keys for the serverless modules (audit 2026-12-22 H2).
//
// Before: split role env vars existed, but the legacy shared key
// (SOLVER_EVM_PRIVATE_KEY) silently filled every role in the serverless
// relay/shield/quotes modules, and relay == ASP was only a warning. One
// leaked hot key was sponsor + ASP + sweeper + payout + inventory.
//
// After: in production, every module resolves only its own role key, the
// legacy shared key fills nothing, and any two roles resolving to the
// same address disable the affected module (fail closed, health reports
// the problem by env name, never by value). Outside production the
// migration fallback keeps working with warnings, so previews/local dev
// are unchanged.
//
// "Production" mirrors packages/solver/src/keys.ts isProductionEnv:
// BATIN_ENV/SOLVER_ENV wins, then VERCEL_ENV (preview is NOT production
// even though NODE_ENV=production there), then NODE_ENV. This file is
// pure (no server-only imports) so tests can drive it directly; it
// imports the solver's isProductionEnv to keep one definition.
import { privateKeyToAccount } from "viem/accounts";
import { isProductionEnv } from "../../../../packages/solver/src/keys.ts";

export { isProductionEnv };

export type Env = Record<string, string | undefined>;

export function parseEvmKey(raw: string | undefined): `0x${string}` | null {
  const v = raw?.trim();
  if (!v) return null;
  const k = v.startsWith("0x") ? v : `0x${v}`;
  return /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as `0x${string}`) : null;
}

export function evmAddress(key: `0x${string}` | null): string | null {
  return key ? privateKeyToAccount(key).address : null;
}

export interface RoleResolution {
  key: `0x${string}` | null;
  address: string | null;
  /** Which env name supplied the key (name only, safe to publish). */
  source: string | null;
  /** True when the key came from a legacy/shared fallback name. */
  legacy: boolean;
}

/**
 * Resolve one role's key from its own env names, then (non-production
 * only) legacy fallback names. In production a legacy-only role resolves
 * to null: the module must disable itself rather than run shared.
 */
export function resolveRoleKey(
  env: Env,
  roleNames: readonly string[],
  legacyNames: readonly string[] = [],
): RoleResolution {
  const production = isProductionEnv(env);
  for (const name of roleNames) {
    const key = parseEvmKey(env[name]);
    if (key) return { key, address: evmAddress(key), source: name, legacy: false };
  }
  for (const name of legacyNames) {
    const key = parseEvmKey(env[name]);
    if (key) {
      if (production) return { key: null, address: evmAddress(key), source: name, legacy: true };
      return { key, address: evmAddress(key), source: name, legacy: true };
    }
  }
  return { key: null, address: null, source: null, legacy: false };
}

export interface RoleProblem {
  roles: [string, string];
  problem: string;
}

/** Duplicate-address problems across resolved roles (env names only). */
export function duplicateRoleProblems(
  resolved: Record<string, RoleResolution>,
): RoleProblem[] {
  const problems: RoleProblem[] = [];
  // Legacy-resolved roles are flagged separately; counting them here
  // would double-report the same shared key as a duplicate pair.
  const entries = Object.entries(resolved).filter(([, r]) => r.address && !r.legacy);
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const [aRole, a] = entries[i];
      const [bRole, b] = entries[j];
      if (a.address!.toLowerCase() === b.address!.toLowerCase()) {
        problems.push({
          roles: [aRole, bRole],
          problem: `${aRole} (${a.source}) and ${bRole} (${b.source}) resolve to the same address; split keys required`,
        });
      }
    }
  }
  return problems;
}

/** All EVM role env names across the serverless deployment, for the
 *  global health report. First name per role is the canonical
 *  BATIN_SOLVER_* / BATIN_* name; solver-process names are aliases. */
export const WEB_ROLE_ENV: Record<string, { role: string[]; legacy: string[] }> = {
  payout: { role: ["BATIN_SOLVER_PAYOUT_KEY", "SOLVER_PAYOUT_PRIVATE_KEY"], legacy: ["SOLVER_EVM_PRIVATE_KEY"] },
  cctp: { role: ["BATIN_SOLVER_CCTP_KEY", "SOLVER_CCTP_PRIVATE_KEY"], legacy: ["SOLVER_EVM_PRIVATE_KEY"] },
  inventory: { role: ["BATIN_SOLVER_INVENTORY_KEY", "SOLVER_INVENTORY_PRIVATE_KEY"], legacy: ["SOLVER_EVM_PRIVATE_KEY"] },
  asp: { role: ["BATIN_SOLVER_ASP_KEY", "SOLVER_ASP_PRIVATE_KEY", "SOLVER_ASP_KEY"], legacy: ["SOLVER_EVM_PRIVATE_KEY"] },
  relay: { role: ["BATIN_SOLVER_RELAY_KEY", "SOLVER_RELAY_PRIVATE_KEY", "SOLVER_RELAY_KEY"], legacy: ["SOLVER_EVM_PRIVATE_KEY"] },
  sweeper: { role: ["BATIN_SOLVER_SWEEPER_KEY", "SOLVER_SWEEPER_PRIVATE_KEY"], legacy: ["SOLVER_EVM_PRIVATE_KEY"] },
  seiRelayer: { role: ["BATIN_RELAYER_KEY"], legacy: [] },
  seiAsp: { role: ["BATIN_ASP_KEY"], legacy: [] },
  namesDesk: { role: ["BATIN_NAMES_DESK_KEY"], legacy: [] },
};

export interface KeyRolesHealth {
  production: boolean;
  /** True when every configured role has its own distinct address and
   *  no role is on a legacy/shared key. */
  separated: boolean;
  /** Role -> public address (null when unconfigured). Safe to publish. */
  roles: Record<string, string | null>;
  /** Env-name-only problems (duplicates, legacy-in-production). */
  problems: string[];
}

/** Global key-role health for /api/status and solver health. Addresses
 *  and env names only; never key material. */
export function keyRolesHealth(env: Env): KeyRolesHealth {
  const production = isProductionEnv(env);
  const resolved: Record<string, RoleResolution> = {};
  for (const [role, names] of Object.entries(WEB_ROLE_ENV)) {
    resolved[role] = resolveRoleKey(env, names.role, names.legacy);
  }
  const problems = duplicateRoleProblems(resolved).map((p) => p.problem);
  if (production) {
    for (const [role, r] of Object.entries(resolved)) {
      if (r.legacy && r.source) {
        problems.push(`${role} would fall back to legacy shared key ${r.source} in production; role disabled`);
      }
    }
    if (parseEvmKey(env.SOLVER_EVM_PRIVATE_KEY)) {
      problems.push("legacy shared SOLVER_EVM_PRIVATE_KEY present in production; remove it");
    }
  }
  const configured = Object.values(resolved).filter((r) => r.address);
  const separated =
    problems.length === 0 &&
    configured.every((r) => !r.legacy) &&
    new Set(configured.map((r) => r.address!.toLowerCase())).size === configured.length;
  return {
    production,
    separated,
    roles: Object.fromEntries(Object.entries(resolved).map(([role, r]) => [role, r.address])),
    problems,
  };
}

/** Seed separation health (booleans only; seed values never leave env).
 *  Quote/custody/prover seeds must be pairwise distinct in production. */
export function seedSeparationHealth(env: Env): {
  production: boolean;
  quoteConfigured: boolean;
  custodyConfigured: boolean;
  proverConfigured: boolean;
  legacyCustodyConfigured: boolean;
  separated: boolean;
  problems: string[];
} {
  const production = isProductionEnv(env);
  const norm = (v: string | undefined) => {
    const t = v?.trim().toLowerCase().replace(/^0x/, "");
    return t && /^[0-9a-f]{64}$/.test(t) ? t : null;
  };
  const quote = norm(env.BATIN_SOLVER_SEED_HEX || env.SOLVER_SEED_HEX);
  const custody = norm(env.BATIN_SOLVER_CUSTODY_SEED_HEX || env.SOLVER_CUSTODY_SEED_HEX);
  const prover = norm(env.BATIN_SOLVER_PROVER_SEED_HEX || env.SOLVER_PROVER_SEED_HEX);
  const legacyCustody = norm(env.BATIN_SOLVER_CUSTODY_SEED_LEGACY_HEX || env.SOLVER_CUSTODY_SEED_LEGACY_HEX);
  const problems: string[] = [];
  const named: [string, string | null][] = [
    ["quote", quote], ["custody", custody], ["prover", prover], ["legacyCustody", legacyCustody],
  ];
  for (let i = 0; i < named.length; i++) {
    for (let j = i + 1; j < named.length; j++) {
      // Migration exception: before the split, custody derived from the
      // quote seed, so legacyCustody (sweep-only, never new registrations)
      // legitimately equals the unchanged quote seed during rotation.
      // It must still differ from the current custody and prover seeds.
      if (named[i][0] === "quote" && named[j][0] === "legacyCustody") continue;
      if (named[i][1] && named[i][1] === named[j][1]) {
        problems.push(`${named[i][0]} seed equals ${named[j][0]} seed; seeds must be distinct`);
      }
    }
  }
  if (production && quote && (!custody || !prover)) {
    problems.push("production requires separate custody and prover seeds (BATIN_SOLVER_CUSTODY_SEED_HEX / BATIN_SOLVER_PROVER_SEED_HEX)");
  }
  return {
    production,
    quoteConfigured: Boolean(quote),
    custodyConfigured: Boolean(custody),
    proverConfigured: Boolean(prover),
    legacyCustodyConfigured: Boolean(legacyCustody),
    separated: Boolean(quote && custody && prover) && problems.length === 0,
    problems,
  };
}
