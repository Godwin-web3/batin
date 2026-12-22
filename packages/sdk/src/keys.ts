// Account keys, wrapping and backup, Spec v2.1 section 9.
//   seed: 32 random bytes (the only long-term secret)
//   spendKey = OS2IP(HKDF-SHA256(seed, salt="sei-private-pay/v1/keys", info="spend", L=48)) mod r
//   viewKey  = OS2IP(HKDF-SHA256(seed, salt="sei-private-pay/v1/keys", info="view",  L=48)) mod l (reject 0)
//   authKey  = OS2IP(HKDF-SHA256(seed, salt="sei-private-pay/v1/keys", info="auth",  L=48)) mod l (reject 0)
// Authority separation (audit 2026-12-22): authKey signs name claim/move
// (BatinNames binds authPub), so the viewing key is never the name-move
// authority. The viewing key still decrypts notes and signs escrow escape
// + shield-registry auth, so it is NEVER shareable/exportable as a
// "read-only" key; see docs/security/view-key-authority.md. There is
// deliberately no view-key export API in this SDK.
// Keys are NEVER derived from signatures or WebAuthn assertions.
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { B8, mul, packPoint, unpackPoint, isPrimeOrderPoint, SUBORDER, type Point } from "./babyjub.ts";
import { concat, toBE, fromBE, b64url, fromB64url, randomBytes, utf8ToBytes, equalBytes } from "./bytes.ts";
import { FIELD } from "./constants.ts";
import { ownerPub as ownerPubOf } from "./poseidon.ts";

const KEY_SALT = utf8ToBytes("sei-private-pay/v1/keys");

export interface AccountKeys {
  spendKey: bigint;
  viewKey: bigint;
  /** Name claim/move authority. Separate from viewKey by construction. */
  authKey: bigint;
  ownerPub: bigint;
  viewPub: Point;
  authPub: Point;
}

export function generateSeed(): Uint8Array {
  return randomBytes(32);
}

export function deriveKeys(seed: Uint8Array): AccountKeys {
  if (seed.length !== 32) throw new TypeError("seed must be 32 bytes");
  const spendKey = fromBE(hkdf(sha256, seed, KEY_SALT, utf8ToBytes("spend"), 48)) % FIELD;
  const viewKey = fromBE(hkdf(sha256, seed, KEY_SALT, utf8ToBytes("view"), 48)) % SUBORDER;
  const authKey = fromBE(hkdf(sha256, seed, KEY_SALT, utf8ToBytes("auth"), 48)) % SUBORDER;
  if (viewKey === 0n || spendKey === 0n || authKey === 0n) throw new Error("degenerate seed (probability ~2^-250)");
  return {
    spendKey, viewKey, authKey,
    ownerPub: ownerPubOf(spendKey), viewPub: mul(B8, viewKey), authPub: mul(B8, authKey),
  };
}

// ------------------------------------------------------------------ receiving address
/** A receiving address is ONE unit: ownerPub || pack(viewPub), plus a 4-byte keccak checksum. */
export interface Address {
  ownerPub: bigint;
  viewPub: Point;
}
/**
 * Validate an object-form address exactly as decodeAddress validates the
 * string form (Dave #8): ownerPub a nonzero field element, viewPub a
 * canonical non-identity prime-order point. Every path that accepts an
 * Address object (encode, pay/shield plans via encryptNote, requests,
 * escrow derivation) must run this before any note is created for it —
 * otherwise ownerPub >= FIELD is silently reduced by Poseidon and a
 * small-subgroup viewPub makes the note key brute-forceable.
 */
export function validateAddress(a: Address): Address {
  if (!a || typeof a.ownerPub !== "bigint" || a.ownerPub <= 0n || a.ownerPub >= FIELD)
    throw new TypeError("ownerPub not in field");
  if (!isPrimeOrderPoint(a.viewPub))
    throw new TypeError("viewPub is not a valid subgroup point");
  return a;
}
export function encodeAddress(a: Address): string {
  validateAddress(a);
  const body = concat(toBE(a.ownerPub, 32), packPoint(a.viewPub));
  return "batin1" + b64url(concat(body, keccak_256(body).slice(0, 4)));
}
export function decodeAddress(s: string): Address {
  if (!s.startsWith("batin1")) throw new TypeError("not a Batin address");
  const raw = fromB64url(s.slice(6));
  if (raw.length !== 68) throw new TypeError("bad address length");
  const body = raw.subarray(0, 64);
  if (!equalBytes(raw.subarray(64), keccak_256(body).slice(0, 4))) throw new TypeError("bad address checksum");
  const ownerPub = fromBE(body.subarray(0, 32));
  if (ownerPub <= 0n || ownerPub >= FIELD) throw new TypeError("ownerPub not in field");
  const viewPub = unpackPoint(body.subarray(32));
  if (!viewPub) throw new TypeError("viewPub is not a valid subgroup point");
  return { ownerPub, viewPub };
}

// ------------------------------------------------------------------ wrapping
/** PRF eval input: SHA-256("sei-private-pay/v1/prf-wrap"). */
export const PRF_SALT = sha256(utf8ToBytes("sei-private-pay/v1/prf-wrap"));
const SEED_AD = utf8ToBytes("spp-seed-v1");
export const SCRYPT_PARAMS = { N: 2 ** 17, r: 8, p: 1, dkLen: 32 } as const;
/** Backups the wallet writes use 2^17. Unwrap accepts 2^14..2^20, and only powers of two. */
export const SCRYPT_N_MIN = 2 ** 14;
export const SCRYPT_N_MAX = 2 ** 20;

function assertScryptN(N: number) {
  if (!Number.isInteger(N) || N < SCRYPT_N_MIN || N > SCRYPT_N_MAX || (N & (N - 1)) !== 0) {
    throw new Error("unsupported scrypt parameters");
  }
}

async function aesGcm(mode: "encrypt" | "decrypt", key: Uint8Array, iv: Uint8Array, data: Uint8Array, ad: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, [mode]);
  const params = { name: "AES-GCM", iv: iv as BufferSource, additionalData: ad as BufferSource, tagLength: 128 };
  const out = mode === "encrypt" ? await crypto.subtle.encrypt(params, k, data as BufferSource) : await crypto.subtle.decrypt(params, k, data as BufferSource);
  return new Uint8Array(out);
}

export interface Wrapped { iv: string; ct: string } // base64url
export interface PassWrapped extends Wrapped { salt: string; N: number; r: number; p: number }

/** A WebAuthn PRF result is 32 bytes. Anything shorter is a broken or hostile
 *  authenticator/browser path: HKDF would still stretch it into a key, but
 *  with only that much entropy behind the seed, so refuse it outright. */
export function assertPrfOutput(prfOutput: Uint8Array): void {
  if (!(prfOutput instanceof Uint8Array) || prfOutput.length < 32) {
    throw new Error("passkey PRF output too short; refusing to seal or open the wallet with it");
  }
}
function assertCredentialId(credentialId: Uint8Array): void {
  if (!(credentialId instanceof Uint8Array) || credentialId.length === 0 || credentialId.length > 1024) {
    throw new Error("bad credential id");
  }
}

/** wrapKey = HKDF-SHA256(prfOutput, info="seed-wrap", L=32); AES-256-GCM, ad = "spp-seed-v1" || credentialId. */
export async function prfWrap(seed: Uint8Array, prfOutput: Uint8Array, credentialId: Uint8Array, iv = randomBytes(12)): Promise<Wrapped> {
  assertPrfOutput(prfOutput); assertCredentialId(credentialId);
  if (seed.length !== 32) throw new TypeError("seed must be 32 bytes");
  if (iv.length !== 12) throw new Error("iv must be 12 bytes");
  const wk = hkdf(sha256, prfOutput, undefined, utf8ToBytes("seed-wrap"), 32);
  return { iv: b64url(iv), ct: b64url(await aesGcm("encrypt", wk, iv, seed, concat(SEED_AD, credentialId))) };
}
export async function prfUnwrap(w: Wrapped, prfOutput: Uint8Array, credentialId: Uint8Array): Promise<Uint8Array> {
  assertPrfOutput(prfOutput); assertCredentialId(credentialId);
  const iv = fromB64url(w.iv); const ct = fromB64url(w.ct);
  // Exactly the 32-byte seed plus the 16-byte GCM tag; anything else is not a
  // seed wrap this app made (mirrors the passUnwrap shape check).
  if (iv.length !== 12 || ct.length !== 48) throw new Error("bad sealed seed shape");
  const wk = hkdf(sha256, prfOutput, undefined, utf8ToBytes("seed-wrap"), 32);
  const seed = await aesGcm("decrypt", wk, iv, ct, concat(SEED_AD, credentialId));
  if (seed.length !== 32) throw new Error("sealed blob did not contain a wallet seed");
  return seed;
}

/** passWrapped = AES-256-GCM(scrypt(passphrase, salt16, N=2^17, r=8, p=1), seed), ad = "spp-seed-v1" || "pass". */
export async function passWrap(
  seed: Uint8Array, passphrase: string, opts: { salt?: Uint8Array; iv?: Uint8Array; N?: number } = {},
): Promise<PassWrapped> {
  const salt = opts.salt ?? randomBytes(16);
  const iv = opts.iv ?? randomBytes(12);
  const N = opts.N ?? SCRYPT_PARAMS.N;
  assertScryptN(N);
  if (salt.length !== 16 || iv.length !== 12) throw new Error("unsupported scrypt parameters");
  const k = await scryptAsync(utf8ToBytes(passphrase.normalize("NFKC")), salt, { N, r: 8, p: 1, dkLen: 32 });
  const ct = await aesGcm("encrypt", k, iv, seed, concat(SEED_AD, utf8ToBytes("pass")));
  return { salt: b64url(salt), iv: b64url(iv), ct: b64url(ct), N, r: 8, p: 1 };
}
export async function passUnwrap(w: PassWrapped, passphrase: string): Promise<Uint8Array> {
  assertScryptN(w.N);
  if (w.r !== 8 || w.p !== 1) throw new Error("unsupported scrypt parameters");
  const salt = fromB64url(w.salt);
  const iv = fromB64url(w.iv);
  const ct = fromB64url(w.ct);
  // salt 16, iv 12, ciphertext is the 32-byte seed plus a 16-byte GCM tag
  if (salt.length !== 16 || iv.length !== 12 || ct.length !== 48) throw new Error("unsupported scrypt parameters");
  const k = await scryptAsync(utf8ToBytes(passphrase.normalize("NFKC")), salt, { N: w.N, r: w.r, p: w.p, dkLen: 32 });
  return aesGcm("decrypt", k, iv, ct, concat(SEED_AD, utf8ToBytes("pass")));
}

// ------------------------------------------------------------------ backup file
export interface BackupFile {
  format: "batin-backup";
  version: 1;
  createdAt: string;
  credentialId?: string; // base64url
  prfWrapped?: Wrapped;
  passWrapped: PassWrapped;
}

export async function makeBackup(
  seed: Uint8Array, passphrase: string, prf?: { credentialId: Uint8Array; prfOutput: Uint8Array }, scryptN?: number,
): Promise<BackupFile> {
  if (passphrase.length < 12) throw new Error("passphrase too short (min 12 characters)");
  const b: BackupFile = {
    format: "batin-backup", version: 1, createdAt: new Date().toISOString(),
    passWrapped: await passWrap(seed, passphrase, { N: scryptN }),
  };
  if (prf) {
    b.credentialId = b64url(prf.credentialId);
    b.prfWrapped = await prfWrap(seed, prf.prfOutput, prf.credentialId);
  }
  return b;
}

export async function restoreBackup(
  file: BackupFile, how: { passphrase: string } | { prfOutput: Uint8Array },
): Promise<Uint8Array> {
  if (file.format !== "batin-backup" || file.version !== 1) throw new Error("unknown backup format");
  if ("passphrase" in how) return passUnwrap(file.passWrapped, how.passphrase);
  if (!file.prfWrapped || !file.credentialId) throw new Error("backup has no passkey wrap");
  return prfUnwrap(file.prfWrapped, how.prfOutput, fromB64url(file.credentialId));
}

// ------------------------------------------------------------------ WebAuthn PRF (browser only)
// Untested in Node; to be measured on Godwin's phone. No QR codes: platform passkeys only.
export async function createPrfPasskey(rp: { id: string; name: string }, userName: string): Promise<{ credentialId: Uint8Array; prfOutput?: Uint8Array }> {
  const nav = (globalThis as any).navigator;
  const cred: any = await nav.credentials.create({
    publicKey: {
      rp, user: { id: randomBytes(16), name: userName, displayName: userName },
      challenge: randomBytes(32), pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required", authenticatorAttachment: "platform" },
      hints: ["client-device"],
      extensions: { prf: { eval: { first: PRF_SALT } } },
    },
  });
  const res = cred.getClientExtensionResults()?.prf?.results?.first;
  return { credentialId: new Uint8Array(cred.rawId), prfOutput: res ? new Uint8Array(res) : undefined };
}
export async function getPrfOutput(rpId: string, credentialId: Uint8Array): Promise<Uint8Array> {
  const nav = (globalThis as any).navigator;
  const a: any = await nav.credentials.get({
    publicKey: {
      rpId, challenge: randomBytes(32), userVerification: "required",
      allowCredentials: [{ type: "public-key", id: credentialId }],
      extensions: { prf: { eval: { first: PRF_SALT } } },
    },
  });
  const res = a.getClientExtensionResults()?.prf?.results?.first;
  if (!res) throw new Error("passkey did not return a PRF result: use the backup passphrase");
  return new Uint8Array(res);
}
