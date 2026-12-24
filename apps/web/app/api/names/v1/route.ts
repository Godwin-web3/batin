// Names desk: canonical BatinNames registry on Base, claim from any chain.
//
// Flow: POST {action:"quote", proof, kind?, payment?, refundAddress?}
//   -> signed quote binding name/owner keys/registry/nonce/price/expiry/
//      refund address. First basic name free in beta (price 0).
//      Premium/short/extra/business: paid class, price null
//      (beta_unpriced) — final pricing is not invented here.
// POST {action:"claim", quote, signature, proof}
//   -> free quote: desk submits claim on Base with its dedicated key.
//      The claim signature binds label/chainId/registry/node/nonce/owner
//      keys, so the desk cannot redirect the name. Idempotent: a retry
//      after the record lands returns claimed instead of double-sending.
//      Paid quote: fails closed 402 awaiting_payment until pricing +
//      private-payment watching land; no payment is taken here yet, so
//      nothing can strand. Refund state machine lives in names-desk-core.
// POST {action:"status", name} -> availability/reserved/class.
// Legacy bare-proof POST is treated as quote+claim for the free path.
import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { baseSepolia } from "viem/chains";
import {
  verifyNameSig, addressFromName, normalizeTag, NAME_CLAIM_LABEL, type NameProof,
} from "@batin/sdk";
import { CHAIN_ASSETS, NAMES_REGISTRY, type ChainKey } from "@/lib/config";
import { NAMES_ABI, ownName } from "@/lib/names";
import { namesDeskAccount } from "@/lib/server/chain";
import { clientKey, limits } from "@/lib/server/limits";
import {
  classifyName, quoteIdFor, quoteMatchesProof, signQuote, verifyQuote,
  type NameQuote,
} from "@/lib/server/names-desk-core";
import { mutateState, solverStateConfigured } from "@/lib/server/solver-state";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const j = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

const baseClient = () => createPublicClient({
  chain: baseSepolia, transport: http(NAMES_REGISTRY.rpc, { retryCount: 2, timeout: 15_000 }),
});

function big(v: unknown): bigint {
  if (typeof v !== "string" && typeof v !== "number" && typeof v !== "bigint") throw new Error("bad field");
  return BigInt(v);
}
function parseProof(b: any): NameProof {
  return {
    name: normalizeTag(String(b.name)), ownerPub: big(b.ownerPub), viewX: big(b.viewX), viewY: big(b.viewY),
    authX: big(b.authX), authY: big(b.authY),
    sigRx: big(b.sigRx), sigRy: big(b.sigRy), sigS: big(b.sigS), signerX: big(b.signerX), signerY: big(b.signerY),
  };
}
function proofOk(proof: NameProof): boolean {
  return verifyNameSig(NAME_CLAIM_LABEL, proof, {
    chainId: BigInt(NAMES_REGISTRY.chainId), contract: NAMES_REGISTRY.address, nonce: 0n,
  }) && proof.signerX === proof.authX && proof.signerY === proof.authY;
}
function quoteSecret(): string | null {
  return process.env.BATIN_NAMES_DESK_QUOTE_SECRET?.trim()
    || process.env.BATIN_SOLVER_STATE_HMAC_SECRET?.trim()
    || process.env.BATIN_NAMES_DESK_KEY?.trim() || null;
}

/** Supported private stablecoin balances a paid claim may use later.
 *  Watcher status is honest: payment watching is not wired yet. */
function paymentOptions() {
  const out: { chain: ChainKey; asset: number; symbol: string; watcher: string }[] = [];
  for (const [chain, assets] of Object.entries(CHAIN_ASSETS) as [ChainKey, typeof CHAIN_ASSETS[ChainKey]][]) {
    for (const a of assets) {
      if (a.asset === 2 || a.asset === 3 || a.asset === 4) {
        out.push({ chain, asset: a.asset, symbol: a.symbol, watcher: "not_wired_beta" });
      }
    }
  }
  return out;
}

// In-process fencing + idempotency. Durable doc when solver state is
// configured; preview state is blocked by design, so preview uses this
// map plus on-chain record checks (a landed claim is the truth).
const g = globalThis as any;
const deskState: Map<string, { status: string; hash?: string; fence: number }> =
  (g.__batinNamesDesk ??= new Map());
const identityHits: Map<string, number[]> = (g.__batinNamesIdentity ??= new Map());

function identityRateOk(proof: NameProof): boolean {
  const id = `${proof.ownerPub}:${proof.authX}:${proof.authY}`;
  const now = Date.now();
  const hits = (identityHits.get(id) ?? []).filter((t) => now - t < 3_600_000);
  if (hits.length >= 5) { identityHits.set(id, hits); return false; }
  hits.push(now); identityHits.set(id, hits);
  return true;
}

async function recordOf(name: string) {
  const out = await baseClient().readContract({
    address: NAMES_REGISTRY.address as Hex, abi: NAMES_ABI, functionName: "resolve", args: [name],
  }) as readonly [bigint, bigint, bigint];
  return out[1] === 0n && out[2] === 0n ? null : out;
}

async function makeQuote(body: any) {
  const secret = quoteSecret();
  if (!secret) return j(503, { code: "NotConfigured", error: "The names desk is not configured." });
  let proof: NameProof;
  try { proof = parseProof(body.proof ?? body); }
  catch { return j(400, { code: "BadName", error: "Use 3 to 16 letters or numbers, starting with a letter." }); }
  if (!proofOk(proof)) return j(400, { code: "BadSignature", error: "This name is not signed by that Batin address for the Base registry." });
  const { cls, reason } = classifyName(proof.name, typeof body.kind === "string" ? body.kind : undefined);
  if (cls === "reserved" || cls === "lookalike") return j(409, { code: cls === "reserved" ? "Reserved" : "Lookalike", error: reason });
  const existing = await recordOf(proof.name).catch(() => undefined);
  if (existing === undefined) return j(502, { code: "LookupFailed", error: "Couldn't check the Base registry just now." });
  if (existing) {
    const mine = existing[0] === proof.ownerPub && existing[1] === proof.viewX && existing[2] === proof.viewY;
    return j(409, { code: mine ? "AlreadyYours" : "Taken", error: mine ? "That name is already yours." : "That name is already claimed." });
  }
  let mine: string | null;
  try { mine = await ownName(baseClient() as never, addressFromName(proof.ownerPub, proof.viewX, proof.viewY)); }
  catch { return j(502, { code: "LookupFailed", error: "Couldn't check whether this address already has a name." }); }
  if (mine && mine !== proof.name) {
    // Extra name for an identity that already holds one: paid class.
    return paidQuote(secret, proof, "premium", "Extra names are paid after beta pricing.", body);
  }
  if (cls !== "basic") return paidQuote(secret, proof, cls, reason, body);
  const now = Date.now();
  const base = {
    v: 1 as const, name: proof.name, cls,
    ownerPub: proof.ownerPub.toString(), viewX: proof.viewX.toString(), viewY: proof.viewY.toString(),
    authX: proof.authX.toString(), authY: proof.authY.toString(),
    registry: NAMES_REGISTRY.address, registryChainId: NAMES_REGISTRY.chainId, nonce: "0",
    priceUsdMicro: 0, pricingStatus: "free_beta" as const, payment: null,
    refundAddress: addressFromName(proof.ownerPub, proof.viewX, proof.viewY),
    expiresAt: now + 10 * 60_000, issuedAt: now,
  };
  const quote: NameQuote = { ...base, quoteId: quoteIdFor(base) };
  return j(200, { quote, signature: signQuote(secret, quote), free: true });
}

function paidQuote(secret: string, proof: NameProof, cls: NameQuote["cls"], reason: string, body: any) {
  const now = Date.now();
  const pay = body.payment && typeof body.payment === "object"
    ? { chain: String(body.payment.chain ?? ""), asset: Number(body.payment.asset ?? 0), symbol: String(body.payment.symbol ?? "") }
    : null;
  const base = {
    v: 1 as const, name: proof.name, cls,
    ownerPub: proof.ownerPub.toString(), viewX: proof.viewX.toString(), viewY: proof.viewY.toString(),
    authX: proof.authX.toString(), authY: proof.authY.toString(),
    registry: NAMES_REGISTRY.address, registryChainId: NAMES_REGISTRY.chainId, nonce: "0",
    priceUsdMicro: null, pricingStatus: "beta_unpriced" as const, payment: pay,
    refundAddress: typeof body.refundAddress === "string" && body.refundAddress.startsWith("batin1")
      ? body.refundAddress : addressFromName(proof.ownerPub, proof.viewX, proof.viewY),
    expiresAt: now + 10 * 60_000, issuedAt: now,
  };
  const quote: NameQuote = { ...base, quoteId: quoteIdFor(base) };
  return j(200, {
    quote, signature: signQuote(secret, quote), free: false, reason,
    paymentOptions: paymentOptions(),
    note: "Paid names are not priced yet in beta. No payment is taken; this quote cannot claim until pricing and private-payment watching land.",
  });
}

async function claim(body: any) {
  const secret = quoteSecret();
  if (!secret) return j(503, { code: "NotConfigured", error: "The names desk is not configured." });
  let proof: NameProof;
  try { proof = parseProof(body.proof); }
  catch { return j(400, { code: "BadRequest", error: "That claim is not readable." }); }
  const quote = body.quote as NameQuote;
  if (!quote || !verifyQuote(secret, quote, String(body.signature ?? ""))) {
    return j(400, { code: "BadQuote", error: "That quote is not valid. Ask for a fresh quote." });
  }
  if (quote.expiresAt < Date.now()) return j(410, { code: "QuoteExpired", error: "That quote expired. Ask for a fresh one; nothing was paid." });
  if (!quoteMatchesProof(quote, proof) || !proofOk(proof)) {
    return j(400, { code: "QuoteMismatch", error: "The quote and the signed name do not match." });
  }
  if (quote.registry.toLowerCase() !== NAMES_REGISTRY.address.toLowerCase()
    || quote.registryChainId !== NAMES_REGISTRY.chainId) {
    return j(400, { code: "WrongRegistry", error: "That quote is for a different registry." });
  }
  if (quote.priceUsdMicro !== 0) {
    return j(402, {
      code: "AwaitingPayment", status: "awaiting_payment",
      error: "Paid names are not priced yet in beta, so the desk will not take payment or claim this name yet.",
      paymentOptions: paymentOptions(),
    });
  }
  const acct = namesDeskAccount();
  if (!acct) return j(503, { code: "NotConfigured", error: "The names desk key is not configured." });

  // Fencing: one in-flight claim per quote; retries see the same state.
  const prior = deskState.get(quote.quoteId);
  if (prior?.status === "claimed") return j(200, { hash: prior.hash ?? null, name: proof.name, status: "claimed", idempotent: true });
  if (prior?.status === "claiming") return j(409, { code: "InFlight", error: "That claim is already being submitted." });
  const fence = (prior?.fence ?? 0) + 1;
  deskState.set(quote.quoteId, { status: "claiming", fence });
  if (solverStateConfigured()) {
    await mutateState("names-desk", () => ({} as Record<string, unknown>), (d) => {
      d[quote.quoteId] = { name: proof.name, status: "claiming", fence, at: Date.now() };
      return d;
    }).catch(() => { /* on-chain record remains the idempotency truth */ });
  }
  try {
    const client = baseClient();
    if (await client.getChainId() !== NAMES_REGISTRY.chainId) throw new Error("not Base Sepolia");
    const existing = await recordOf(proof.name);
    if (existing) {
      const mine = existing[0] === proof.ownerPub && existing[1] === proof.viewX && existing[2] === proof.viewY;
      deskState.set(quote.quoteId, { status: mine ? "claimed" : "failed", fence });
      return mine
        ? j(200, { hash: null, name: proof.name, status: "claimed", idempotent: true })
        : j(409, { code: "Taken", error: "That name was claimed first. Nothing was paid." });
    }
    const wallet = createWalletClient({ chain: baseSepolia, transport: http(NAMES_REGISTRY.rpc), account: acct });
    const args = [proof.name, proof.ownerPub, proof.viewX, proof.viewY, proof.authX, proof.authY, proof.sigRx, proof.sigRy, proof.sigS] as const;
    const { request } = await client.simulateContract({
      address: NAMES_REGISTRY.address as Hex, abi: NAMES_ABI, functionName: "claim", args, account: acct,
    });
    const hash = await wallet.writeContract(request);
    const rc = await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
    if (rc.status !== "success") throw new Error("reverted");
    deskState.set(quote.quoteId, { status: "claimed", hash, fence });
    return j(200, { hash, name: proof.name, status: "claimed", registry: NAMES_REGISTRY.address, chainId: NAMES_REGISTRY.chainId });
  } catch (e) {
    deskState.set(quote.quoteId, { status: "failed", fence });
    const m = String((e as { shortMessage?: string })?.shortMessage ?? (e as Error)?.message ?? e);
    if (/Taken/.test(m)) return j(409, { code: "Taken", error: "That name was claimed first. Nothing was paid." });
    if (/Reserved/.test(m)) return j(409, { code: "Reserved", error: "That name is reserved." });
    if (/BadSignature|BadKey|BadName/.test(m)) return j(400, { code: "BadSignature", error: "The Base registry refused the signature." });
    return j(502, { code: "SendFailed", error: "The name did not land on Base. Nothing was saved or paid." });
  }
}

export async function POST(req: Request) {
  const who = clientKey(req);
  if (!limits.names.take(who)) return j(429, { code: "RateLimited", error: "Too many name requests from here. Try again later." });
  let body: any;
  try { body = await req.json(); }
  catch { limits.names.putBack(who); return j(400, { code: "BadRequest", error: "That request is not readable." }); }
  try {
    if (body.action === "status") {
      let name: string;
      try { name = normalizeTag(String(body.name)); }
      catch { return j(400, { code: "BadName", error: "Use 3 to 16 letters or numbers, starting with a letter." }); }
      const { cls, reason } = classifyName(name, typeof body.kind === "string" ? body.kind : undefined);
      const existing = cls === "reserved" || cls === "lookalike" ? null : await recordOf(name);
      return j(200, {
        name, cls, reason, available: !existing && cls !== "reserved" && cls !== "lookalike",
        free: cls === "basic" && !existing, registry: NAMES_REGISTRY.address, chainId: NAMES_REGISTRY.chainId,
      });
    }
    if (body.action === "quote") {
      const proof = (() => { try { return parseProof(body.proof ?? body); } catch { return null; } })();
      if (proof && !identityRateOk(proof)) return j(429, { code: "RateLimited", error: "Too many name quotes for this identity. Try again later." });
      return await makeQuote(body);
    }
    if (body.action === "claim") return await claim(body);
    // Legacy bare proof: quote then claim in one call (free path only).
    const qRes = await makeQuote({ proof: body });
    const qBody = await qRes.clone().json().catch(() => ({}));
    if (!qRes.ok || !qBody.quote) return qRes;
    if (!qBody.free) return j(402, { code: "AwaitingPayment", ...qBody });
    return await claim({ quote: qBody.quote, signature: qBody.signature, proof: body });
  } catch {
    return j(502, { code: "DeskFailed", error: "The names desk could not finish that. Nothing was paid." });
  }
}
