// Payment requests. The inverse of a claim link: the recipient publishes a link, and
// the payer settles it with an ordinary private transfer to that batin1 address.
//
//   https://<app>/r#v1.<chainId>.<pool>.<base64url(payload)>
//   payload = tokenId 1B || amount 12B || address body 64B || labelLen 1B || label
//
// tokenId 0 and amount 0 mean "the payer chooses". The label is a note for the
// person holding the link. It never enters a ciphertext and is never sent to the
// relayer. The link holds no spend key: anyone who reads it can pay the address,
// and nobody but the recipient can spend what arrives.
import { concat, toBE, fromBE, b64url, fromB64url, utf8ToBytes, equalBytes } from "./bytes.ts";
import { decodeAddress, encodeAddress, type Address } from "./keys.ts";
import { DEFAULT_LINK_ORIGIN } from "./link.ts";
import { unpackPoint } from "./babyjub.ts";
import { FIELD } from "./constants.ts";

export const REQUEST_LABEL_MAX = 48;
const AMOUNT_MAX = 1n << 96n;

export interface PaymentRequest {
  chainId: bigint;
  pool: string;
  /** 0n = the payer chooses the asset. Otherwise 1n (SEI) or 2n (USDC). */
  tokenId: bigint;
  /** 0n = the payer chooses the amount. */
  amount: bigint;
  address: Address;
  /** Off-chain note, NFC, at most 48 UTF-8 bytes. Empty if omitted. */
  label: string;
}

function cleanLabel(label: string): string {
  const s = label.normalize("NFKC").trim().replace(/[\u0000-\u001F\u007F]/g, "");
  if (utf8ToBytes(s).length > REQUEST_LABEL_MAX) {
    throw new TypeError(`label is longer than ${REQUEST_LABEL_MAX} bytes`);
  }
  return s;
}

function addressBody(a: Address): Uint8Array {
  return fromB64url(encodeAddress(a).slice(6)).subarray(0, 64);
}

export function requestFor(
  to: Address | string,
  chainId: bigint,
  pool: string,
  opts: { tokenId?: bigint; amount?: bigint; label?: string } = {},
): PaymentRequest {
  const address = typeof to === "string" ? decodeAddress(to.trim()) : to;
  const tokenId = opts.tokenId ?? 0n;
  const amount = opts.amount ?? 0n;
  if (tokenId < 0n || tokenId > 4n) throw new TypeError("tokenId must be 0 (payer chooses), 1, 2, 3 or 4");
  if (amount < 0n || amount >= AMOUNT_MAX) throw new RangeError("bad amount");
  if (amount > 0n && tokenId === 0n) throw new TypeError("an amount needs an asset");
  if (chainId < 0n || chainId > 10n ** 20n) throw new RangeError("bad chainId");
  if (!/^0x[0-9a-fA-F]{40}$/.test(pool)) throw new TypeError("bad pool");
  encodeAddress(address);
  return { chainId, pool: pool.toLowerCase(), tokenId, amount, address, label: cleanLabel(opts.label ?? "") };
}

export function formatRequest(r: PaymentRequest, origin = DEFAULT_LINK_ORIGIN): string {
  const checked = requestFor(r.address, r.chainId, r.pool, { tokenId: r.tokenId, amount: r.amount, label: r.label });
  const label = utf8ToBytes(checked.label);
  const payload = concat(
    toBE(checked.tokenId, 1),
    toBE(checked.amount, 12),
    addressBody(checked.address),
    Uint8Array.of(label.length),
    label,
  );
  return `${origin.replace(/\/$/, "")}/r#v1.${checked.chainId}.${checked.pool}.${b64url(payload)}`;
}

/** Parses only the fragment; the origin and path are not trusted. */
export function parseRequest(url: string): PaymentRequest {
  const frag = url.includes("#") ? url.slice(url.indexOf("#") + 1) : url;
  const m = /^v1\.(\d{1,20})\.(0x[0-9a-fA-F]{40})\.([A-Za-z0-9_-]{104,172})$/.exec(frag);
  if (!m) throw new TypeError("not a v1 Batin payment request");
  const payload = fromB64url(m[3]);
  if (payload.length < 78 || payload.length > 78 + REQUEST_LABEL_MAX) throw new TypeError("bad request payload");
  const labelLen = payload[77];
  if (payload.length !== 78 + labelLen) throw new TypeError("bad request payload");
  const ownerPub = fromBE(payload.subarray(13, 45));
  if (ownerPub >= FIELD) throw new TypeError("ownerPub not in field");
  const viewPub = unpackPoint(payload.subarray(45, 77));
  if (!viewPub) throw new TypeError("viewPub is not a valid subgroup point");
  const address: Address = { ownerPub, viewPub };
  if (!equalBytes(addressBody(address), payload.subarray(13, 77))) throw new TypeError("non-canonical address");
  let label: string;
  try {
    label = new TextDecoder("utf-8", { fatal: true }).decode(payload.subarray(78));
  } catch {
    throw new TypeError("bad label");
  }
  if (cleanLabel(label) !== label) throw new TypeError("non-canonical label");
  return requestFor(address, BigInt(m[1]), m[2], { tokenId: BigInt(payload[0]), amount: fromBE(payload.subarray(1, 13)), label });
}

/** A request this device created. Matching is off-chain: the pool has no invoice id. */
export interface PaymentAsk {
  id: string;
  at: string;
  /** 0 when the payer chooses the asset. */
  asset: 0 | 1 | 2 | 3 | 4;
  /** Base units. "0" when the payer chooses the amount. */
  amount: string;
  label: string;
  /** Notes at this leaf index or below were already in the tree when the ask was anchored. */
  afterLeaf: number;
  /** False until the first sync has recorded `afterLeaf`. Existing notes are not payments. */
  anchored: boolean;
  /** Set only when one open ask matches one new note. */
  paidCommitment?: string;
  /** Merchant request extras (v2): display name, reference, expiry unix s. */
  name?: string;
  reference?: string;
  expiry?: number;
  /** Chain the payment landed on, when known (sei/base/stellar/elysium/bnb). */
  paidChain?: string;
}

export interface IncomingNoteRef {
  commitment: string;
  leafIndex: number;
  tokenId: 1 | 2 | 3 | 4;
  amount: string;
}

export interface AmbiguousPayment {
  asset: 1 | 2 | 3 | 4;
  amount: string;
  requests: number;
  notes: number;
}

/**
 * Tie new notes to asks by asset and amount.
 * Notes in `own` were created by this wallet (deposits, change, claims) and never count.
 * Two open asks for the same asset and amount are never assigned, even if a note fits both.
 * An ask is anchored, not paid, against notes already in the tree.
 * Pass `anchorAt` (the highest leaf known when the ask was created) so a note
 * that landed in this same sync, above that leaf, still counts. Omit it and the
 * first sight of the ask treats every note already loaded as history.
 */
export function matchAsks(
  asks: readonly PaymentAsk[],
  notes: readonly IncomingNoteRef[],
  own: ReadonlySet<string>,
  anchorAt?: number | null,
): { asks: PaymentAsk[]; ambiguous: AmbiguousPayment[]; newlyPaid: PaymentAsk[] } {
  const next = asks.map((a) => ({ ...a }));
  let hi = -1;
  for (const n of notes) if (n.leafIndex > hi) hi = n.leafIndex;
  for (const a of next) {
    if (a.anchored) continue;
    a.anchored = true;
    a.afterLeaf = anchorAt == null ? hi : anchorAt;
  }

  const used = new Set<string>();
  for (const a of next) if (a.paidCommitment) used.add(a.paidCommitment);
  const fresh = notes.filter((n) => n.amount !== "0" && !own.has(n.commitment) && !used.has(n.commitment));

  const groups = new Map<string, PaymentAsk[]>();
  for (const a of next) {
    if (a.paidCommitment || a.asset === 0 || a.amount === "0") continue;
    const k = `${a.asset}:${a.amount}`;
    const g = groups.get(k);
    if (g) g.push(a);
    else groups.set(k, [a]);
  }

  const ambiguous: AmbiguousPayment[] = [];
  const newlyPaid: PaymentAsk[] = [];
  for (const [k, group] of groups) {
    const asset = Number(k.slice(0, k.indexOf(":"))) as 1 | 2 | 3 | 4;
    const amount = k.slice(k.indexOf(":") + 1);
    const hits = fresh
      .filter((n) => n.tokenId === asset && n.amount === amount && group.some((a) => n.leafIndex > a.afterLeaf))
      .sort((x, y) => x.leafIndex - y.leafIndex);
    if (!hits.length) continue;
    if (group.length > 1) {
      ambiguous.push({ asset, amount, requests: group.length, notes: hits.length });
      continue;
    }
    const hit = hits.find((n) => n.leafIndex > group[0].afterLeaf);
    if (!hit) continue;
    group[0].paidCommitment = hit.commitment;
    used.add(hit.commitment);
    fresh.splice(fresh.indexOf(hit), 1);
    newlyPaid.push(group[0]);
  }
  return { asks: next, ambiguous, newlyPaid };
}

// ---------------------------------------------------------------------------
// Merchant / payment requests v2 (2026-12-16). Anyone can ask to be paid:
// amount (6dp stablecoin base units), purpose, reference, expiry, bound to the receiver's
// batin1 address (same address on every pool, so the payer can pay from any
// chain's private balance and it lands in the receiver's private balance
// there). Guest flow: one passkey tap creates the claim identity (the wallet
// seed, sealed) with no balance or onboarding; claiming is automatic because
// payment lands in that private balance, withdraw to external after.
//   https://<app>/r#v2.<base64url(payload)>
//   payload = amount 12B || expiry 6B (unix s, 0 = none) || address body 64B
//             || nameLen 1B name || purposeLen 1B purpose || refLen 1B ref
// The link holds no secret and no money: anyone can pay it, only the
// receiver can spend what arrives. Expiry is a promise the payer app enforces
// (refuses to pay after it), not an on-chain rule.
export const MERCHANT_NAME_MAX = 32;
export const MERCHANT_PURPOSE_MAX = 64;
export const MERCHANT_REF_MAX = 24;

export interface MerchantRequest {
  /** Asset the amount is denominated in: 2n USDC, 3n USDG, 4n cNGN.
   *  v2/v3 links carry no asset field and parse as USDC (2n) — they were
   *  only ever minted for USDC. Non-USDC requests are v4 (see below).
   *  Never coerce: a cNGN amount read as USDC is a ~1500x value error. */
  assetId: bigint;
  /** Base units of `assetId` (6dp). 0n = payer chooses the amount. */
  amount: bigint;
  /** Unix seconds; 0 = no expiry. */
  expiry: number;
  address: Address;
  /** Display name of receiver (shop/person), unverified, may be empty. */
  name: string;
  purpose: string;
  reference: string;
  /** v3: receiver's public EVM deposit address (same on Sei/Base/Elysium/BNB).
   *  Pay-from-any-wallet: normal USDC sent here auto-shields into the
   *  receiver's private balance when their app next opens. Public until then.
   *  Absent on v2 requests (private-balance payment only). */
  evmDeposit?: string;
  /** v3: receiver's Stellar deposit account (G...), trustline prepared at
   *  request creation. Absent if Stellar setup didn't finish. */
  stellarDeposit?: string;
}

function cleanField(s: string, max: number, what: string): string {
  const c = s.normalize("NFKC").trim().replace(/[\u0000-\u001F\u007F]/g, "");
  if (utf8ToBytes(c).length > max) throw new TypeError(`${what} is longer than ${max} bytes`);
  return c;
}

export function merchantRequestFor(
  to: Address | string,
  opts: { assetId?: bigint | number; amount?: bigint; expiry?: number; name?: string; purpose?: string; reference?: string; evmDeposit?: string; stellarDeposit?: string } = {},
): MerchantRequest {
  const address = typeof to === "string" ? decodeAddress(to.trim()) : to;
  const assetId = BigInt(opts.assetId ?? 2n);
  if (assetId !== 2n && assetId !== 3n && assetId !== 4n) {
    throw new TypeError("merchant request assetId must be 2 (USDC), 3 (USDG) or 4 (cNGN)");
  }
  const amount = opts.amount ?? 0n;
  if (amount < 0n || amount >= AMOUNT_MAX) throw new RangeError("bad amount");
  const expiry = opts.expiry ?? 0;
  if (!Number.isSafeInteger(expiry) || expiry < 0 || expiry >= 2 ** 48) throw new RangeError("bad expiry");
  encodeAddress(address);
  const evmDeposit = opts.evmDeposit?.trim() || undefined;
  if (evmDeposit && !/^0x[0-9a-fA-F]{40}$/.test(evmDeposit)) throw new TypeError("bad evm deposit address");
  const stellarDeposit = opts.stellarDeposit?.trim() || undefined;
  if (stellarDeposit && !/^G[A-Z2-7]{55}$/.test(stellarDeposit)) throw new TypeError("bad stellar deposit address");
  return {
    assetId, amount, expiry, address,
    name: cleanField(opts.name ?? "", MERCHANT_NAME_MAX, "name"),
    purpose: cleanField(opts.purpose ?? "", MERCHANT_PURPOSE_MAX, "purpose"),
    reference: cleanField(opts.reference ?? "", MERCHANT_REF_MAX, "reference"),
    ...(evmDeposit ? { evmDeposit: evmDeposit.toLowerCase() } : {}),
    ...(stellarDeposit ? { stellarDeposit } : {}),
  };
}

export function formatMerchantRequest(r: MerchantRequest, origin = DEFAULT_LINK_ORIGIN): string {
  const c = merchantRequestFor(r.address, r);
  const name = utf8ToBytes(c.name), purpose = utf8ToBytes(c.purpose), ref = utf8ToBytes(c.reference);
  const head = concat(
    toBE(c.amount, 12), toBE(BigInt(c.expiry), 6), addressBody(c.address),
    Uint8Array.of(name.length), name, Uint8Array.of(purpose.length), purpose,
    Uint8Array.of(ref.length), ref,
  );
  if (c.assetId === 2n && !c.evmDeposit && !c.stellarDeposit) {
    return `${origin.replace(/\/$/, "")}/r#v2.${b64url(head)}`;
  }
  // v3 = v2 payload || evmDeposit 20B (zero = none) || stellarLen 1B stellar.
  // The deposit addresses are USDC-only rails, so v3 is USDC by definition.
  // v4 = v3 payload || assetId 1B, minted only for non-USDC (3 USDG / 4 cNGN)
  // so old parsers reject it instead of silently pricing it as USDC. The
  // deposit fields still ride along (zero/empty when absent) to keep one
  // payload shape; payers must not use them for a non-USDC request.
  const evm = c.evmDeposit
    ? Uint8Array.from(c.evmDeposit.slice(2).match(/../g)!.map((h) => parseInt(h, 16)))
    : new Uint8Array(20);
  const stellar = utf8ToBytes(c.stellarDeposit ?? "");
  const payload = concat(head, evm, Uint8Array.of(stellar.length), stellar);
  if (c.assetId === 2n) return `${origin.replace(/\/$/, "")}/r#v3.${b64url(payload)}`;
  return `${origin.replace(/\/$/, "")}/r#v4.${b64url(concat(payload, Uint8Array.of(Number(c.assetId))))}`;
}

export function parseMerchantRequest(url: string): MerchantRequest {
  const frag = url.includes("#") ? url.slice(url.indexOf("#") + 1) : url;
  const m = /^v([234])\.([A-Za-z0-9_-]{110,460})$/.exec(frag);
  if (!m) throw new TypeError("not a v2/v3/v4 Batin payment request");
  const version = Number(m[1]);
  const p = fromB64url(m[2]);
  if (p.length < 85) throw new TypeError("bad request payload");
  const ownerPub = fromBE(p.subarray(18, 50));
  if (ownerPub >= FIELD) throw new TypeError("ownerPub not in field");
  const viewPub = unpackPoint(p.subarray(50, 82));
  if (!viewPub) throw new TypeError("viewPub is not a valid subgroup point");
  const address: Address = { ownerPub, viewPub };
  if (!equalBytes(addressBody(address), p.subarray(18, 82))) throw new TypeError("non-canonical address");
  let i = 82;
  const field = (max: number) => {
    if (i >= p.length) throw new TypeError("bad request payload");
    const len = p[i++];
    if (len > max || i + len > p.length) throw new TypeError("bad request payload");
    let s: string;
    try { s = new TextDecoder("utf-8", { fatal: true }).decode(p.subarray(i, i + len)); }
    catch { throw new TypeError("bad text field"); }
    i += len;
    return s;
  };
  const name = field(MERCHANT_NAME_MAX), purpose = field(MERCHANT_PURPOSE_MAX), reference = field(MERCHANT_REF_MAX);
  let evmDeposit: string | undefined;
  let stellarDeposit: string | undefined;
  // v2/v3 have no asset field: USDC. v4 appends assetId 1B after the v3 body.
  let assetId = 2n;
  if (version >= 3) {
    if (i + 21 > p.length) throw new TypeError("bad request payload");
    const evm = p.subarray(i, i + 20); i += 20;
    if (evm.some((b) => b !== 0)) evmDeposit = "0x" + [...evm].map((b) => b.toString(16).padStart(2, "0")).join("");
    stellarDeposit = field(56) || undefined;
  }
  if (version === 4) {
    if (i + 1 !== p.length) throw new TypeError("bad request payload");
    assetId = BigInt(p[i++]);
    // Canonical v4 is non-USDC only (USDC mints v2/v3); anything else is a
    // tampered or unknown asset and must not be priced as a known one.
    if (assetId !== 3n && assetId !== 4n) throw new TypeError("bad merchant request asset");
  }
  if (i !== p.length) throw new TypeError("bad request payload");
  const r = merchantRequestFor(address, {
    assetId,
    amount: fromBE(p.subarray(0, 12)), expiry: Number(fromBE(p.subarray(12, 18))),
    name, purpose, reference, evmDeposit, stellarDeposit,
  });
  if (r.name !== name || r.purpose !== purpose || r.reference !== reference) throw new TypeError("non-canonical text field");
  return r;
}

export function isMerchantRequest(url: string): boolean {
  const frag = url.includes("#") ? url.slice(url.indexOf("#") + 1) : url;
  return frag.startsWith("v2.") || frag.startsWith("v3.") || frag.startsWith("v4.");
}

export function merchantRequestExpired(r: MerchantRequest, nowSec = Math.floor(Date.now() / 1000)): boolean {
  return r.expiry > 0 && nowSec > r.expiry;
}
