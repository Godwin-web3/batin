// Signed directory records ($handle / phone). Audit Slice B (HIGH 9): the
// directory server used to be trusted for "this name pays this address" —
// a compromised or malicious directory could redirect every payer. A record
// is now signed by the view key inside the batin1 address it names, so the
// payer's device verifies the binding itself; the server can withhold or
// replay a record, but cannot point a name at an address whose view key did
// not sign that exact name. First-claim squatting of an unclaimed name is
// still possible (that is a naming-policy problem, not a redirection one):
// pinning + fingerprints in the client cover the "name changed hands" case.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { signAuth, verifyAuth } from "./auth.ts";
import { decodeAddress, encodeAddress } from "./keys.ts";
import { utf8ToBytes } from "./bytes.ts";

export const HANDLE_DOMAIN = "batin-handle-v1";
export const PHONE_DOMAIN = "batin-phone-v1";

/** Short human-checkable fingerprint of a batin1 address: first 8 bytes of
 *  keccak(address) as 4 groups of 4 hex. Shown wherever a name resolves to
 *  an address, so a payer can compare out-of-band and a changed mapping is
 *  visible instead of silent. Throws on a malformed address. */
export function addressFingerprint(address: string): string {
  const canonical = encodeAddress(decodeAddress(address));
  const h = bytesToHex(keccak_256(utf8ToBytes(`batin-fingerprint-v1\n${canonical}`))).slice(0, 16);
  return [h.slice(0, 4), h.slice(4, 8), h.slice(8, 12), h.slice(12, 16)].join("-");
}

export function normalizeHandle(raw: string): string {
  const h = String(raw ?? "").trim().toLowerCase().replace(/^\$/, "");
  if (!/^[a-z0-9_]{3,20}$/.test(h)) throw new TypeError("Handle must be 3-20 letters, numbers or underscores.");
  return h;
}

/** The exact bytes a handle record signature covers. Display name is part of
 *  it: the server cannot swap the name payers see either. */
export function handleRecordMessage(handle: string, displayName: string, address: string): string {
  return `${HANDLE_DOMAIN}\n${normalizeHandle(handle)}\n${String(displayName).trim().slice(0, 40)}\n${encodeAddress(decodeAddress(address))}`;
}

export function signHandleRecord(viewKey: bigint, handle: string, displayName: string, address: string): string {
  return signAuth(viewKey, HANDLE_DOMAIN, handleRecordMessage(handle, displayName, address));
}

export function verifyHandleRecord(handle: string, displayName: string, address: string, sig: unknown): boolean {
  try {
    return verifyAuth(address, HANDLE_DOMAIN, handleRecordMessage(handle, displayName, address), sig);
  } catch { return false; }
}

/** Phone record: binds the client-computed lookup id (never the number
 *  itself in the signed message the server stores) to the address. */
export function phoneRecordMessage(lookupId: string, address: string): string {
  if (!/^[0-9a-f]{64}$/.test(lookupId)) throw new TypeError("bad phone lookup id");
  return `${PHONE_DOMAIN}\n${lookupId}\n${encodeAddress(decodeAddress(address))}`;
}

export function signPhoneRecord(viewKey: bigint, lookupId: string, address: string): string {
  return signAuth(viewKey, PHONE_DOMAIN, phoneRecordMessage(lookupId, address));
}

export function verifyPhoneRecord(lookupId: string, address: string, sig: unknown): boolean {
  try {
    return verifyAuth(address, PHONE_DOMAIN, phoneRecordMessage(lookupId, address), sig);
  } catch { return false; }
}
