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
  if (tokenId !== 0n && tokenId !== 1n && tokenId !== 2n) throw new TypeError("tokenId must be 0, 1 or 2");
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
  asset: 0 | 1 | 2;
  /** Base units. "0" when the payer chooses the amount. */
  amount: string;
  label: string;
  /** Notes at this leaf index or below were already in the tree when the ask was anchored. */
  afterLeaf: number;
  /** False until the first sync has recorded `afterLeaf`. Existing notes are not payments. */
  anchored: boolean;
  /** Set only when one open ask matches one new note. */
  paidCommitment?: string;
}

export interface IncomingNoteRef {
  commitment: string;
  leafIndex: number;
  tokenId: 1 | 2;
  amount: string;
}

export interface AmbiguousPayment {
  asset: 1 | 2;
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
    if (a.paidCommitment || (a.asset !== 1 && a.asset !== 2) || a.amount === "0") continue;
    const k = `${a.asset}:${a.amount}`;
    const g = groups.get(k);
    if (g) g.push(a);
    else groups.set(k, [a]);
  }

  const ambiguous: AmbiguousPayment[] = [];
  const newlyPaid: PaymentAsk[] = [];
  for (const [k, group] of groups) {
    const asset = Number(k.slice(0, 1)) as 1 | 2;
    const amount = k.slice(2);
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
