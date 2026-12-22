// Checkout session core logic (no Next/server-only imports, unit-testable).
//
// Security shape after the phase-B audit:
//  - status and mark_paid both need the session secret. The session id alone
//    used to let anyone trigger paid-detection and the merchant webhook.
//  - A shield receipt (one sweep tx) can pay for exactly ONE session. Before,
//    one payment satisfied every open session for that receiver/amount, so a
//    customer could pay once and collect several orders.
//  - Detection webhooks are HMAC-signed like mark_paid ones. The signing key
//    is sha256hex(webhookSecret): the server stores only that hash, and the
//    merchant can recompute it from the secret they were given. Before, the
//    detection webhook was unsigned, so anyone could forge "paid" events to
//    a merchant who trusted them.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const hashSecret = (s: string) => createHash("sha256").update(s).digest("hex");

export function secretMatches(presented: unknown, storedHash: string): boolean {
  if (typeof presented !== "string" || !presented) return false;
  const a = Buffer.from(hashSecret(presented));
  const b = Buffer.from(storedHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Checkout asset ids: 2 USDC, 3 USDG, 4 cNGN (all 6dp). Absent means
 *  USDC — sessions/receipts recorded before assetId existed were USDC-only.
 *  Anything else is malformed, never coerced to USDC. */
export type CheckoutAssetId = 2 | 3 | 4;
export function parseCheckoutAssetId(v: unknown): CheckoutAssetId | null {
  if (v === undefined || v === null) return 2;
  if (v === 2 || v === "2") return 2;
  if (v === 3 || v === "3") return 3;
  if (v === 4 || v === "4") return 4;
  return null;
}

/** Exact decimal stablecoin amount -> 6dp base units. No floats: "0.1" style
 *  rounding must never make the paid-detection threshold smaller than the
 *  amount the merchant asked for. Null when malformed or out of range. */
export function parseCheckoutAmount(amount: unknown): bigint | null {
  if (typeof amount !== "string" || !/^\d{1,9}(\.\d{1,6})?$/.test(amount)) return null;
  const [whole, frac = ""] = amount.split(".");
  const units = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0") || "0");
  if (units <= 0n || units > 1_000_000_000_000n) return null; // <= 1,000,000 units of the asset
  return units;
}

export interface ShieldReceipt {
  receiver: string; chain: string; amount: string; tx: string;
  depositId: string | null; at: string;
  /** Asset swept into the pool (2 USDC, 3 USDG, 4 cNGN). Absent on receipts
   *  recorded before assetId existed; those sweeps were USDC-only. */
  assetId?: number;
}

/** First receipt that can pay this session: same asset, at/after creation,
 *  at least the asked amount, and not already claimed by another session.
 *  Asset must match exactly — a cNGN sweep must never satisfy a USDC
 *  checkout (or the reverse), however large the number looks. */
export function pickReceipt(
  receipts: readonly ShieldReceipt[], want: bigint, since: string,
  claimedTxs: ReadonlySet<string>, assetId: CheckoutAssetId = 2,
): ShieldReceipt | null {
  for (const r of receipts) {
    if (parseCheckoutAssetId(r.assetId) !== assetId) continue;
    if (r.at < since || claimedTxs.has(r.tx)) continue;
    let amt: bigint;
    try { amt = BigInt(r.amount); } catch { continue; }
    if (amt >= want) return r;
  }
  return null;
}

/** x-batin-signature value for a webhook payload. Key = sha256hex(secret),
 *  which is exactly what the server stores as writeTokenHash. */
export function webhookSignature(storedHashOrSecretHash: string, payload: string): string {
  return createHmac("sha256", storedHashOrSecretHash).update(payload).digest("hex");
}

/** Webhook targets must be public https. Blocks loopback/private/link-local
 *  hostnames so a session cannot aim the server at internal services.
 *  (DNS rebinding to a private address remains a residual risk; the fetch
 *  also refuses redirects and times out.) */
export function webhookUrlOk(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > 512) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")
    || host.endsWith(".internal") || !host.includes(".")) return false;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224) return false;
  }
  if (host.startsWith("[") || host.includes(":")) return false; // no IP-literal v6 targets
  return true;
}
