// View-key Schnorr signatures for off-chain authorisation (shield-address
// registry actions, receipts, payslips). Same construction as tag.ts:
//   R = r·B, e = H(domain, R, viewPub, message) mod l, s = r + e·viewKey
//   check s·B = R + e·viewPub
// The nonce is deterministic in (domain, viewKey, message), so signing the
// same message twice yields the same signature and never leaks the key.
// A signature proves the holder of the batin1 address's view key authorised
// exactly this message; it cannot spend notes (that needs the spend key).
import { keccak_256 } from "@noble/hashes/sha3.js";
import { B8, SUBORDER, add, eqPoint, mul, packPoint, unpackPoint, type Point } from "./babyjub.ts";
import { b64url, concat, fromB64url, fromBE, toBE, utf8ToBytes } from "./bytes.ts";
import { decodeAddress, encodeAddress } from "./keys.ts";

function hashToScalar(domain: string, R: Point, A: Point, msg: Uint8Array): bigint {
  const e = fromBE(keccak_256(concat(utf8ToBytes(domain), packPoint(R), packPoint(A), msg))) % SUBORDER;
  return e === 0n ? 1n : e;
}

function nonce(domain: string, viewKey: bigint, msg: Uint8Array): bigint {
  for (let i = 0; i < 8; i++) {
    const r = fromBE(keccak_256(concat(
      utf8ToBytes(domain + "-nonce"), toBE(viewKey, 32), msg, Uint8Array.of(i),
    ))) % SUBORDER;
    if (r !== 0n) return r;
  }
  throw new Error("auth nonce failed");
}

/** Sign `message` under `domain` with a view key. Returns pack(R)||s, base64url. */
export function signAuth(viewKey: bigint, domain: string, message: string): string {
  if (viewKey <= 0n || viewKey >= SUBORDER) throw new RangeError("bad view key");
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(domain)) throw new TypeError("bad auth domain");
  const msg = utf8ToBytes(message);
  const A = mul(B8, viewKey);
  const r = nonce(domain, viewKey, msg);
  const R = mul(B8, r);
  const e = hashToScalar(domain, R, A, msg);
  const s = (r + e * viewKey) % SUBORDER;
  return b64url(concat(packPoint(R), toBE(s, 32)));
}

/** Verify a signAuth signature against the view key inside a batin1 address. */
export function verifyAuth(address: string, domain: string, message: string, sig: unknown): boolean {
  if (typeof sig !== "string" || !/^[a-z0-9][a-z0-9-]{2,63}$/.test(domain)) return false;
  let decoded;
  try { decoded = decodeAddress(address); } catch { return false; }
  if (encodeAddress(decoded) !== address) return false;
  let raw: Uint8Array;
  try { raw = fromB64url(sig); } catch { return false; }
  if (raw.length !== 64) return false;
  const R = unpackPoint(raw.subarray(0, 32));
  const s = fromBE(raw.subarray(32));
  if (!R || s <= 0n || s >= SUBORDER) return false;
  const e = hashToScalar(domain, R, decoded.viewPub, utf8ToBytes(message));
  return eqPoint(mul(B8, s), add(R, mul(decoded.viewPub, e)));
}

// --- Shield-address registry authorisation ---------------------------------
// Every registry mutation (register/standing, fresh, expire, rotate-standing)
// and every receipts read must be signed by the receiver's view key, with a
// fresh timestamp so a captured signature cannot be replayed later. Before
// this, anyone who knew a public batin1 address could rotate/expire/fill
// that person's shield addresses and read their sweep receipts.
export const SHIELD_AUTH_DOMAIN = "batin-shield-address-v1";
export const SHIELD_AUTH_WINDOW_MS = 5 * 60_000;

export interface ShieldAuth { ts: number; sig: string }

export function shieldAuthMessage(receiver: string, action: string, slotId: string, ts: number): string {
  return `${SHIELD_AUTH_DOMAIN}\n${receiver}\n${action}\n${slotId}\n${ts}`;
}

export function signShieldAuth(
  viewKey: bigint, receiver: string, action: string, slotId = "", ts = Date.now(),
): ShieldAuth {
  return { ts, sig: signAuth(viewKey, SHIELD_AUTH_DOMAIN, shieldAuthMessage(receiver, action, slotId, ts)) };
}

export function verifyShieldAuth(
  receiver: string, action: string, slotId: string, auth: unknown, now = Date.now(),
): boolean {
  if (!auth || typeof auth !== "object") return false;
  const { ts, sig } = auth as { ts?: unknown; sig?: unknown };
  if (typeof ts !== "number" || !Number.isSafeInteger(ts)) return false;
  if (Math.abs(now - ts) > SHIELD_AUTH_WINDOW_MS) return false;
  return verifyAuth(receiver, SHIELD_AUTH_DOMAIN, shieldAuthMessage(receiver, action, slotId, ts), sig);
}
