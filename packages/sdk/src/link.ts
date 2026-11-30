// Claim links, Spec v2.1 section 10.1.
//   https://<app>/c#v1.<chainId>.<pool>.<base64url(tokenId 1B || amount 12B || linkSecret 32B)>
//   paymentSpendKey = OS2IP(HKDF-SHA256(linkSecret, salt="sei-private-pay/v1/link", info="spend", L=48)) mod r
//   blinding        = OS2IP(HKDF-SHA256(linkSecret, salt="sei-private-pay/v1/link", info="blind", L=48)) mod r
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, toBE, fromBE, b64url, fromB64url, randomBytes, utf8ToBytes } from "./bytes.ts";
import { FIELD } from "./constants.ts";
import { ownerPub, noteCommitment, type Note } from "./poseidon.ts";

const SALT = utf8ToBytes("sei-private-pay/v1/link");
/** Live app origin. Callers with their own site should pass that origin instead. */
export const DEFAULT_LINK_ORIGIN = "https://batin.vercel.app";

export interface Link {
  chainId: bigint;
  pool: string;
  tokenId: bigint;
  amount: bigint;
  linkSecret: Uint8Array; // 32 bytes
}

export function linkKeys(linkSecret: Uint8Array): { spendKey: bigint; blinding: bigint; ownerPub: bigint } {
  if (linkSecret.length !== 32) throw new TypeError("linkSecret must be 32 bytes");
  const spendKey = fromBE(hkdf(sha256, linkSecret, SALT, utf8ToBytes("spend"), 48)) % FIELD;
  const blinding = fromBE(hkdf(sha256, linkSecret, SALT, utf8ToBytes("blind"), 48)) % FIELD;
  return { spendKey, blinding, ownerPub: ownerPub(spendKey) };
}

export function linkNote(l: Link): Note {
  const k = linkKeys(l.linkSecret);
  return { tokenId: l.tokenId, amount: l.amount, ownerPub: k.ownerPub, blinding: k.blinding };
}

export const linkCommitment = (l: Link) => noteCommitment(linkNote(l));

export function newLink(chainId: bigint, pool: string, tokenId: bigint, amount: bigint): Link {
  return { chainId, pool: pool.toLowerCase(), tokenId, amount, linkSecret: randomBytes(32) };
}

export function formatLink(l: Link, origin = DEFAULT_LINK_ORIGIN): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(l.pool)) throw new TypeError("bad pool");
  const payload = concat(toBE(l.tokenId, 1), toBE(l.amount, 12), l.linkSecret);
  return `${origin.replace(/\/$/, "")}/c#v1.${l.chainId}.${l.pool.toLowerCase()}.${b64url(payload)}`;
}

/** Parses only the fragment; the origin/path is not trusted for anything. */
export function parseLink(url: string): Link {
  const frag = url.includes("#") ? url.slice(url.indexOf("#") + 1) : url;
  const m = /^v1\.(\d{1,20})\.(0x[0-9a-fA-F]{40})\.([A-Za-z0-9_-]{60})$/.exec(frag);
  if (!m) throw new TypeError("not a v1 Batin link");
  const payload = fromB64url(m[3]);
  if (payload.length !== 45) throw new TypeError("bad link payload");
  return {
    chainId: BigInt(m[1]), pool: m[2].toLowerCase(),
    tokenId: BigInt(payload[0]), amount: fromBE(payload.subarray(1, 13)), linkSecret: payload.slice(13),
  };
}
