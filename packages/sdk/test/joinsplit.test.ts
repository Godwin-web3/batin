import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeExtAmount, extDataHash, randomField, dummyInput, FIELD, ASSET_USDC } from "../src/index.ts";

test("extAmount field encoding: both signs and the 2^96 boundaries", () => {
  const lim = 1n << 96n;
  assert.equal(encodeExtAmount(0n), 0n);
  assert.equal(encodeExtAmount(5n), 5n);
  assert.equal(encodeExtAmount(-5n), FIELD - 5n);
  assert.equal(encodeExtAmount(lim - 1n), lim - 1n);
  assert.equal(encodeExtAmount(-(lim - 1n)), FIELD - (lim - 1n));
  assert.throws(() => encodeExtAmount(lim), RangeError);
  assert.throws(() => encodeExtAmount(-lim), RangeError);
});

test("extDataHash is canonical, input-sensitive, and rejects malformed addresses", () => {
  const z = "0x0000000000000000000000000000000000000000";
  const e = { recipient: z, relayer: z, encryptedOutput0: new Uint8Array(113), encryptedOutput1: new Uint8Array(113) };
  const h = extDataHash(e);
  assert.ok(h < FIELD);
  assert.notEqual(h, extDataHash({ ...e, relayer: "0x0000000000000000000000000000000000000001" }));
  const t = new Uint8Array(113); t[112] = 1;
  assert.notEqual(h, extDataHash({ ...e, encryptedOutput1: t }));
  assert.throws(() => extDataHash({ ...e, recipient: "0x1234" }), TypeError);
});

test("random field elements and dummy inputs are canonical and fresh", () => {
  const a = randomField(), b = randomField();
  assert.ok(a < FIELD && b < FIELD && a !== b);
  const d1 = dummyInput(ASSET_USDC), d2 = dummyInput(ASSET_USDC);
  assert.equal(d1.note.amount, 0n);
  assert.notEqual(d1.spendKey, d2.spendKey);
});
