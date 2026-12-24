// Names-desk policy + quote binding (pure; no chain or env access).
//
// Canonical registry: Base (Base Sepolia in testnet). Users claim from
// whatever supported private stablecoin balance they already hold; the
// desk submits the registry claim on Base. First basic name is free in
// beta. Premium/short/extra/business names are quoted as paid, but final
// pricing is deliberately NOT invented here: paid quotes carry
// priceUsdMicro=null and pricingStatus="beta_unpriced", and the claim
// path fails closed until pricing + private-payment watching land.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const RESERVED_NAMES = [
  "batin", "batinpay", "batinofficial", "batinsupport",
  "support", "admin", "official", "security",
] as const;

const TRUST_WORDS = ["batin", "support", "admin", "official", "security", "helpdesk", "moderator"];

/** Confusable skeleton: 0/o, 1/l/i, 3/e, 4/a, 5/s, 7/t, rn/m, vv/w. */
export function nameSkeleton(name: string): string {
  return name
    .replace(/rn/g, "m").replace(/vv/g, "w")
    .replace(/0/g, "o").replace(/[1i]/g, "l").replace(/3/g, "e")
    .replace(/4/g, "a").replace(/5/g, "s").replace(/7/g, "t");
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

export type NameClass = "reserved" | "lookalike" | "premium" | "business" | "basic";

export function classifyName(name: string, kind?: string): { cls: NameClass; reason: string } {
  if ((RESERVED_NAMES as readonly string[]).includes(name)) {
    return { cls: "reserved", reason: "That name is reserved for Batin." };
  }
  const skel = nameSkeleton(name);
  for (const word of TRUST_WORDS) {
    if (skel === nameSkeleton(word) || skel.includes(nameSkeleton(word))) {
      return { cls: "lookalike", reason: "That name looks like an official Batin name." };
    }
    if (word.length >= 5 && editDistance(skel, nameSkeleton(word)) <= 1) {
      return { cls: "lookalike", reason: "That name looks like an official Batin name." };
    }
  }
  if (kind === "business") return { cls: "business", reason: "Business names are paid after beta pricing." };
  if (name.length <= 5) return { cls: "premium", reason: "Short names are premium." };
  if (/^(.)\1+$/.test(name) || /^(.{2})\1+$/.test(name)) {
    return { cls: "premium", reason: "Pattern names are premium." };
  }
  return { cls: "basic", reason: "Basic name." };
}

export interface NameQuote {
  v: 1;
  quoteId: string;
  name: string;
  cls: NameClass;
  /** Owner identity bound into the quote; desk cannot redirect. */
  ownerPub: string; viewX: string; viewY: string; authX: string; authY: string;
  registry: string;
  registryChainId: number;
  nonce: string;
  /** 0 = free beta claim. null = paid, final pricing not set yet. */
  priceUsdMicro: number | null;
  pricingStatus: "free_beta" | "beta_unpriced";
  payment: { chain: string; asset: number; symbol: string } | null;
  refundAddress: string;
  expiresAt: number;
  issuedAt: number;
}

export function quoteIdFor(q: Omit<NameQuote, "quoteId">): string {
  return createHash("sha256").update(stable(q)).digest("hex").slice(0, 32);
}

function stable(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}

export function signQuote(secret: string, q: NameQuote): string {
  return createHmac("sha256", secret).update("batin-names-quote-v1\0").update(stable(q)).digest("hex");
}

export function verifyQuote(secret: string, q: NameQuote, sig: string): boolean {
  if (!q || q.v !== 1 || typeof sig !== "string") return false;
  const { quoteId, ...rest } = q;
  if (quoteIdFor(rest) !== quoteId) return false;
  const expected = signQuote(secret, q);
  const a = Buffer.from(expected), b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Quote must match the claim proof exactly, or the desk refuses. */
export function quoteMatchesProof(
  q: NameQuote,
  proof: { name: string; ownerPub: bigint; viewX: bigint; viewY: bigint; authX: bigint; authY: bigint },
): boolean {
  return q.name === proof.name
    && q.ownerPub === proof.ownerPub.toString()
    && q.viewX === proof.viewX.toString()
    && q.viewY === proof.viewY.toString()
    && q.authX === proof.authX.toString()
    && q.authY === proof.authY.toString();
}

export type DeskStatus =
  | "quoted" | "awaiting_payment" | "payment_seen" | "claiming"
  | "claimed" | "refund_required" | "refunded" | "expired" | "failed";

/** Honest state machine. Paid quotes cannot reach claiming without a
 *  verified payment; taken/expired after payment routes to refund. */
export function nextStatus(
  cur: DeskStatus,
  event: "pay_seen" | "claim_start" | "claim_ok" | "claim_taken" | "expire" | "refund_ok" | "fail",
  paid: boolean,
): DeskStatus {
  switch (cur) {
    case "quoted":
      if (event === "pay_seen") return "payment_seen";
      if (event === "claim_start") return paid ? "awaiting_payment" : "claiming";
      if (event === "expire") return "expired";
      return cur;
    case "awaiting_payment":
      if (event === "pay_seen") return "payment_seen";
      if (event === "expire") return "expired";
      return cur;
    case "payment_seen":
      if (event === "claim_start") return "claiming";
      if (event === "expire" || event === "claim_taken") return "refund_required";
      return cur;
    case "claiming":
      if (event === "claim_ok") return "claimed";
      if (event === "claim_taken") return paid ? "refund_required" : "failed";
      if (event === "fail") return paid ? "refund_required" : "failed";
      return cur;
    case "refund_required":
      return event === "refund_ok" ? "refunded" : cur;
    default:
      return cur;
  }
}
