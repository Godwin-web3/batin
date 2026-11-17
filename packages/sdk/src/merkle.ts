// Append-only incremental Merkle tree, frontier-only, mirroring
// packages/contracts/src/IncrementalMerkleTree.sol step for step.
import { hashPair, assertField } from "./poseidon.ts";
import { ZERO_LEAF, MAX_DEPTH } from "./constants.ts";

/** zeros[0] = ZERO_LEAF, zeros[i+1] = H(zeros[i], zeros[i]). zeros[d] is the empty root at depth d. */
export function computeZeros(depth: number = MAX_DEPTH): bigint[] {
  const z = [ZERO_LEAF];
  for (let i = 0; i < depth; i++) z.push(hashPair(z[i], z[i]));
  return z;
}

const ZEROS = computeZeros(MAX_DEPTH);

export class IncrementalMerkleTree {
  readonly depth: number;
  nextIndex = 0;
  root: bigint;
  /** Every root this tree has ever had, including the empty root. Mirrors knownRoots in Solidity. */
  readonly knownRoots = new Set<bigint>();
  private readonly filledSubtrees: bigint[];

  constructor(depth: number) {
    if (!Number.isInteger(depth) || depth < 1 || depth > MAX_DEPTH) throw new RangeError("bad depth");
    this.depth = depth;
    this.filledSubtrees = ZEROS.slice(0, depth);
    this.root = ZEROS[depth];
    this.knownRoots.add(this.root);
  }

  get capacity(): number {
    return 2 ** this.depth;
  }

  /** Insert one leaf; returns its index. */
  insert(leaf: bigint): number {
    assertField(leaf, "leaf");
    if (this.nextIndex >= this.capacity) throw new Error("tree full");
    const index = this.nextIndex;
    this.root = this.climb(leaf, 0, index);
    this.nextIndex = index + 1;
    this.knownRoots.add(this.root);
    return index;
  }

  /** Insert two leaves as siblings (one root update); returns the left leaf's index. */
  insertPair(left: bigint, right: bigint): number {
    assertField(left, "left");
    assertField(right, "right");
    const index = this.nextIndex;
    if (index % 2 !== 0) throw new Error("pair must start at an even index");
    if (index + 2 > this.capacity) throw new Error("tree full");
    this.root = this.climb(hashPair(left, right), 1, index >> 1);
    this.nextIndex = index + 2;
    this.knownRoots.add(this.root);
    return index;
  }

  isKnownRoot(root: bigint): boolean {
    return root !== 0n && this.knownRoots.has(root);
  }

  private climb(node: bigint, fromLevel: number, indexAtLevel: number): bigint {
    let cur = node;
    let idx = indexAtLevel;
    for (let level = fromLevel; level < this.depth; level++) {
      if ((idx & 1) === 0) {
        this.filledSubtrees[level] = cur;
        cur = hashPair(cur, ZEROS[level]);
      } else {
        cur = hashPair(this.filledSubtrees[level], cur);
      }
      idx >>= 1;
    }
    return cur;
  }
}

/** Reference implementation: build every layer from the full leaf list. Used to cross-check. */
export function buildLayers(leaves: readonly bigint[], depth: number): bigint[][] {
  if (leaves.length > 2 ** depth) throw new Error("too many leaves");
  const layers: bigint[][] = [leaves.map((l) => assertField(l, "leaf"))];
  for (let level = 0; level < depth; level++) {
    const prev = layers[level];
    const next: bigint[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      next.push(hashPair(prev[i], i + 1 < prev.length ? prev[i + 1] : ZEROS[level]));
    }
    layers.push(next);
  }
  return layers;
}

export function fullTreeRoot(leaves: readonly bigint[], depth: number): bigint {
  const top = buildLayers(leaves, depth)[depth];
  return top.length ? top[0] : ZEROS[depth];
}

export interface MerkleProof {
  leaf: bigint;
  leafIndex: number;
  pathElements: bigint[];
  /** pathIndices[i] = bit i of leafIndex (0 = node is a left child at level i). */
  pathIndices: number[];
  root: bigint;
}

export function merkleProof(leaves: readonly bigint[], leafIndex: number, depth: number): MerkleProof {
  if (leafIndex < 0 || leafIndex >= leaves.length) throw new RangeError("leaf index out of range");
  const layers = buildLayers(leaves, depth);
  const pathElements: bigint[] = [];
  const pathIndices: number[] = [];
  let idx = leafIndex;
  for (let level = 0; level < depth; level++) {
    const sib = idx ^ 1;
    pathElements.push(sib < layers[level].length ? layers[level][sib] : ZEROS[level]);
    pathIndices.push(idx & 1);
    idx >>= 1;
  }
  return { leaf: leaves[leafIndex], leafIndex, pathElements, pathIndices, root: layers[depth][0] };
}

export function verifyMerkleProof(p: MerkleProof): boolean {
  let cur = p.leaf;
  for (let i = 0; i < p.pathElements.length; i++) {
    cur = p.pathIndices[i] === 0 ? hashPair(cur, p.pathElements[i]) : hashPair(p.pathElements[i], cur);
  }
  return cur === p.root;
}
