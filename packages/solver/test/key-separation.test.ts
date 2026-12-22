// Key separation: one least-privilege key per role, legacy fallback during
// migration, strict split mode refuses shared/legacy/rescue keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { loadConfig } from "../src/config.ts";
import { assertKeySeparation, loadKeyConfig, loadRoleKey, roleAddress } from "../src/keys.ts";
import { BaseRelay, elysiumChain, ELYSIUM_POOL } from "../src/baseRelay.ts";
import { rolesInUse } from "../src/server.ts";

// Well-known Hardhat test keys. Never real funds.
const K = (n: number) => ("0x" + n.toString(16).padStart(2, "0").repeat(32)) as `0x${string}`;
const LEGACY = K(0x11), PAYOUT = K(0x22), RELAY = K(0x33), ASP = K(0x44), SWEEP = K(0x55);

test("legacy single key still resolves every role (migration fallback)", () => {
  const keys = loadKeyConfig({ SOLVER_EVM_PRIVATE_KEY: LEGACY });
  for (const role of ["payout", "cctp", "asp", "relay", "sweeper", "inventory"] as const) {
    assert.equal(loadRoleKey(keys, role), LEGACY);
  }
});

test("role key wins over legacy; other roles keep falling back", () => {
  const keys = loadKeyConfig({ SOLVER_EVM_PRIVATE_KEY: LEGACY, SOLVER_PAYOUT_PRIVATE_KEY: PAYOUT });
  assert.equal(loadRoleKey(keys, "payout"), PAYOUT);
  assert.equal(loadRoleKey(keys, "relay"), LEGACY);
  assert.notEqual(roleAddress(keys, "payout"), roleAddress(keys, "relay"));
});

test("split mode refuses legacy fallback and missing role keys", () => {
  const keys = loadKeyConfig({ SOLVER_EVM_PRIVATE_KEY: LEGACY, SOLVER_REQUIRE_SPLIT_KEYS: "1" });
  assert.throws(() => loadRoleKey(keys, "payout"), /SOLVER_REQUIRE_SPLIT_KEYS=1/);
});

test("split mode refuses two roles sharing one key", () => {
  const keys = loadKeyConfig({
    SOLVER_REQUIRE_SPLIT_KEYS: "1",
    SOLVER_RELAY_PRIVATE_KEY: RELAY, SOLVER_ASP_PRIVATE_KEY: RELAY,
  });
  assert.throws(() => assertKeySeparation(keys, ["relay", "asp"]), /same address/);
});

test("split mode passes with distinct role keys and reports public addresses", () => {
  const keys = loadKeyConfig({
    SOLVER_REQUIRE_SPLIT_KEYS: "1",
    SOLVER_PAYOUT_PRIVATE_KEY: PAYOUT, SOLVER_RELAY_PRIVATE_KEY: RELAY,
    SOLVER_ASP_PRIVATE_KEY: ASP, SOLVER_SWEEPER_PRIVATE_KEY: SWEEP,
  });
  const addrs = assertKeySeparation(keys, ["payout", "relay", "asp", "sweeper"]);
  assert.equal(addrs.payout, privateKeyToAccount(PAYOUT).address);
  assert.equal(new Set(Object.values(addrs)).size, 4);
});

test("rescue key material in hot env refuses to start; rescue address alone is fine", () => {
  assert.throws(() => loadKeyConfig({ SOLVER_RESCUE_PRIVATE_KEY: LEGACY }), /never be in the hot/);
  assert.throws(() => loadKeyConfig({ SOLVER_RESCUE_KEY_FILE: "/tmp/x" }), /never be in the hot/);
  const addr = privateKeyToAccount(LEGACY).address;
  const keys = loadKeyConfig({ SOLVER_RESCUE_ADDRESS: addr, SOLVER_REQUIRE_SPLIT_KEYS: "1", SOLVER_RELAY_PRIVATE_KEY: LEGACY });
  assert.throws(() => assertKeySeparation(keys, ["relay"]), /cold rescue owner/);
});

test("key files must be 0600 and env+file together is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-keys-"));
  const file = path.join(dir, "relay.key");
  fs.writeFileSync(file, RELAY, { mode: 0o644 });
  assert.throws(() => loadRoleKey(loadKeyConfig({ SOLVER_RELAY_KEY_FILE: file }), "relay"), /chmod 600/);
  fs.chmodSync(file, 0o600);
  assert.equal(loadRoleKey(loadKeyConfig({ SOLVER_RELAY_KEY_FILE: file }), "relay"), RELAY);
  assert.throws(
    () => loadRoleKey(loadKeyConfig({ SOLVER_RELAY_KEY_FILE: file, SOLVER_RELAY_PRIVATE_KEY: RELAY }), "relay"),
    /only one/,
  );
});

test("BaseRelay sponsor and ASP poster are different accounts when split", () => {
  const relay = new BaseRelay({
    relayPrivateKey: RELAY, aspPrivateKey: ASP,
    chain: elysiumChain, pool: ELYSIUM_POOL,
  });
  assert.equal(relay.relayer, privateKeyToAccount(RELAY).address);
  assert.equal(relay.aspPoster, privateKeyToAccount(ASP).address);
  assert.equal(relay.info().aspPoster, privateKeyToAccount(ASP).address);
  assert.notEqual(relay.relayer, relay.aspPoster);
});

test("rolesInUse reflects enabled features, demo uses none", () => {
  assert.deepEqual(rolesInUse(loadConfig({ DEMO_MODE: "1" })), []);
  const cfg = loadConfig({
    PRIVATE_BASE: "1", ELYSIUM_RELAY: "1", PRIVATE_CELO: "1", ROBINHOOD_RELAY: "1",
  });
  assert.deepEqual(new Set(rolesInUse(cfg)), new Set(["payout", "cctp", "relay", "asp", "inventory", "sweeper"]));
});

import { isProductionEnv } from "../src/keys.ts";
import { loadSeedConfig, resolveSeeds } from "../src/seeds.ts";
import { deriveShieldOperatorAddress } from "../src/shieldAddress.ts";

test("production detection: preview is not production, explicit env wins", () => {
  assert.equal(isProductionEnv({ VERCEL_ENV: "production", NODE_ENV: "production" }), true);
  assert.equal(isProductionEnv({ VERCEL_ENV: "preview", NODE_ENV: "production" }), false);
  assert.equal(isProductionEnv({ NODE_ENV: "production" }), true);
  assert.equal(isProductionEnv({ NODE_ENV: "development" }), false);
  assert.equal(isProductionEnv({ BATIN_ENV: "production", VERCEL_ENV: "preview" }), true);
  assert.equal(isProductionEnv({ BATIN_ENV: "staging", NODE_ENV: "production" }), false);
});

test("production forces split keys: legacy present or opt-out refuses startup", () => {
  assert.throws(
    () => loadKeyConfig({ NODE_ENV: "production", SOLVER_EVM_PRIVATE_KEY: LEGACY }),
    /legacy shared SOLVER_EVM/,
  );
  assert.throws(
    () => loadKeyConfig({ VERCEL_ENV: "production", SOLVER_REQUIRE_SPLIT_KEYS: "0", SOLVER_PAYOUT_PRIVATE_KEY: PAYOUT }),
    /SOLVER_REQUIRE_SPLIT_KEYS=0 in production/,
  );
  const keys = loadKeyConfig({ NODE_ENV: "production", SOLVER_PAYOUT_PRIVATE_KEY: PAYOUT });
  assert.equal(keys.production, true);
  assert.equal(keys.requireSplitKeys, true);
  assert.equal(loadRoleKey(keys, "payout"), PAYOUT);
  assert.throws(() => loadRoleKey(keys, "relay"), /Production:/);
  // Preview keeps the migration fallback.
  const preview = loadKeyConfig({ VERCEL_ENV: "preview", NODE_ENV: "production", SOLVER_EVM_PRIVATE_KEY: LEGACY });
  assert.equal(preview.production, false);
  assert.equal(loadRoleKey(preview, "relay"), LEGACY);
});

const SEED = (b: string) => b.repeat(32);

test("seed separation: production requires distinct quote/custody/prover", () => {
  const prod = (env: Record<string, string>) => loadSeedConfig({ NODE_ENV: "production", ...env });
  assert.throws(
    () => resolveSeeds(prod({ SOLVER_SEED_HEX: SEED("11") }), ["quote", "custody", "prover"]),
    /custody seed is not set/,
  );
  assert.throws(
    () => resolveSeeds(prod({
      SOLVER_SEED_HEX: SEED("11"), SOLVER_CUSTODY_SEED_HEX: SEED("11"), SOLVER_PROVER_SEED_HEX: SEED("33"),
    }), ["quote", "custody", "prover"]),
    /quote seed equals custody seed/,
  );
  const ok = resolveSeeds(prod({
    SOLVER_SEED_HEX: SEED("11"), SOLVER_CUSTODY_SEED_HEX: SEED("22"), SOLVER_PROVER_SEED_HEX: SEED("33"),
    SOLVER_CUSTODY_SEED_LEGACY_HEX: SEED("44"),
  }), ["quote", "custody", "prover"]);
  assert.equal(ok.separated, true);
  assert.ok(ok.legacyCustody);
  // Legacy custody equal to current custody is also refused in production.
  assert.throws(
    () => resolveSeeds(prod({
      SOLVER_SEED_HEX: SEED("11"), SOLVER_CUSTODY_SEED_HEX: SEED("22"), SOLVER_PROVER_SEED_HEX: SEED("33"),
      SOLVER_CUSTODY_SEED_LEGACY_HEX: SEED("22"),
    }), ["quote", "custody", "prover"]),
    /equals legacyCustody seed/,
  );
  // Migration: legacy custody == unchanged quote seed is allowed in
  // production (pre-split custody derived from it; sweep-only).
  const migrated = resolveSeeds(prod({
    SOLVER_SEED_HEX: SEED("11"), SOLVER_CUSTODY_SEED_HEX: SEED("22"), SOLVER_PROVER_SEED_HEX: SEED("33"),
    SOLVER_CUSTODY_SEED_LEGACY_HEX: SEED("11"),
  }), ["quote", "custody", "prover"]);
  assert.equal(migrated.separated, true);
  assert.ok(migrated.legacyCustody);
  // Non-production fallback still works (migration).
  const dev = resolveSeeds(loadSeedConfig({ SOLVER_SEED_HEX: SEED("11") }), ["quote", "custody", "prover"]);
  assert.equal(dev.separated, false);
});

test("custody seed rotation changes Sei/Stellar operator addresses", () => {
  const a = new Uint8Array(Buffer.from(SEED("22"), "hex"));
  const b = new Uint8Array(Buffer.from(SEED("44"), "hex"));
  const receiver = "batin1example";
  assert.notEqual(
    deriveShieldOperatorAddress(a, "sei", receiver),
    deriveShieldOperatorAddress(b, "sei", receiver),
  );
  assert.notEqual(
    deriveShieldOperatorAddress(a, "stellar", receiver),
    deriveShieldOperatorAddress(b, "stellar", receiver),
  );
  // Deterministic per seed.
  assert.equal(deriveShieldOperatorAddress(a, "sei", receiver), deriveShieldOperatorAddress(a, "sei", receiver));
});
