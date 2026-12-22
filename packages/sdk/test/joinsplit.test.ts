import { test } from "node:test";
import assert from "node:assert/strict";
import {
  encodeExtAmount, extDataHash, randomField, dummyInput, buildJoinSplit, noteCommitment, ownerPub,
  FIELD, ASSET_NONE, ASSET_USDC, LEGACY_TREE_DEPTH, MAINNET_TREE_DEPTH, LEVELS, computeZeros,
} from "../src/index.ts";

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

test("depth: default witness is depth 27, legacy depth 20 explicit, dummy-only private spend refused", () => {
  assert.equal(LEVELS, MAINNET_TREE_DEPTH);
  assert.equal(MAINNET_TREE_DEPTH, 27);
  assert.equal(LEGACY_TREE_DEPTH, 20);
  const z = "0x0000000000000000000000000000000000000000";
  const extData = { recipient: z, relayer: z, encryptedOutput0: new Uint8Array(113), encryptedOutput1: new Uint8Array(113) };
  const pool = "0x00000000000000000000000000000000000ba710";
  const note = (amount: bigint, blinding: bigint) => ({ tokenId: ASSET_USDC, amount, ownerPub: ownerPub(7n), blinding });
  const shield = (depth?: number) => buildJoinSplit({
    depth, leaves: [], tokenId: ASSET_USDC, inputs: [dummyInput(ASSET_USDC), dummyInput(ASSET_USDC)],
    outputs: [note(5n, 11n), note(0n, 12n)], extAmount: 5n, fee: 0n, publicAssetId: ASSET_USDC,
    chainId: 1328n, pool, extData,
  });
  const w27 = shield();
  assert.equal((w27.input.inPathElements as string[][])[0].length, 27);
  assert.equal(w27.publicSignals[0], computeZeros(27)[27]);
  const w20 = shield(LEGACY_TREE_DEPTH);
  assert.equal((w20.input.inPathElements as string[][])[0].length, 20);
  assert.equal(w20.publicSignals[0], computeZeros(20)[20]);
  assert.throws(() => buildJoinSplit({
    leaves: [], tokenId: ASSET_USDC, inputs: [dummyInput(ASSET_USDC), dummyInput(ASSET_USDC)],
    outputs: [note(0n, 13n), note(0n, 14n)], extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE,
    chainId: 1328n, pool, extData,
  }), /dummy-only/);
  // Shield is dummy-only: extAmount > 0 must not also burn a real note
  // (shield callers account only for extAmount). Dave finding 4.
  const real = { note: note(10n, 15n), spendKey: 7n, leafIndex: 0 };
  assert.throws(() => buildJoinSplit({
    leaves: [noteCommitment(real.note)], tokenId: ASSET_USDC,
    inputs: [real, dummyInput(ASSET_USDC)],
    outputs: [note(5n, 16n), note(10n, 17n)], extAmount: 5n, fee: 0n, publicAssetId: ASSET_USDC,
    chainId: 1328n, pool, extData,
  }), /shield must use dummy inputs only/);
  // Same real input stays fine for transfer (extAmount = 0) and
  // unshield/exit shapes (extAmount < 0).
  for (const [extAmount, publicAssetId, out] of [[0n, ASSET_NONE, 10n], [-5n, ASSET_USDC, 5n]] as const) {
    const w = buildJoinSplit({
      leaves: [noteCommitment(real.note)], tokenId: ASSET_USDC,
      inputs: [real, dummyInput(ASSET_USDC)],
      outputs: [note(out, 18n), note(0n, 19n)], extAmount, fee: 0n, publicAssetId,
      chainId: 1328n, pool, extData,
    });
    assert.equal(w.publicSignals[5], encodeExtAmount(extAmount));
  }
});
