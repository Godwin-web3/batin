import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../src/keys.ts";
import { signAuth, verifyAuth, signShieldAuth, verifyShieldAuth } from "../src/auth.ts";

test("view-key auth verifies only for the right address, domain and message", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress(keys);
  const sig = signAuth(keys.viewKey, "batin-payslip-v1", "amount 10");
  assert.equal(verifyAuth(address, "batin-payslip-v1", "amount 10", sig), true);
  assert.equal(verifyAuth(address, "batin-payslip-v1", "amount 10000", sig), false);
  assert.equal(verifyAuth(address, "batin-shield-address-v1", "amount 10", sig), false);
  const other = encodeAddress(deriveKeys(generateSeed()));
  assert.equal(verifyAuth(other, "batin-payslip-v1", "amount 10", sig), false);
  assert.equal(verifyAuth(address, "batin-payslip-v1", "amount 10", "garbage"), false);
  assert.equal(verifyAuth(address, "batin-payslip-v1", "amount 10", undefined), false);
});

test("shield auth is bound to action, slot and a fresh timestamp", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress(keys);
  const now = Date.now();
  const auth = signShieldAuth(keys.viewKey, address, "rotate-standing", "", now);
  assert.equal(verifyShieldAuth(address, "rotate-standing", "", auth, now), true);
  // A signature for one action cannot be replayed as another.
  assert.equal(verifyShieldAuth(address, "fresh", "", auth, now), false);
  assert.equal(verifyShieldAuth(address, "expire", "slot1", auth, now), false);
  // Stale signatures are refused.
  assert.equal(verifyShieldAuth(address, "rotate-standing", "", auth, now + 10 * 60_000), false);
  // No signature / wrong signer refused.
  assert.equal(verifyShieldAuth(address, "rotate-standing", "", undefined, now), false);
  const attacker = deriveKeys(generateSeed());
  const forged = signShieldAuth(attacker.viewKey, address, "rotate-standing", "", now);
  assert.equal(verifyShieldAuth(address, "rotate-standing", "", forged, now), false);
});
