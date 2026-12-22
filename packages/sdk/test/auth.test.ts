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

import { signTag, verifyTag } from "../src/tag.ts";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { B8, SUBORDER, mul, packPoint } from "../src/babyjub.ts";
import { b64url, concat, fromBE, toBE, utf8ToBytes } from "../src/bytes.ts";

test("auth and tag signatures cannot cross protocols", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress(keys);
  const tag = signTag(keys.viewKey, "ada", address);
  assert.equal(verifyTag(tag), true);
  // The tag signature is not an auth signature under any domain, including
  // the tag's own domain string (the pre-fix collision).
  assert.equal(verifyAuth(address, "batin-tag-v1", `batin-tag-v1\nada\n${address}`, tag.sig), false);
  // And auth signing refuses to mint under tag/name domains at all.
  assert.throws(() => signAuth(keys.viewKey, "batin-tag-v1", `batin-tag-v1\nada\n${address}`), TypeError);
  assert.throws(() => signAuth(keys.viewKey, "batin-name-v1", "x"), TypeError);
});

/** Forge a signature under the pre-separation challenge H(domain||R||A||msg). */
function legacySign(viewKey: bigint, domain: string, message: string): string {
  const msg = utf8ToBytes(message);
  const A = mul(B8, viewKey);
  const r = fromBE(keccak_256(concat(utf8ToBytes("legacy-test-nonce"), toBE(viewKey, 32), msg))) % SUBORDER;
  const R = mul(B8, r);
  const e = fromBE(keccak_256(concat(utf8ToBytes(domain), packPoint(R), packPoint(A), msg))) % SUBORDER;
  const s = (r + (e === 0n ? 1n : e) * viewKey) % SUBORDER;
  return b64url(concat(packPoint(R), toBE(s, 32)));
}

test("legacy payslip signatures still verify; legacy anything-else does not", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress(keys);
  assert.equal(verifyAuth(address, "batin-payslip-v1", "amount 10",
    legacySign(keys.viewKey, "batin-payslip-v1", "amount 10")), true);
  assert.equal(verifyAuth(address, "batin-receipt-v1", "amount 10",
    legacySign(keys.viewKey, "batin-receipt-v1", "amount 10")), false);
});
