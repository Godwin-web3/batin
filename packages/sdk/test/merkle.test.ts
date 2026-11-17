import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPoseidon } from "circomlibjs";
import {
  IncrementalMerkleTree, computeZeros, fullTreeRoot, merkleProof, verifyMerkleProof,
} from "../src/merkle.ts";
import { FIELD, ZERO_LEAF, TREE_DEPTH, deriveTag } from "../src/constants.ts";
import {
  OUTPUTS, buildMerkleVectors, buildPoseidonVectors, buildZerosSolidity, json, testLeaf,
} from "../scripts/gen-vectors.ts";

const circom = await buildPoseidon();
const refHash = (a: bigint, b: bigint): bigint => circom.F.toObject(circom([a, b])) as bigint;
const vec = JSON.parse(readFileSync(OUTPUTS.merkle, "utf8"));

test("committed vector files and generated Solidity are byte-identical to a fresh regeneration", () => {
  assert.equal(readFileSync(OUTPUTS.poseidon, "utf8"), json(buildPoseidonVectors()));
  assert.equal(readFileSync(OUTPUTS.merkle, "utf8"), json(buildMerkleVectors()));
  assert.equal(readFileSync(OUTPUTS.zerosSol, "utf8"), buildZerosSolidity());
});

test("zeros chain recomputed with circomlibjs matches", () => {
  let z = ZERO_LEAF;
  const zeros = computeZeros(32);
  assert.equal(zeros[0], z);
  for (let i = 1; i <= 32; i++) {
    z = refHash(z, z);
    assert.equal(zeros[i], z, `zeros[${i}]`);
  }
  assert.equal(BigInt(vec.emptyRoot), zeros[TREE_DEPTH]);
});

test("empty tree root = zeros[depth] and is a known root; 0 is never known", () => {
  const t = new IncrementalMerkleTree(TREE_DEPTH);
  assert.equal(t.root, BigInt(vec.emptyRoot));
  assert.ok(t.isKnownRoot(t.root));
  assert.ok(!t.isKnownRoot(0n));
});

test("frontier tree equals full-layer reference after every one of 33 inserts", () => {
  const t = new IncrementalMerkleTree(TREE_DEPTH);
  const leaves: bigint[] = [];
  for (let i = 0; i < 33; i++) {
    leaves.push(testLeaf(i));
    t.insert(leaves[i]);
    assert.equal(t.root, fullTreeRoot(leaves, TREE_DEPTH), `after ${i + 1}`);
    assert.equal(t.root, BigInt(vec.rootsAfterSingleInsert[i]));
  }
});

test("insertPair equals two single inserts and matches vectors", () => {
  const p = new IncrementalMerkleTree(TREE_DEPTH);
  for (let i = 0; i < 32; i += 2) {
    p.insertPair(testLeaf(i), testLeaf(i + 1));
    assert.equal(p.root, BigInt(vec.rootsAfterSingleInsert[i + 1]));
    assert.equal(p.root, BigInt(vec.rootsAfterPairInsert[i / 2]));
  }
});

test("insertPair at an odd index is rejected", () => {
  const t = new IncrementalMerkleTree(4);
  t.insert(1n);
  assert.throws(() => t.insertPair(2n, 3n), /even/);
});

test("all historical roots stay known forever (no window)", () => {
  const t = new IncrementalMerkleTree(TREE_DEPTH);
  for (const leaf of vec.leaves) t.insert(BigInt(leaf));
  for (const r of vec.rootsAfterSingleInsert) assert.ok(t.isKnownRoot(BigInt(r)));
  assert.ok(t.isKnownRoot(BigInt(vec.emptyRoot)));
  assert.ok(!t.isKnownRoot(deriveTag("not a root")));
});

test("Merkle proofs from vectors verify, and a tampered path fails", () => {
  for (const pv of vec.proofs) {
    const p = {
      leaf: BigInt(pv.leaf), leafIndex: pv.leafIndex, pathIndices: pv.pathIndices,
      pathElements: pv.pathElements.map(BigInt), root: BigInt(pv.root),
    };
    assert.ok(verifyMerkleProof(p));
    assert.equal(p.root, BigInt(vec.rootsAfterSingleInsert.at(-1)));
    const bad = { ...p, pathElements: [...p.pathElements] };
    bad.pathElements[3] = (bad.pathElements[3] + 1n) % FIELD;
    assert.ok(!verifyMerkleProof(bad));
  }
  const leaves = vec.leaves.map(BigInt);
  assert.deepEqual(merkleProof(leaves, 32, TREE_DEPTH).root, BigInt(vec.rootsAfterSingleInsert.at(-1)));
});

test("small tree (depth 3) fills at 8 leaves and then rejects inserts", () => {
  const s = new IncrementalMerkleTree(3);
  assert.equal(s.root, BigInt(vec.smallTree.emptyRoot));
  for (let i = 0; i < 8; i++) {
    s.insert(testLeaf(i));
    assert.equal(s.root, BigInt(vec.smallTree.rootsAfterSingleInsert[i]));
  }
  assert.throws(() => s.insert(1n), /full/);
  const p = new IncrementalMerkleTree(3);
  for (let i = 0; i < 6; i += 2) p.insertPair(testLeaf(i), testLeaf(i + 1));
  p.insertPair(testLeaf(6), testLeaf(7));
  assert.throws(() => p.insertPair(1n, 2n), /full/);
});

test("non-canonical leaves are rejected", () => {
  const t = new IncrementalMerkleTree(TREE_DEPTH);
  assert.throws(() => t.insert(FIELD), RangeError);
  assert.throws(() => t.insertPair(1n, FIELD), RangeError);
  assert.equal(t.nextIndex, 0);
});
