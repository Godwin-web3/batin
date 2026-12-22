// Note encryption, Spec v2.1 section 8 (BabyJubJub ECDH -> HKDF-SHA256 -> ChaCha20-Poly1305).
//
//   E = e*B8, S = e*V
//   okm = HKDF-SHA256(ikm = pack(S), salt = "sei-private-pay/v1/note-enc", info = pack(E) || pack(V), L = 44)
//   key = okm[0..32], nonce = okm[32..44]
//   pt (64B) = kind || tokenId (1B) || amount (12B BE) || secret (32B BE) || 0x00 * 18
//   ad = "spp-note-v1" || uint256(chainId) || pool (20B) || cm (32B)
//   output = 0x01 || pack(E) || ct (64B) || tag (16B)  -> 113 bytes
//
// Stellar pool (src/stellar/*): same plaintext/KDF/ciphertext, only the AD
// differs (phase-1 divergence, established live on testnet):
//   ad = "spp-note-v1" || chainSignal (32B BE) || poolSignal (32B BE) || cm (32B)
// where the signals are the pool's binding_signals() (see stellar/binding.ts).
//
// kind 0x01 = ordinary note, secret = blinding.
// kind 0x02 = claim-link note (Gate 5 addition, Spec 8.1.1): secret = linkSecret, encrypted to the
//             SENDER's own viewPub so the sender can find and reclaim an unclaimed link after recovery.
// The frozen labels keep their original "sei-private-pay"/"spp" strings (Spec 3.3).
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { B8, mul, packPoint, unpackPoint, randomScalar, eqPoint, isPrimeOrderPoint, type Point } from "./babyjub.ts";
import { concat, toBE, fromBE, utf8ToBytes, from0x } from "./bytes.ts";
import { FIELD } from "./constants.ts";
import { noteCommitment, ownerPub as ownerPubOf, type Note } from "./poseidon.ts";
import { linkKeys } from "./link.ts";

export const CIPHERTEXT_LENGTH = 113;
export const OUTPUT_VERSION = 0x01;
export const KIND_NOTE = 0x01;
export const KIND_LINK = 0x02;
const SALT = utf8ToBytes("sei-private-pay/v1/note-enc");
const AD_LABEL = utf8ToBytes("spp-note-v1");
const AMOUNT_MAX = 1n << 96n;

export interface Plaintext {
  kind: number; // KIND_NOTE | KIND_LINK
  tokenId: bigint;
  amount: bigint;
  secret: bigint; // blinding (KIND_NOTE) or linkSecret (KIND_LINK)
}

export interface Binding {
  chainId: bigint;
  pool: string; // 0x address
  cm: bigint; // the output commitment this ciphertext is emitted with
}

export function associatedData(b: Binding): Uint8Array {
  const pool = from0x(b.pool);
  if (pool.length !== 20) throw new TypeError("pool must be a 20-byte address");
  return concat(AD_LABEL, toBE(b.chainId, 32), pool, toBE(b.cm, 32));
}

/** Stellar binding: the Soroban pool's binding signals instead of chainId/0x pool. */
export interface StellarBinding {
  chainSignal: bigint;
  poolSignal: bigint;
  cm: bigint; // the output commitment this ciphertext is emitted with
}

export function associatedDataStellar(b: StellarBinding): Uint8Array {
  return concat(AD_LABEL, toBE(b.chainSignal, 32), toBE(b.poolSignal, 32), toBE(b.cm, 32));
}

export function encodePlaintext(pt: Plaintext): Uint8Array {
  if (pt.kind !== KIND_NOTE && pt.kind !== KIND_LINK) throw new RangeError("bad kind");
  if (pt.tokenId < 0n || pt.tokenId > 255n) throw new RangeError("bad tokenId");
  if (pt.amount < 0n || pt.amount >= AMOUNT_MAX) throw new RangeError("bad amount");
  if (pt.secret < 0n || pt.secret >= (pt.kind === KIND_NOTE ? FIELD : 1n << 256n)) throw new RangeError("bad secret");
  return concat(Uint8Array.of(pt.kind), toBE(pt.tokenId, 1), toBE(pt.amount, 12), toBE(pt.secret, 32), new Uint8Array(18));
}

export function decodePlaintext(b: Uint8Array): Plaintext | null {
  if (b.length !== 64) return null;
  const kind = b[0];
  if (kind !== KIND_NOTE && kind !== KIND_LINK) return null;
  for (let i = 46; i < 64; i++) if (b[i] !== 0) return null;
  const secret = fromBE(b.subarray(14, 46));
  if (kind === KIND_NOTE && secret >= FIELD) return null;
  return { kind, tokenId: BigInt(b[1]), amount: fromBE(b.subarray(2, 14)), secret };
}

function kdf(S: Point, E: Point, V: Point) {
  const okm = hkdf(sha256, packPoint(S), SALT, concat(packPoint(E), packPoint(V)), 44);
  return { key: okm.slice(0, 32), nonce: okm.slice(32, 44) };
}

export interface Encrypted {
  output: Uint8Array; // 113 bytes
  e: bigint; // ephemeral scalar (kept in memory for the self-check, then discarded)
  E: Point;
  key: Uint8Array;
  nonce: Uint8Array;
  ad: Uint8Array;
}

function encryptWithAd(pt: Plaintext, V: Point, ad: Uint8Array, e: bigint): Encrypted {
  // Dave #8: never ECDH to an off-curve/small-subgroup viewPub, whoever built
  // the Address object. This is the choke point for EVM + Stellar plans.
  if (!isPrimeOrderPoint(V)) throw new TypeError("viewPub is not a valid subgroup point");
  const E = mul(B8, e);
  const S = mul(V, e);
  const { key, nonce } = kdf(S, E, V);
  const sealed = chacha20poly1305(key, nonce, ad).encrypt(encodePlaintext(pt));
  const output = concat(Uint8Array.of(OUTPUT_VERSION), packPoint(E), sealed);
  if (output.length !== CIPHERTEXT_LENGTH) throw new Error("internal: bad output length");
  return { output, e, E, key, nonce, ad };
}

/** Encrypt to viewPub V. `e` may be fixed for test vectors only. */
export function encryptNote(pt: Plaintext, V: Point, bind: Binding, e: bigint = randomScalar()): Encrypted {
  return encryptWithAd(pt, V, associatedData(bind), e);
}

/** Stellar variant of encryptNote (StellarBinding AD; everything else identical). */
export function encryptNoteStellar(
  pt: Plaintext, V: Point, bind: StellarBinding, e: bigint = randomScalar(),
): Encrypted {
  return encryptWithAd(pt, V, associatedDataStellar(bind), e);
}

const viewPointCache = new Map<bigint, Point>();
function viewPoint(viewKey: bigint): Point {
  let V = viewPointCache.get(viewKey);
  if (!V) {
    V = mul(B8, viewKey);
    if (viewPointCache.size >= 1024) viewPointCache.clear();
    viewPointCache.set(viewKey, V);
  }
  return V;
}

function decryptWithAd(output: Uint8Array, viewKey: bigint, ad: Uint8Array): Plaintext | null {
  if (!output || output.length !== CIPHERTEXT_LENGTH || output[0] !== OUTPUT_VERSION) return null;
  const E = unpackPoint(output.subarray(1, 33));
  if (!E) return null;
  const V = viewPoint(viewKey);
  const S = mul(E, viewKey);
  const { key, nonce } = kdf(S, E, V);
  try {
    const pt = chacha20poly1305(key, nonce, ad).decrypt(output.subarray(33));
    return decodePlaintext(pt);
  } catch {
    return null;
  }
}

/** Trial-decrypt with viewKey. Fails closed: any problem returns null. */
export function decryptNote(output: Uint8Array, viewKey: bigint, bind: Binding): Plaintext | null {
  return decryptWithAd(output, viewKey, associatedData(bind));
}

/** Stellar variant of decryptNote (StellarBinding AD). Fails closed. */
export function decryptNoteStellar(
  output: Uint8Array, viewKey: bigint, bind: StellarBinding,
): Plaintext | null {
  return decryptWithAd(output, viewKey, associatedDataStellar(bind));
}

/** The note a plaintext describes, given the owner it was meant for. */
export function plaintextToNote(pt: Plaintext, ownerPub: bigint): Note {
  if (pt.kind === KIND_LINK) {
    const lk = linkKeys(toBE(pt.secret, 32));
    return { tokenId: pt.tokenId, amount: pt.amount, ownerPub: ownerPubOf(lk.spendKey), blinding: lk.blinding };
  }
  return { tokenId: pt.tokenId, amount: pt.amount, ownerPub, blinding: pt.secret };
}

export class SelfCheckError extends Error {}

/**
 * Spec 8.2 mandatory sender self-check, run for every output before anything is signed or sent.
 * `recipientOwnerPub` is the owner the note is meant for (ignored for link notes, whose owner
 * derives from the link secret). If `ownViewKey` is given (output to self), the recipient path
 * (trial decryption with the view key) is exercised too.
 */
function selfCheckWithAd(
  enc: Encrypted, V: Point, recipientOwnerPub: bigint, cm: bigint, ad: Uint8Array,
  expected: Plaintext, ownViewKey: bigint | undefined,
  trialDecrypt: (output: Uint8Array, viewKey: bigint) => Plaintext | null,
): void {
  const out = enc.output;
  if (out.length !== CIPHERTEXT_LENGTH || out[0] !== OUTPUT_VERSION) throw new SelfCheckError("version/length");
  const E = unpackPoint(out.subarray(1, 33));
  if (!E || !eqPoint(E, mul(B8, enc.e))) throw new SelfCheckError("E does not match e*B8");
  const { key, nonce } = kdf(mul(V, enc.e), E, V);
  let raw: Uint8Array;
  try {
    raw = chacha20poly1305(key, nonce, ad).decrypt(out.subarray(33));
  } catch {
    throw new SelfCheckError("AEAD decryption failed");
  }
  const pt = decodePlaintext(raw);
  if (!pt || pt.kind !== expected.kind || pt.tokenId !== expected.tokenId || pt.amount !== expected.amount || pt.secret !== expected.secret) {
    throw new SelfCheckError("plaintext mismatch");
  }
  if (noteCommitment(plaintextToNote(pt, recipientOwnerPub)) !== cm) throw new SelfCheckError("commitment mismatch");
  if (ownViewKey !== undefined) {
    const viaScan = trialDecrypt(out, ownViewKey);
    if (!viaScan || noteCommitment(plaintextToNote(viaScan, recipientOwnerPub)) !== cm) {
      throw new SelfCheckError("recipient-path decryption failed");
    }
  }
}

export function selfCheck(
  enc: Encrypted, V: Point, recipientOwnerPub: bigint, bind: Binding, expected: Plaintext, ownViewKey?: bigint,
): void {
  selfCheckWithAd(enc, V, recipientOwnerPub, bind.cm, associatedData(bind), expected, ownViewKey,
    (out, vk) => decryptNote(out, vk, bind));
}

/** Stellar variant of selfCheck (StellarBinding AD; same Spec 8.2 checks). */
export function selfCheckStellar(
  enc: Encrypted, V: Point, recipientOwnerPub: bigint, bind: StellarBinding,
  expected: Plaintext, ownViewKey?: bigint,
): void {
  selfCheckWithAd(enc, V, recipientOwnerPub, bind.cm, associatedDataStellar(bind), expected, ownViewKey,
    (out, vk) => decryptNoteStellar(out, vk, bind));
}
