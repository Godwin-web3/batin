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

/** Deployed testnet pools (all six chains, Dec 2026): depth 20.
 *  2^20 = 1,048,576 leaves = 524,288 two-output transactions. Existing pools
 *  and their proving artifacts stay at this depth; never silently repoint
 *  clients at a different depth for an already-deployed pool. */
export const LEGACY_TREE_DEPTH = 20;
export const TREE_DEPTH = LEGACY_TREE_DEPTH;
/** Mainnet-candidate pool depth (phase 1, feat/depth27-antispam).
 *  2^27 = 134,217,728 leaves = 67,108,864 two-output transactions.
 *  Chosen over 20 (fills too cheaply / too soon) and 28+ (proof-time jump
 *  hurts low-end phones). New pools only, with the depth-27 circuit and a
 *  ceremony verifier; see docs/depth27-antispam.md. */
export const MAINNET_TREE_DEPTH = 27;
/** Largest depth the generated Solidity zeros table supports. */
export const MAX_DEPTH = 32;

/** Asset ids (docs/multi-asset-pool.md). 0 is reserved for "no public
 *  asset" (private transfer hides the asset). Ids are semantic and shared
 *  across chains; each pool's constructor allowlist binds id -> token.
 *  Only 6-decimal stablecoins are allowlistable on mainnet pools. */
export const ASSET_NONE = 0n;
export const ASSET_NATIVE = 1n;
/** Legacy alias: id 1 was named for Sei; it is the chain's native asset. */
export const ASSET_SEI = ASSET_NATIVE;
export const ASSET_USDC = 2n;
export const ASSET_USDG = 3n;
export const ASSET_CNGN = 4n;

/** Range-check width for amounts and fees. */
export const AMOUNT_BITS = 96n;

/** Archive/cache resource bounds (audit H7). Archives and local caches are
 *  untrusted hints: without caps, one poisoned entry with a huge leafIndex
 *  (or a giant event list / ciphertext) turns sync into an allocation DoS
 *  before any root check runs. These caps are deliberately far above the
 *  beta pool caps ($2,500/pool). The page cap applies to a single untrusted
 *  payload/page only; validated totals are paged (Duke B-04). Hitting a page
 *  cap drops that hint/page for RPC resync, never truncates history silently. */
export const MAX_POOL_LEAVES = 2 ** MAINNET_TREE_DEPTH;
/** Hard cap for ONE untrusted archive/cache/RPC page (Duke B-04). A validated
 *  pool history may exceed this in total: sync merges/scans bounded pages,
 *  so crossing 100k events does not stop every wallet. */
export const MAX_ARCHIVE_EVENTS = 100_000;
export const MAX_EVENT_PAGE = MAX_ARCHIVE_EVENTS;
export const MAX_ARCHIVE_BYTES = 48 * 1024 * 1024;
/** Real note ciphertexts are 113 bytes (noteenc.ts); allow format headroom. */
export const MAX_CIPHERTEXT_BYTES = 512;
