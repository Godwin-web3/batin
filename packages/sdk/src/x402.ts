// Private pay-per-call over HTTP, in the style of x402. A server answers 402 with what it wants;
// the client pays by funding a one-time claim link from its hidden balance and retries with the
// link in a header; the server claims the link into its own hidden balance BEFORE it serves.
// The server learns the price it asked for and nothing about who paid: the link holds a fresh
// one-time key, and the payment is a private transfer submitted by the relayer.
// It still sees the caller's IP and anything else the request carries, as any HTTP server does.
import type { Hex } from "viem";
import { parseLink, linkCommitment, linkKeys, type Link } from "./link.ts";
import { nullifier } from "./poseidon.ts";
import { DEPLOYMENT } from "./chain.ts";
import type { BatinWallet, Submitter, ClaimResult } from "./client.ts";

export const X402_SCHEME = "batin-link";
export const X402_NETWORK = "sei-atlantic-2";
export const PAYMENT_HEADER = "x-payment";
export const PAYMENT_RESPONSE_HEADER = "x-payment-response";

export interface PaymentRequirements {
  scheme: typeof X402_SCHEME;
  network: typeof X402_NETWORK;
  chainId: string;
  pool: string;
  /** "1" SEI, "2" USDC */
  tokenId: string;
  /** Base units. */
  maxAmountRequired: string;
  resource: string;
  description?: string;
  mimeType?: string;
  maxTimeoutSeconds: number;
}
export interface PaymentRequired { x402Version: 1; error: string; accepts: PaymentRequirements[] }
export interface PaymentPayload { x402Version: 1; scheme: typeof X402_SCHEME; network: typeof X402_NETWORK; payload: { link: string } }

const b64 = (s: string) => (typeof Buffer !== "undefined" ? Buffer.from(s, "utf8").toString("base64") : btoa(unescape(encodeURIComponent(s))));
const unb64 = (s: string) => (typeof Buffer !== "undefined" ? Buffer.from(s, "base64").toString("utf8") : decodeURIComponent(escape(atob(s))));

export function paymentRequired(o: { tokenId: bigint; amount: bigint; resource: string; description?: string; mimeType?: string }): PaymentRequired {
  if (o.tokenId < 1n || o.tokenId > 4n) throw new TypeError("tokenId must be 1 (native), 2 (USDC), 3 (USDG) or 4 (cNGN)");
  if (o.amount <= 0n) throw new RangeError("amount must be above zero");
  return {
    x402Version: 1, error: "payment required",
    accepts: [{
      scheme: X402_SCHEME, network: X402_NETWORK, chainId: String(DEPLOYMENT.chainId), pool: DEPLOYMENT.pool.toLowerCase(),
      tokenId: String(o.tokenId), maxAmountRequired: String(o.amount), resource: o.resource, description: o.description, mimeType: o.mimeType, maxTimeoutSeconds: 180,
    }],
  };
}

export function encodePayment(linkUrl: string): string {
  const p: PaymentPayload = { x402Version: 1, scheme: X402_SCHEME, network: X402_NETWORK, payload: { link: linkUrl } };
  return b64(JSON.stringify(p));
}
export function decodePayment(header: string): PaymentPayload {
  const p = JSON.parse(unb64(header.trim()));
  if (p?.x402Version !== 1 || p.scheme !== X402_SCHEME || p.network !== X402_NETWORK || typeof p.payload?.link !== "string") throw new TypeError("not a batin-link payment");
  return p;
}

/** Picks our scheme from a 402 body. Null if the server doesn't accept Batin. */
export function pickRequirements(body: unknown): PaymentRequirements | null {
  const acc = (body as PaymentRequired)?.accepts;
  if (!Array.isArray(acc)) return null;
  const r = acc.find((a) => a?.scheme === X402_SCHEME && a.network === X402_NETWORK);
  if (!r) return null;
  if (BigInt(r.chainId) !== DEPLOYMENT.chainId || r.pool.toLowerCase() !== DEPLOYMENT.pool.toLowerCase()) return null;
  return r;
}

/** Seller check before claiming: the link is for this pool, this asset, and at least the price. */
export function checkPayment(p: PaymentPayload, req: { tokenId: bigint; amount: bigint }): { ok: true; link: Link } | { ok: false; reason: string } {
  let link: Link;
  try { link = parseLink(p.payload.link); } catch { return { ok: false, reason: "not a claim link" }; }
  if (link.chainId !== DEPLOYMENT.chainId || link.pool.toLowerCase() !== DEPLOYMENT.pool.toLowerCase()) return { ok: false, reason: "wrong network" };
  if (link.tokenId !== req.tokenId) return { ok: false, reason: "wrong asset" };
  if (link.amount < req.amount) return { ok: false, reason: "amount below the price" };
  return { ok: true, link };
}

/** Seller: claims the link into the seller's wallet. Serve only when status is "claimed". */
export async function settlePayment(wallet: BatinWallet, submit: Submitter, header: string, req: { tokenId: bigint; amount: bigint }, relayer?: string): Promise<{ ok: true; hash: Hex; amount: bigint } | { ok: false; reason: string; status?: ClaimResult["status"] }> {
  let p: PaymentPayload;
  try { p = decodePayment(header); } catch (e: any) { return { ok: false, reason: e.message }; }
  const c = checkPayment(p, req);
  if (!c.ok) return c;
  const r = await wallet.claim(c.link, submit, relayer);
  if (r.status !== "claimed") return { ok: false, reason: r.status === "already-claimed" ? "this link was already used" : r.status === "not-found" ? "the paying transfer hasn't landed yet" : "wrong network", status: r.status };
  return { ok: true, hash: r.hash, amount: c.link.amount };
}

/** Buyer: funds a link for the asked price and returns the header value. The link is the receipt. */
export async function payRequirements(wallet: BatinWallet, submit: Submitter, r: PaymentRequirements, opts: { maxAmount?: bigint; origin?: string } = {}): Promise<{ header: string; link: string; hash: Hex }> {
  const amount = BigInt(r.maxAmountRequired), tokenId = BigInt(r.tokenId);
  if (opts.maxAmount !== undefined && amount > opts.maxAmount) throw new Error(`price ${amount} is above the limit ${opts.maxAmount}`);
  const { url, tx } = await wallet.createPaymentLink(tokenId, amount, undefined, opts.origin);
  const { hash } = await submit(tx);
  const rc = await wallet.client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`payment transfer reverted: ${hash}`);
  await wallet.sync(rc.blockNumber);
  return { header: encodePayment(url), link: url, hash };
}

/** The link's nullifier, so a buyer can tell whether the seller has claimed it. */
export function linkNullifier(link: Link, leafIndex: number): bigint {
  return nullifier(linkCommitment(link), BigInt(leafIndex), linkKeys(link.linkSecret).spendKey);
}
