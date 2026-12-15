// Claim links, Stellar `s1` variant.
//
// The EVM format (../link.ts) is
//   https://<app>/c#v1.<chainId>.<pool 0x...>.<base64url(tokenId 1B || amount 12B || linkSecret 32B)>
// It cannot name a Stellar pool (56-char C... strkey, no numeric chainId), so
// Stellar links use a sibling fragment version with the SAME 45-byte payload
// and the SAME secret derivation (linkKeys from ../link.ts, reused as-is) —
// only the routing prefix differs:
//   https://<app>/c#s1.stellar-testnet.<pool C...>.<base64url(payload)>
// `amount` is in pool-native units: 7-decimal SAC units on Stellar (EVM USDC
// links are 6-decimal) — a link is only ever spent in the pool it names, so
// the unit difference never crosses chains. The fragment is the bearer
// secret: never log it, never send it to a server.
import * as StellarSdk from "@stellar/stellar-sdk";
import { b64url, concat, fromBE, fromB64url, randomBytes, toBE } from "../bytes.ts";
import { DEFAULT_LINK_ORIGIN, linkKeys, parseLink, type Link } from "../link.ts";
import { noteCommitment, type Note } from "../poseidon.ts";

/** Only testnet exists. `stellar-mainnet` is reserved and rejected until a
 *  mainnet pool + ceremony + audit exist. */
export const STELLAR_NETWORKS = ["stellar-testnet"] as const;
export type StellarNetwork = (typeof STELLAR_NETWORKS)[number];

export interface StellarLink {
  network: StellarNetwork;
  pool: string; // C... contract strkey
  tokenId: bigint;
  amount: bigint; // 7-decimal SAC units
  linkSecret: Uint8Array; // 32 bytes
}

export function assertStellarPoolId(pool: string): string {
  if (typeof pool !== "string") throw new TypeError("pool must be a C... strkey");
  StellarSdk.StrKey.decodeContract(pool); // throws on bad version/checksum
  return pool;
}

export function stellarLinkNote(l: StellarLink): Note {
  const k = linkKeys(l.linkSecret);
  return { tokenId: l.tokenId, amount: l.amount, ownerPub: k.ownerPub, blinding: k.blinding };
}

export const stellarLinkCommitment = (l: StellarLink): bigint => noteCommitment(stellarLinkNote(l));

export function newStellarLink(
  pool: string, tokenId: bigint, amount: bigint, network: StellarNetwork = "stellar-testnet",
): StellarLink {
  assertStellarPoolId(pool);
  if (!(STELLAR_NETWORKS as readonly string[]).includes(network)) {
    throw new RangeError(`unsupported Stellar network label: ${network}`);
  }
  if (amount <= 0n) throw new RangeError("link amount must be positive");
  return { network, pool, tokenId, amount, linkSecret: randomBytes(32) };
}

export function formatStellarLink(l: StellarLink, origin: string = DEFAULT_LINK_ORIGIN): string {
  assertStellarPoolId(l.pool);
  if (!(STELLAR_NETWORKS as readonly string[]).includes(l.network)) {
    throw new RangeError(`unsupported Stellar network label: ${l.network}`);
  }
  const payload = concat(toBE(l.tokenId, 1), toBE(l.amount, 12), l.linkSecret);
  return `${origin.replace(/\/$/, "")}/c#s1.${l.network}.${l.pool}.${b64url(payload)}`;
}

/** Parses only the fragment; origin/path is not trusted for anything.
 *  Rejects EVM v1 links (use parseAnyLink for routing). */
export function parseStellarLink(url: string): StellarLink {
  const frag = url.includes("#") ? url.slice(url.indexOf("#") + 1) : url;
  const m = /^s1\.(stellar-testnet)\.([A-Z2-7]{56})\.([A-Za-z0-9_-]{60})$/.exec(frag);
  if (!m) throw new TypeError("not an s1 Batin Stellar link");
  assertStellarPoolId(m[2]);
  const payload = fromB64url(m[3]);
  if (payload.length !== 45) throw new TypeError("bad link payload");
  const amount = fromBE(payload.subarray(1, 13));
  if (amount === 0n) throw new TypeError("link amount is zero");
  return {
    network: m[1] as StellarNetwork, pool: m[2],
    tokenId: BigInt(payload[0]), amount, linkSecret: payload.slice(13),
  };
}

export type AnyLink =
  | { kind: "stellar"; link: StellarLink }
  | { kind: "evm"; link: Link };

/** Route an incoming claim URL by fragment version: `s1.` -> Stellar pool,
 *  `v1.` -> EVM pool. The claim page must never silently claim an s1 link
 *  into Sei (or vice versa); this is the single routing decision point. */
export function parseAnyLink(url: string): AnyLink {
  const frag = url.includes("#") ? url.slice(url.indexOf("#") + 1) : url;
  if (frag.startsWith("s1.")) return { kind: "stellar", link: parseStellarLink(url) };
  if (frag.startsWith("v1.")) return { kind: "evm", link: parseLink(url) };
  throw new TypeError("not a Batin claim link");
}
