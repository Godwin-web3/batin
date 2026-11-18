// Batin protocol constants (Spec v2.1, section 3).
// The "sei-private-pay/v1/..." labels below are FROZEN protocol identifiers from before the
// rename to Batin. Changing them would change every tag, the zero leaf, the circuit constants,
// the trusted setup and the verifier, so they stay as-is (Spec v2.1 section 3.3).
// Every constant here is derived, not chosen: see deriveTag() and the spec.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { utf8ToBytes, bytesToHex } from "@noble/hashes/utils.js";

/** BN254 (alt_bn128) scalar field modulus r. All Poseidon inputs/outputs live in F_r. */
export const FIELD =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** keccak256(utf8(label)) interpreted big-endian, reduced mod r. */
export function deriveTag(label: string): bigint {
  return BigInt("0x" + bytesToHex(keccak_256(utf8ToBytes(label)))) % FIELD;
}

/** Domain tags: first input of every tagged in-circuit Poseidon call. */
export const TAG_OWNER = deriveTag("sei-private-pay/v1/owner");
export const TAG_COMMITMENT = deriveTag("sei-private-pay/v1/commitment");
export const TAG_NULLIFIER = deriveTag("sei-private-pay/v1/nullifier");

/** Value of an empty leaf. Nothing-up-my-sleeve, and not a reachable commitment. */
export const ZERO_LEAF = deriveTag("sei-private-pay/v1/zero-leaf");

/** Production tree depth (2^20 = 1,048,576 leaves = 524,288 two-output transactions). */
export const TREE_DEPTH = 20;
/** Largest depth the generated Solidity zeros table supports. */
export const MAX_DEPTH = 32;

/** Asset ids (Spec v2.1 section 2). 0 is reserved for "no public asset". */
export const ASSET_NONE = 0n;
export const ASSET_SEI = 1n;
export const ASSET_USDC = 2n;

/** Range-check width for amounts and fees. */
export const AMOUNT_BITS = 96n;
