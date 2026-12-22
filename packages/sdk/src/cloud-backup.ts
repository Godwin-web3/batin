// Passkey cloud backup, v1. The seed is sealed with the same PRF wrap the on-device vault uses
// (prfWrap: HKDF-SHA256(prfOutput, info="seed-wrap") -> AES-256-GCM, ad = "spp-seed-v1" || credentialId)
// and ONLY that sealed blob is stored server-side. The server never sees the seed, the PRF output,
// the decryption key, or even the credential id:
//   lookupId   = b64url(SHA-256("batin/passkey-backup/v1/lookup" || credentialId))
//   writeToken = b64url(HKDF-SHA256(prfOutput, info="batin/passkey-backup/v1/write-auth", L=32))
// The store binds sha256(writeToken) on first write; later writes/deletes must present the token,
// which only someone holding the passkey (able to produce the PRF output) can derive.
// Restore on a fresh device: discoverable-credential WebAuthn get with PRF eval gives back the
// credentialId + PRF output, the client derives lookupId, fetches the blob, unseals locally.
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { b64url, fromB64url, concat, utf8ToBytes } from "./bytes.ts";
import { assertPrfOutput, prfWrap, prfUnwrap, type Wrapped } from "./keys.ts";

export interface CloudBackupBlob {
  format: "batin-passkey-backup";
  version: 1;
  createdAt: string;
  prfWrapped: Wrapped;
}

const LOOKUP_PREFIX = utf8ToBytes("batin/passkey-backup/v1/lookup");
const WRITE_INFO = utf8ToBytes("batin/passkey-backup/v1/write-auth");

/** Unguessable store key for a credential. Reveals nothing about the credential id. */
export function cloudLookupId(credentialId: Uint8Array): string {
  return b64url(sha256(concat(LOOKUP_PREFIX, credentialId)));
}

/** Proof-of-passkey token for writes. Derived from the PRF output; never stored raw server-side. */
export function cloudWriteToken(prfOutput: Uint8Array): string {
  assertPrfOutput(prfOutput);
  return b64url(hkdf(sha256, prfOutput, undefined, WRITE_INFO, 32));
}

/** What the server stores to authorize later writes: sha256 of the token, hex. */
export function cloudWriteTokenHash(token: string): string {
  return [...sha256(utf8ToBytes(token))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function makeCloudBackup(
  seed: Uint8Array,
  prf: { credentialId: Uint8Array; prfOutput: Uint8Array },
): Promise<{ lookupId: string; writeToken: string; blob: CloudBackupBlob }> {
  if (seed.length !== 32) throw new TypeError("seed must be 32 bytes");
  const blob: CloudBackupBlob = {
    format: "batin-passkey-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    prfWrapped: await prfWrap(seed, prf.prfOutput, prf.credentialId),
  };
  // sanity: the seal must open before we upload it
  const back = await prfUnwrap(blob.prfWrapped, prf.prfOutput, prf.credentialId);
  if (back.length !== 32 || back.some((b, i) => b !== seed[i])) throw new Error("sealing failed; nothing was uploaded");
  return { lookupId: cloudLookupId(prf.credentialId), writeToken: cloudWriteToken(prf.prfOutput), blob };
}

/** Unseal a fetched blob. Throws if the passkey is wrong or the blob was tampered with. */
export async function openCloudBackup(
  blob: CloudBackupBlob,
  prf: { credentialId: Uint8Array; prfOutput: Uint8Array },
  opts: { minCreatedAt?: string } = {},
): Promise<Uint8Array> {
  const bad = validateCloudBackup(blob);
  if (bad) throw new Error(bad);
  // Rollback guard: a server (or a stale mirror) serving an older blob would
  // silently restore an older seed. Callers that have seen a newer backup for
  // this credential pass its createdAt; anything older is refused. A fresh
  // device has no memory to compare against — that residual is inherent to
  // server-held backups and is documented in docs/passkey-cloud-backup.md.
  if (opts.minCreatedAt && Date.parse(blob.createdAt) < Date.parse(opts.minCreatedAt)) {
    throw new Error("backup is older than the newest backup this device has seen; refusing a rollback");
  }
  const seed = await prfUnwrap(blob.prfWrapped, prf.prfOutput, prf.credentialId);
  if (seed.length !== 32) throw new Error("backup did not contain a wallet seed");
  return seed;
}

const B64URL = /^[A-Za-z0-9_-]+$/;
function b64urlLen(s: unknown, bytes: number): boolean {
  if (typeof s !== "string" || !B64URL.test(s)) return false;
  try { return fromB64url(s).length === bytes; } catch { return false; }
}

/** Shape check shared by client and server. Returns a refusal reason, or null when valid. */
export function validateCloudBackup(blob: unknown): string | null {
  if (!blob || typeof blob !== "object") return "backup blob is not an object";
  const b = blob as Record<string, unknown>;
  if (b.format !== "batin-passkey-backup" || b.version !== 1) return "unknown backup format";
  if (typeof b.createdAt !== "string" || b.createdAt.length > 40 || Number.isNaN(Date.parse(b.createdAt))) return "bad createdAt";
  // A far-future createdAt would win every rollback comparison forever.
  if (Date.parse(b.createdAt) > Date.now() + 24 * 3600_000) return "createdAt in the future";
  const w = b.prfWrapped as Record<string, unknown> | undefined;
  if (!w || typeof w !== "object") return "missing sealed seed";
  if (!b64urlLen(w.iv, 12)) return "bad iv";
  // ciphertext is the 32-byte seed plus a 16-byte GCM tag, nothing else is a valid v1 blob
  if (!b64urlLen(w.ct, 48)) return "bad ciphertext";
  if (Object.keys(b).length > 4 || Object.keys(w).length > 2) return "unexpected fields";
  return null;
}

/** lookupId is b64url(SHA-256(...)): 43 chars. Anything else never reaches the store. */
export function isCloudLookupId(s: unknown): s is string {
  return typeof s === "string" && s.length === 43 && B64URL.test(s) && b64urlLen(s, 32);
}
