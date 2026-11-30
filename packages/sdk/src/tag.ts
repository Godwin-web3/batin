// A tag is a short name signed by the viewing key of one batin1 address.
// The link is not a directory. The name, the address and the signature travel
// in the link, and a phone that has opened it can pay the name later.
// A name listed on Sei is a different record (BatinNames). This file does not write one.
// Two people can sign the same tag; a phone pays the link it opened last,
// unless that name is already listed, in which case the chain wins.
//
// Signature: BabyJubJub Schnorr. The nonce is derived from the view key and
// the message, so the same tag always produces the same link.
//   R = r·B,  e = H(R, viewPub, message) mod l,  s = r + e·viewKey mod l
//   check s·B = R + e·viewPub
import { keccak_256 } from "@noble/hashes/sha3.js";
import { B8, SUBORDER, add, eqPoint, mul, packPoint, unpackPoint, type Point } from "./babyjub.ts";
import { b64url, concat, fromB64url, fromBE, toBE, utf8ToBytes } from "./bytes.ts";
import { decodeAddress, encodeAddress } from "./keys.ts";
import { DEFAULT_LINK_ORIGIN } from "./link.ts";

const DOMAIN = utf8ToBytes("batin-tag-v1");
const NONCE_DOMAIN = utf8ToBytes("batin-tag-nonce-v1");

export interface Tag {
  name: string;
  address: string;
  /** pack(R) || s, 64 bytes, base64url. */
  sig: string;
}

export function normalizeTag(raw: string): string {
  const name = raw.trim().replace(/^@/, "").toLowerCase();
  if (!/^[a-z][a-z0-9]{2,15}$/.test(name)) {
    throw new TypeError("Use 3 to 16 letters or numbers, starting with a letter.");
  }
  return name;
}

function message(name: string, address: string): Uint8Array {
  return utf8ToBytes(`batin-tag-v1\n${name}\n${address}`);
}

function hashToScalar(R: Point, A: Point, msg: Uint8Array): bigint {
  const e = fromBE(keccak_256(concat(DOMAIN, packPoint(R), packPoint(A), msg))) % SUBORDER;
  return e === 0n ? 1n : e;
}

function nonce(viewKey: bigint, msg: Uint8Array): bigint {
  for (let i = 0; i < 8; i++) {
    const r = fromBE(keccak_256(concat(NONCE_DOMAIN, toBE(viewKey, 32), msg, Uint8Array.of(i)))) % SUBORDER;
    if (r !== 0n) return r;
  }
  throw new Error("tag nonce failed");
}

export function signTag(viewKey: bigint, rawName: string, address: string): Tag {
  if (viewKey <= 0n || viewKey >= SUBORDER) throw new RangeError("bad view key");
  const name = normalizeTag(rawName);
  const canonical = encodeAddress(decodeAddress(address));
  const msg = message(name, canonical);
  const A = mul(B8, viewKey);
  const r = nonce(viewKey, msg);
  const R = mul(B8, r);
  const e = hashToScalar(R, A, msg);
  const s = (r + e * viewKey) % SUBORDER;
  return { name, address: canonical, sig: b64url(concat(packPoint(R), toBE(s, 32))) };
}

export function verifyTag(tag: Tag): boolean {
  let decoded;
  try { decoded = decodeAddress(tag.address); } catch { return false; }
  let name: string;
  try { name = normalizeTag(tag.name); } catch { return false; }
  if (name !== tag.name || encodeAddress(decoded) !== tag.address) return false;
  let raw: Uint8Array;
  try { raw = fromB64url(tag.sig); } catch { return false; }
  if (raw.length !== 64) return false;
  const R = unpackPoint(raw.subarray(0, 32));
  const s = fromBE(raw.subarray(32));
  if (!R || s <= 0n || s >= SUBORDER) return false;
  const e = hashToScalar(R, decoded.viewPub, message(name, tag.address));
  return eqPoint(mul(B8, s), add(R, mul(decoded.viewPub, e)));
}

export function formatTag(tag: Tag, origin = DEFAULT_LINK_ORIGIN): string {
  if (!verifyTag(tag)) throw new TypeError("refusing to format a tag that does not verify");
  return `${origin.replace(/\/$/, "")}/t#v1.${tag.name}.${tag.address}.${tag.sig}`;
}

/** A tag link (URL or bare fragment). Null when it is not one. Does not verify. */
export function parseTag(url: string): Tag | null {
  const frag = url.includes("#") ? url.slice(url.indexOf("#") + 1) : url;
  const m = /^v1\.([a-z][a-z0-9]{2,15})\.(batin1[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})$/.exec(frag);
  if (!m) return null;
  return { name: m[1], address: m[2], sig: m[3] };
}
