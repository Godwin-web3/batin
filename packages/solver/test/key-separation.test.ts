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
