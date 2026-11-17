// Poseidon over BN254 with the circomlib parameter set (x^5 S-box, 8 full rounds,
// partial rounds 56/57/56/60/60/63 for t = 2..7). Runtime implementation: poseidon-lite (MIT).
// circomlibjs (GPL-3.0) is used only in tests as an independent cross-check.
import { poseidon1, poseidon2, poseidon3, poseidon4, poseidon5 } from "poseidon-lite";
import { FIELD, TAG_COMMITMENT, TAG_NULLIFIER, TAG_OWNER, AMOUNT_BITS } from "./constants.ts";

export function assertField(x: bigint, name = "value"): bigint {
  if (typeof x !== "bigint") throw new TypeError(`${name} must be a bigint`);
  if (x < 0n || x >= FIELD) throw new RangeError(`${name} is not a canonical BN254 field element`);
  return x;
}

const BY_ARITY = [undefined, poseidon1, poseidon2, poseidon3, poseidon4, poseidon5] as const;

/** Poseidon of 1..5 canonical field elements. Rejects (does not reduce) inputs >= r. */
export function poseidon(inputs: readonly bigint[]): bigint {
  const fn = BY_ARITY[inputs.length];
  if (!fn) throw new RangeError(`unsupported Poseidon arity ${inputs.length}`);
  inputs.forEach((x, i) => assertField(x, `input[${i}]`));
  return fn([...inputs]);
}

/** Merkle node hash. Untagged (Spec v2.1 section 3.3); matches PoseidonT3.hash in Solidity. */
export function hashPair(left: bigint, right: bigint): bigint {
  return poseidon([left, right]);
}

export function ownerPub(spendKey: bigint): bigint {
  return poseidon([TAG_OWNER, spendKey]);
}

export function assertAmount(x: bigint, name = "amount"): bigint {
  if (x < 0n || x >= 1n << AMOUNT_BITS) throw new RangeError(`${name} out of range [0, 2^96)`);
  return x;
}

export interface Note {
  tokenId: bigint;
  amount: bigint;
  ownerPub: bigint;
  blinding: bigint;
}

export function noteCommitment(n: Note): bigint {
  assertAmount(n.amount);
  return poseidon([TAG_COMMITMENT, n.tokenId, n.amount, n.ownerPub, n.blinding]);
}

export function nullifier(commitment: bigint, leafIndex: bigint, spendKey: bigint): bigint {
  return poseidon([TAG_NULLIFIER, commitment, leafIndex, spendKey]);
}
