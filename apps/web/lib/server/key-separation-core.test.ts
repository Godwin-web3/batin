import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolveRoleKey, duplicateRoleProblems, keyRolesHealth, seedSeparationHealth,
} from "./key-separation-core.ts";
import { planQuotesEnv } from "./serverless-quotes-core.ts";

// Well-known test keys, never real funds.
const K = (b: string) => "0x" + b.repeat(32);
const LEGACY = K("11"), PAYOUT = K("22"), RELAY = K("33"), ASP = K("44");

test("production: legacy shared key fills no role; preview keeps fallback", () => {
  const prod = resolveRoleKey(
    { VERCEL_ENV: "production", SOLVER_EVM_PRIVATE_KEY: LEGACY },
    ["BATIN_SOLVER_RELAY_KEY"], ["SOLVER_EVM_PRIVATE_KEY"],
  );
  assert.equal(prod.key, null);
  assert.equal(prod.legacy, true);
  assert.ok(prod.address); // address still publishable for health
  const preview = resolveRoleKey(
    { VERCEL_ENV: "preview", NODE_ENV: "production", SOLVER_EVM_PRIVATE_KEY: LEGACY },
    ["BATIN_SOLVER_RELAY_KEY"], ["SOLVER_EVM_PRIVATE_KEY"],
  );
  assert.equal(preview.key, LEGACY);
  const own = resolveRoleKey(
    { VERCEL_ENV: "production", BATIN_SOLVER_RELAY_KEY: RELAY, SOLVER_EVM_PRIVATE_KEY: LEGACY },
    ["BATIN_SOLVER_RELAY_KEY"], ["SOLVER_EVM_PRIVATE_KEY"],
  );
  assert.equal(own.key, RELAY);
  assert.equal(own.legacy, false);
});

test("duplicate role addresses are reported by env name only", () => {
  const resolved = {
    relay: resolveRoleKey({ BATIN_SOLVER_RELAY_KEY: RELAY }, ["BATIN_SOLVER_RELAY_KEY"]),
    asp: resolveRoleKey({ BATIN_SOLVER_ASP_KEY: RELAY }, ["BATIN_SOLVER_ASP_KEY"]),
  };
  const problems = duplicateRoleProblems(resolved);
  assert.equal(problems.length, 1);
  assert.match(problems[0].problem, /BATIN_SOLVER_RELAY_KEY/);
  assert.ok(!problems[0].problem.includes(RELAY.slice(2, 20)));
});

test("keyRolesHealth publishes addresses, flags legacy in production", () => {
  const health = keyRolesHealth({
    VERCEL_ENV: "production",
    BATIN_SOLVER_PAYOUT_KEY: PAYOUT,
    BATIN_SOLVER_RELAY_KEY: RELAY,
    BATIN_SOLVER_ASP_KEY: ASP,
    SOLVER_EVM_PRIVATE_KEY: LEGACY,
  });
  assert.equal(health.production, true);
  assert.ok(health.roles.payout?.startsWith("0x"));
  assert.notEqual(health.roles.payout, health.roles.relay);
  assert.equal(health.separated, false);
  assert.ok(health.problems.some((p) => p.includes("SOLVER_EVM_PRIVATE_KEY")));
  const clean = keyRolesHealth({
    VERCEL_ENV: "production",
    BATIN_SOLVER_PAYOUT_KEY: PAYOUT,
    BATIN_SOLVER_RELAY_KEY: RELAY,
    BATIN_SOLVER_ASP_KEY: ASP,
  });
  assert.equal(clean.separated, true);
  assert.deepEqual(clean.problems, []);
});

test("seed separation health: reuse flagged, values never exposed", () => {
  const h = seedSeparationHealth({
    VERCEL_ENV: "production",
    BATIN_SOLVER_SEED_HEX: "aa".repeat(32),
    BATIN_SOLVER_CUSTODY_SEED_HEX: "aa".repeat(32),
  });
  assert.equal(h.separated, false);
  assert.ok(h.problems.some((p) => p.includes("quote seed equals custody seed")));
  assert.ok(!JSON.stringify(h).includes("aa".repeat(16)));
  // Migration: legacy custody == unchanged quote seed is allowed
  // (pre-split custody derived from it; sweep-only), fresh custody/prover.
  const migrated = seedSeparationHealth({
    VERCEL_ENV: "production",
    BATIN_SOLVER_SEED_HEX: "aa".repeat(32),
    BATIN_SOLVER_CUSTODY_SEED_HEX: "bb".repeat(32),
    BATIN_SOLVER_PROVER_SEED_HEX: "cc".repeat(32),
    BATIN_SOLVER_CUSTODY_SEED_LEGACY_HEX: "aa".repeat(32),
  });
  assert.equal(migrated.separated, true);
  assert.deepEqual(migrated.problems, []);
  assert.equal(migrated.legacyCustodyConfigured, true);
});

test("quotes plan: production legacy-only is unconfigured, duplicates gate", () => {
  const core = {
    SOLVER_HMAC_SECRET: "s",
    BATIN_SOLVER_SEED_HEX: "22".repeat(32),
    INVENTORY_84532: "1000",
  };
  const legacyOnly = planQuotesEnv(
    { ...core, VERCEL_ENV: "production", SOLVER_EVM_PRIVATE_KEY: LEGACY },
    { stateConfigured: true },
  );
  assert.equal(legacyOnly.configured, false);
  assert.ok(legacyOnly.coreMissing.includes("BATIN_SOLVER_PAYOUT_KEY"));
  assert.equal(legacyOnly.configEnv.SOLVER_EVM_PRIVATE_KEY, undefined);
  assert.equal(legacyOnly.configEnv.SOLVER_REQUIRE_SPLIT_KEYS, "1");

  const dup = planQuotesEnv(
    {
      ...core, VERCEL_ENV: "production",
      BATIN_SOLVER_PAYOUT_KEY: PAYOUT, PRIVATE_BASE: "1", BATIN_SOLVER_CCTP_KEY: PAYOUT,
    },
    { stateConfigured: true },
  );
  assert.equal(dup.configured, false);
  assert.ok(dup.coreMissing.some((m) => m.includes("same address")));
  assert.equal(dup.modes["private-base"].enabled, false);

  const ok = planQuotesEnv(
    {
      ...core, VERCEL_ENV: "production",
      BATIN_SOLVER_PAYOUT_KEY: PAYOUT, PRIVATE_BASE: "1", BATIN_SOLVER_CCTP_KEY: RELAY,
      BATIN_SOLVER_CUSTODY_SEED_HEX: "33".repeat(32),
      BATIN_SOLVER_PROVER_SEED_HEX: "44".repeat(32),
    },
    { stateConfigured: true },
  );
  assert.equal(ok.configured, true);
  assert.equal(ok.modes["private-base"].enabled, true);
  assert.ok(ok.keyRoles.roles.payout?.startsWith("0x"));
});
