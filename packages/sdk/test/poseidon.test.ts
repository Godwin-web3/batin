import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPoseidon } from "circomlibjs"; // GPL-3.0: test-only cross-check, never shipped
import { poseidon, hashPair, noteCommitment, nullifier, ownerPub, assertAmount } from "../src/poseidon.ts";
import { FIELD, deriveTag, TAG_OWNER, TAG_COMMITMENT, TAG_NULLIFIER, ZERO_LEAF } from "../src/constants.ts";
import { OUTPUTS } from "../scripts/gen-vectors.ts";

const circom = await buildPoseidon();
const ref = (xs: bigint[]): bigint => circom.F.toObject(circom(xs)) as bigint;

test("poseidon-lite matches circomlibjs for arities 1..5 on 50 inputs each", () => {
  for (let arity = 1; arity <= 5; arity++) {
    for (let i = 0; i < 50; i++) {
      const xs = Array.from({ length: arity }, (_, j) => deriveTag(`x/${arity}/${i}/${j}`));
      assert.equal(poseidon(xs), ref(xs), `arity ${arity} case ${i}`);
    }
  }
});

test("edge inputs match circomlibjs: 0, 1, r-1", () => {
  for (const xs of [[0n, 0n], [1n, 2n], [FIELD - 1n, FIELD - 1n], [0n], [FIELD - 1n]]) {
    assert.equal(poseidon(xs), ref(xs));
  }
});

test("known circomlib reference value Poseidon([1,2])", () => {
  assert.equal(
    hashPair(1n, 2n),
    7853200120776062878684798364095072458815029376092732009249414926327459813530n,
  );
});

test("committed PoseidonT3 vectors equal fresh computation", () => {
  const v = JSON.parse(readFileSync(OUTPUTS.poseidon, "utf8"));
  assert.equal(BigInt(v.field), FIELD);
  assert.ok(v.vectors.length >= 16);
  for (const { a, b, out } of v.vectors) {
    assert.equal(hashPair(BigInt(a), BigInt(b)), BigInt(out));
    assert.equal(ref([BigInt(a), BigInt(b)]), BigInt(out));
  }
});

test("non-canonical inputs are rejected, not reduced", () => {
  assert.throws(() => poseidon([FIELD, 0n]), RangeError);
  assert.throws(() => poseidon([-1n]), RangeError);
  assert.throws(() => poseidon([]), RangeError);
  assert.throws(() => poseidon([1n, 2n, 3n, 4n, 5n, 6n]), RangeError);
});

test("domain tags are distinct, canonical and documented values", () => {
  const tags = [TAG_OWNER, TAG_COMMITMENT, TAG_NULLIFIER, ZERO_LEAF];
  assert.equal(new Set(tags).size, tags.length);
  for (const t of tags) assert.ok(t > 0n && t < FIELD);
  assert.equal(ZERO_LEAF, 0x0beef61890a1891c1b2bee10cc24f967ca9fc65d26b5a9fcfc33216df6806e93n);
});

test("note helpers: commitment/nullifier/owner are tagged Poseidon and range-check amounts", () => {
  const spendKey = deriveTag("spend");
  const pub = ownerPub(spendKey);
  assert.equal(pub, ref([TAG_OWNER, spendKey]));
  const note = { tokenId: 2n, amount: 1_000_000n, ownerPub: pub, blinding: deriveTag("b") };
  const c = noteCommitment(note);
  assert.equal(c, ref([TAG_COMMITMENT, 2n, 1_000_000n, pub, note.blinding]));
  assert.equal(nullifier(c, 7n, spendKey), ref([TAG_NULLIFIER, c, 7n, spendKey]));
  assert.notEqual(nullifier(c, 7n, spendKey), nullifier(c, 8n, spendKey));
  assert.equal(assertAmount((1n << 96n) - 1n), (1n << 96n) - 1n);
  assert.throws(() => noteCommitment({ ...note, amount: 1n << 96n }), RangeError);
});
