import { NextResponse, after } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { decodeAddress } from "@batin/sdk";
import { checkoutStore, checkoutClaimStore } from "@/lib/server/backup-store";
import {
  hashSecret, secretMatches, parseCheckoutAmount, parseCheckoutAssetId, pickReceipt,
  webhookSignature, webhookUrlOk, type ShieldReceipt,
} from "@/lib/server/checkout-core";
import { limits, clientKey } from "@/lib/server/limits";
import { shieldReceipts, shieldServerlessConfigured, maybeShieldTick } from "@/lib/server/serverless-shield";
export const dynamic = "force-dynamic";
const j = (s: number, b: any) => NextResponse.json(b, { status: s, headers: { "cache-control": "no-store" } });
// Checkout sessions: merchant creates session (amount/assetId/reference/webhook),
// status checks solver shield-sweep receipts (on-chain shield deposit for
// receiver, amount match) and fires a signed webhook itself. mark_paid is
// the authenticated fallback. Both status and mark_paid need the session
// secret, and one receipt tx can pay for exactly one session (see
// lib/server/checkout-core.ts). Detection needs SOLVER_RECEIPTS_SECRET set
// on both this deployment and the solver; without it detection stays off
// rather than reading receipts unauthenticated. See docs/checkout.md.

// Serialise receipt claiming per tx within this instance; the claim store
// makes it durable across instances (a cross-instance race can still slip
// through the blob store's lack of CAS — residual, noted in the audit).
const g = globalThis as any;
const claimLocks: Map<string, Promise<unknown>> = (g.__batinCheckoutClaims ??= new Map());
function withClaimLock<T>(tx: string, run: () => Promise<T>): Promise<T> {
  const prev = claimLocks.get(tx) ?? Promise.resolve();
  const next = prev.then(run, run);
  claimLocks.set(tx, next.catch(() => {}));
  return next;
}

async function fireWebhook(url: string, storedHash: string, payloadObj: unknown) {
  const payload = JSON.stringify(payloadObj);
  try {
    await fetch(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
      headers: {
        "content-type": "application/json", "x-batin-event": "checkout.paid",
        "x-batin-signature": webhookSignature(storedHash, payload),
      },
      body: payload,
    });
  } catch (e: any) {
    console.error("checkout webhook failed", e?.message);
  }
}

export async function POST(req: Request) {
  const store = checkoutStore(); if (!store) return j(503, { error: "checkout not configured" });
  if (!limits.backupWrite.take(clientKey(req))) return j(429, { error: "try later" });
  const text = await req.text().catch(() => "");
  if (text.length > 4096) return j(413, { error: "body too large" });
  let b: any; try { b = JSON.parse(text); } catch { return j(400, { error: "bad body" }); }
  if (b.action === "create") {
    if (b.amount !== undefined && parseCheckoutAmount(b.amount) === null)
      return j(400, { error: "bad amount" });
    // assetId: 2 USDC (default), 3 USDG, 4 cNGN. `asset` accepted as alias
    // (the checkout URL param name). Unknown assets are refused, not
    // silently priced as USDC.
    const assetId = parseCheckoutAssetId(b.assetId ?? b.asset);
    if (assetId === null) return j(400, { error: "assetId must be 2 (USDC), 3 (USDG) or 4 (cNGN)" });
    if (b.webhookUrl && !webhookUrlOk(b.webhookUrl))
      return j(400, { error: "webhook must be a public https URL" });
    let receiver: string | null = null;
    if (b.receiver) {
      try { decodeAddress(String(b.receiver)); receiver = String(b.receiver); }
      catch { return j(400, { error: "bad receiver address" }); }
    }
    const id = "cs_" + randomBytes(12).toString("hex");
    const secret = "whsec_" + randomBytes(24).toString("base64url");
    const origin = new URL(req.url).origin;
    const q = new URLSearchParams();
    if (b.amount) q.set("amount", b.amount);
    if (assetId !== 2) q.set("asset", String(assetId));
    if (b.name) q.set("name", String(b.name).slice(0, 32));
    if (b.purpose) q.set("purpose", String(b.purpose).slice(0, 64));
    if (b.reference) q.set("reference", String(b.reference).slice(0, 24));
    await store.put(id, {
      blob: {
        status: "open", amount: b.amount || null, assetId,
        reference: b.reference ? String(b.reference).slice(0, 64) : null,
        webhookUrl: b.webhookUrl || null, receiver,
        createdAt: new Date().toISOString(),
      },
      writeTokenHash: hashSecret(secret), updatedAt: new Date().toISOString(),
    });
    return j(201, { id, status: "open", assetId, checkoutUrl: `${origin}/checkout?${q}`, webhookSecret: secret });
  }
  if (b.action === "status" || b.action === "mark_paid") {
    if (!/^cs_[0-9a-f]{24}$/.test(b.id || "")) return j(400, { error: "bad session id" });
    const rec: any = await store.get(b.id).catch(() => null);
    if (!rec) return j(404, { error: "no such session" });
    // The id is not a credential: status triggers detection + webhook, so it
    // needs the same secret as mark_paid.
    if (!secretMatches(b.secret, rec.writeTokenHash)) return j(403, { error: "bad secret" });
    if (b.action === "mark_paid") {
      if (rec.blob.status !== "paid") {
        rec.blob.status = "paid"; rec.blob.paidAt = new Date().toISOString();
        rec.updatedAt = rec.blob.paidAt;
        await store.put(b.id, rec);
        if (rec.blob.webhookUrl)
          await fireWebhook(rec.blob.webhookUrl, rec.writeTokenHash,
            { id: b.id, status: "paid", amount: rec.blob.amount, assetId: parseCheckoutAssetId(rec.blob.assetId) ?? 2, reference: rec.blob.reference, paidAt: rec.blob.paidAt });
      }
      return j(200, { id: b.id, status: "paid" });
    }
    // status: paid detection from shield-sweep receipts.
    if (rec.blob.status === "open" && rec.blob.receiver && rec.blob.amount) {
      try {
        const origin = (process.env.SOLVER_URL || process.env.NEXT_PUBLIC_SOLVER_URL || "").replace(/\/$/, "");
        const receiptsSecret = process.env.SOLVER_RECEIPTS_SECRET;
        const want = parseCheckoutAmount(rec.blob.amount);
        // Legacy sessions have no assetId: USDC. A malformed stored assetId
        // disables detection rather than guessing an asset.
        const sessionAssetId = parseCheckoutAssetId(rec.blob.assetId);
        if (receiptsSecret && want !== null && sessionAssetId !== null && (shieldServerlessConfigured() || origin)) {
          // Serverless watcher: receipts are local Blob state, and the
          // status poll itself drives an opportunistic sweep tick after
          // the response (next poll sees the paid receipt). Otherwise
          // the solver process serves receipts as before.
          let data: any = {};
          if (shieldServerlessConfigured()) {
            after(() => maybeShieldTick(new URL(req.url).origin));
            data = await shieldReceipts(
              { receiver: rec.blob.receiver, since: rec.blob.createdAt },
              new URL(req.url).origin, { serverSecretOk: true },
            ).catch(() => ({}));
          } else {
            const r = await fetch(origin + "/shield-receipts", {
              method: "POST",
              headers: { "content-type": "application/json", "x-batin-receipts-secret": receiptsSecret },
              body: JSON.stringify({ receiver: rec.blob.receiver, since: rec.blob.createdAt }),
              signal: AbortSignal.timeout(10_000),
            });
            data = await r.json().catch(() => ({}));
          }
          const receipts: ShieldReceipt[] = Array.isArray(data.receipts) ? data.receipts : [];
          const claims = checkoutClaimStore();
          let hit: ShieldReceipt | null = null;
          for (const cand of receipts) {
            if (!pickReceipt([cand], want, rec.blob.createdAt, new Set(), sessionAssetId)) continue;
            hit = await withClaimLock(cand.tx, async () => {
              if (claims) {
                const key = createHash("sha256").update(cand.tx).digest("hex");
                const prior: any = await claims.get(key).catch(() => null);
                if (prior?.blob?.sessionId && prior.blob.sessionId !== b.id) return null;
                await claims.put(key, {
                  blob: { sessionId: b.id, tx: cand.tx },
                  writeTokenHash: rec.writeTokenHash, updatedAt: new Date().toISOString(),
                });
              }
              return cand;
            });
            if (hit) break;
          }
          if (hit) {
            rec.blob.status = "paid"; rec.blob.paidAt = hit.at; rec.blob.paidTx = hit.tx;
            rec.blob.paidChain = hit.chain; rec.blob.paidAssetId = sessionAssetId;
            rec.updatedAt = hit.at;
            await store.put(b.id, rec);
            if (rec.blob.webhookUrl)
              await fireWebhook(rec.blob.webhookUrl, rec.writeTokenHash,
                { id: b.id, status: "paid", amount: rec.blob.amount, assetId: sessionAssetId, reference: rec.blob.reference, paidAt: hit.at, tx: hit.tx, chain: hit.chain });
          }
        }
      } catch (e: any) { console.error("checkout receipt check failed", b.id, e?.message); }
    }
    const { receiver, webhookUrl, ...pub } = rec.blob;
    return j(200, { id: b.id, ...pub });
  }
  return j(400, { error: "bad action" });
}
