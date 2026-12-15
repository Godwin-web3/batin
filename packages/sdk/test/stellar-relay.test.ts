import { test } from "node:test";
import assert from "node:assert/strict";
import {
  stellarProvedTxToJSON, stellarProvedTxFromJSON, deriveStellarDepositKeypair,
} from "../src/stellar/index.ts";

test("stellar relay tx JSON round-trip + validation", () => {
  const built = {
    plan: { extAmount: -5_000_000n, fee: 0n, publicAssetId: 2n, recipient: "GDVEU3DD4KOFECV66VIHWEZOYX4ZKR3WV27L464SIIPOU2IUI3JCZA57", relayer: "GDVEU3DD4KOFECV66VIHWEZOYX4ZKR3WV27L464SIIPOU2IUI3JCZA57" },
    witness: { root: 123n, nullifiers: [1n, 2n], commitments: [3n, 4n] },
    ciphertexts: [new Uint8Array([1, 2]), new Uint8Array([3])],
  } as never;
  const proved = {
    proofA: new Uint8Array(64).fill(1), proofB: new Uint8Array(128).fill(2),
    proofC: new Uint8Array(64).fill(3), publicSignals: [], proveMs: 1,
  };
  const back = stellarProvedTxFromJSON(stellarProvedTxToJSON(built, proved));
  assert.equal(back.built.plan.extAmount, -5_000_000n);
  assert.equal(back.built.witness.root, 123n);
  assert.deepEqual([...back.built.ciphertexts[0]], [1, 2]);
  assert.equal(back.proved.proofB.length, 128);
  assert.throws(() => stellarProvedTxFromJSON({ v: 1 }), /bad/);
  assert.throws(() => stellarProvedTxFromJSON({ ...(stellarProvedTxToJSON(built, proved) as object), recipient: "Gbad" }), /bad recipient/);
});

test("stellar deposit account derivation is deterministic per seed", () => {
  const a = deriveStellarDepositKeypair(new Uint8Array(32).fill(9));
  const b = deriveStellarDepositKeypair(new Uint8Array(32).fill(9));
  const c = deriveStellarDepositKeypair(new Uint8Array(32).fill(10));
  assert.equal(a.publicKey(), b.publicKey());
  assert.notEqual(a.publicKey(), c.publicKey());
  assert.match(a.publicKey(), /^G[A-Z2-7]{55}$/);
});
