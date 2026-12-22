// Least-privilege solver EVM keys (2026-12-22 key-separation).
//
// Before: ONE key (SOLVER_EVM_PRIVATE_KEY) was payout inventory, CCTP burner,
// legacy-pool ASP poster, wrapper rescue owner, relay sponsor + gas drip on
// five chains, shield-address sweeper / ShieldVault operator, and private-
// inventory shielder. One leak = every float + every operator power.
//
// After: one key per role. Each role key is loaded only by the component that
// needs it, holds only that role's float, and can be rotated independently
// (except the two immutable on-chain roles noted below).
//
//   payout     destination-chain USDC inventory transfers only
//   cctp       Sei unshield recipient + CCTP burn + wrapper.execute self-relay
//   asp        legacy-pool approve() only. IMMUTABLE poster on deployed
//              legacy pools = old solver address: until those pools retire,
//              this role must still be the old key or approvals revert.
//              Gen-3 pools have no ASP at all.
//   relay      sponsored transact + gas drip, gas floats only, no stablecoin
//   sweeper    shield-address escrow/vault/Sei sweeps + claimFee/refund.
//              Legacy ShieldVault operator is immutable = old solver address.
//   inventory  private-Elysium/BNB/Celo shield-from-inventory only
//   rescue     wrapper rescue() owner. COLD: never loaded by this process.
//              Only its public address is configured (SOLVER_RESCUE_ADDRESS)
//              for alerts/runbooks. Immutable owner on deployed wrapper.
//
// The Batin seed (SOLVER_SEED_*) and HMAC secret were already separate and
// stay separate; they are not EVM keys and never share material with these.
//
// Migration: SOLVER_EVM_PRIVATE_KEY / SOLVER_EVM_KEY_FILE remain as a legacy
// fallback for every role OUTSIDE production, with a loud warning per role
// that falls back. In production (audit 2026-12-22 H2) split keys are
// fail-closed and not opt-in: requireSplitKeys is forced on, the legacy
// shared key must not be present at all, and SOLVER_REQUIRE_SPLIT_KEYS=0
// is refused. "Production" = BATIN_ENV/SOLVER_ENV=production, or
// VERCEL_ENV=production, or (no Vercel env) NODE_ENV=production. Preview
// deployments (VERCEL_ENV=preview, NODE_ENV=production) are NOT production
// for this gate, so previews keep the migration fallback.

import { readFileSync, statSync } from "node:fs";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const KEY_ROLES = ["payout", "cctp", "asp", "relay", "sweeper", "inventory"] as const;
export type KeyRole = (typeof KEY_ROLES)[number];

export interface RoleKeySource {
  /** Hex key from env, or null. */
  privateKey: string | null;
  /** Path to a 0600 file containing the hex key, or null. */
  keyFile: string | null;
}

export interface SolverKeyConfig {
  /** Legacy single key: fallback for every role during migration (non-prod only). */
  legacy: RoleKeySource;
  roles: Record<KeyRole, RoleKeySource>;
  requireSplitKeys: boolean;
  /** Production deployment: split keys forced, legacy key refused. */
  production: boolean;
  /** Public address of the cold rescue owner. No key material, ever. */
  rescueAddress: string | null;
}

const ENV_PREFIX: Record<KeyRole, string> = {
  payout: "SOLVER_PAYOUT",
  cctp: "SOLVER_CCTP",
  asp: "SOLVER_ASP",
  relay: "SOLVER_RELAY",
  sweeper: "SOLVER_SWEEPER",
  inventory: "SOLVER_INVENTORY",
};

/** Production detection shared by solver + serverless modules. Explicit
 *  BATIN_ENV/SOLVER_ENV wins; then VERCEL_ENV (preview != production even
 *  though NODE_ENV=production there); then NODE_ENV. */
export function isProductionEnv(env: Record<string, string | undefined>): boolean {
  const explicit = (env.BATIN_ENV || env.SOLVER_ENV || "").toLowerCase();
  if (explicit) return explicit === "production";
  if (env.VERCEL_ENV) return env.VERCEL_ENV.toLowerCase() === "production";
  return (env.NODE_ENV || "").toLowerCase() === "production";
}

export function loadKeyConfig(env: Record<string, string | undefined>): SolverKeyConfig {
  const src = (prefix: string): RoleKeySource => ({
    privateKey: env[`${prefix}_PRIVATE_KEY`] || null,
    keyFile: env[`${prefix}_KEY_FILE`] || null,
  });
  const roles = Object.fromEntries(
    KEY_ROLES.map((r) => [r, src(ENV_PREFIX[r])]),
  ) as Record<KeyRole, RoleKeySource>;
  const rescueAddress = env.SOLVER_RESCUE_ADDRESS || null;
  if (rescueAddress && !/^0x[0-9a-fA-F]{40}$/.test(rescueAddress)) {
    throw new Error("SOLVER_RESCUE_ADDRESS must be a 20-byte hex address (public address only, never a key).");
  }
  if (env.SOLVER_RESCUE_PRIVATE_KEY || env.SOLVER_RESCUE_KEY_FILE) {
    throw new Error(
      "Refusing to start: rescue key material must never be in the hot solver environment. " +
      "Keep it cold/offline and set only SOLVER_RESCUE_ADDRESS here.",
    );
  }
  const production = isProductionEnv(env);
  const splitEnv = env.SOLVER_REQUIRE_SPLIT_KEYS?.toLowerCase();
  const splitRequested = splitEnv === "1" || splitEnv === "true";
  const legacy = src("SOLVER_EVM");
  if (production) {
    if (splitEnv === "0" || splitEnv === "false") {
      throw new Error(
        "Refusing to start: SOLVER_REQUIRE_SPLIT_KEYS=0 in production. " +
        "Split role keys are fail-closed in production (docs/solver-key-separation.md).",
      );
    }
    if (legacy.privateKey || legacy.keyFile) {
      throw new Error(
        "Refusing to start: legacy shared SOLVER_EVM_* key present in production. " +
        "Remove it and set one key per role (SOLVER_<ROLE>_KEY_FILE); the shared key " +
        "must not fill any role in production.",
      );
    }
  }
  return {
    legacy,
    roles,
    requireSplitKeys: production || splitRequested,
    production,
    rescueAddress,
  };
}

function readKey(source: RoleKeySource, label: string): Hex | null {
  let raw: string | null = null;
  if (source.privateKey && source.keyFile) {
    throw new Error(`${label}: set only one of the env key or the key file, not both.`);
  }
  if (source.privateKey) raw = source.privateKey.trim();
  else if (source.keyFile) {
    const mode = statSync(source.keyFile).mode & 0o777;
    if (mode & 0o077) {
      throw new Error(`${label}: key file ${source.keyFile} is group/world-readable (mode ${mode.toString(8)}); chmod 600 it.`);
    }
    raw = readFileSync(source.keyFile, "utf8").trim();
  }
  if (!raw) return null;
  const hex = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(`${label} private key must be 32 bytes of hex. Refusing to start.`);
  }
  return hex as Hex;
}

const warned = new Set<KeyRole>();

/**
 * Resolve one role's key: role-specific env first, legacy single key as
 * migration fallback. Throws when neither is set, or when split keys are
 * required and this role would fall back to the legacy key.
 */
export function loadRoleKey(keys: SolverKeyConfig, role: KeyRole): Hex {
  const own = readKey(keys.roles[role], `${ENV_PREFIX[role]}_*`);
  if (own) return own;
  if (keys.requireSplitKeys) {
    throw new Error(
      `${keys.production ? "Production" : "SOLVER_REQUIRE_SPLIT_KEYS=1"}: ` +
      `${ENV_PREFIX[role]}_KEY_FILE / ${ENV_PREFIX[role]}_PRIVATE_KEY is not set for the ${role} role. ` +
      `The legacy SOLVER_EVM_* fallback is refused in split/production mode.`,
    );
  }
  const legacy = readKey(keys.legacy, "SOLVER_EVM_*");
  if (!legacy) {
    throw new Error(
      `${role} role needs ${ENV_PREFIX[role]}_KEY_FILE (preferred) or ${ENV_PREFIX[role]}_PRIVATE_KEY; ` +
      `legacy SOLVER_EVM_* fallback is also unset. Testnet key only.`,
    );
  }
  if (!warned.has(role)) {
    warned.add(role);
    console.warn(
      `WARNING key-separation: ${role} role is using the legacy single SOLVER_EVM key. ` +
      `Give it its own ${ENV_PREFIX[role]}_KEY_FILE (see docs/solver-key-separation.md).`,
    );
  }
  return legacy;
}

/** Public address for a role key (safe to log / expose in info routes). */
export function roleAddress(keys: SolverKeyConfig, role: KeyRole): Hex {
  return privateKeyToAccount(loadRoleKey(keys, role)).address;
}

/**
 * Startup gate: resolve the roles a deployment actually uses and, in split
 * mode, refuse if any two share an address (same key pasted twice) or if a
 * hot role equals the cold rescue address. Returns role -> public address.
 */
export function assertKeySeparation(
  keys: SolverKeyConfig,
  rolesInUse: readonly KeyRole[],
): Partial<Record<KeyRole, Hex>> {
  const addresses: Partial<Record<KeyRole, Hex>> = {};
  for (const role of rolesInUse) addresses[role] = roleAddress(keys, role);
  if (keys.requireSplitKeys) {
    const seen = new Map<string, KeyRole>();
    for (const role of rolesInUse) {
      const addr = addresses[role]!.toLowerCase();
      const other = seen.get(addr);
      if (other) {
        throw new Error(
          `SOLVER_REQUIRE_SPLIT_KEYS=1 but ${other} and ${role} roles resolve to the same address ${addresses[role]}. ` +
          `Each role needs its own key.`,
        );
      }
      seen.set(addr, role);
      if (keys.rescueAddress && addr === keys.rescueAddress.toLowerCase()) {
        throw new Error(
          `SOLVER_REQUIRE_SPLIT_KEYS=1 but ${role} role key is the cold rescue owner address. ` +
          `The rescue key must stay offline; rotate the ${role} role to a fresh key.`,
        );
      }
    }
  }
  return addresses;
}
