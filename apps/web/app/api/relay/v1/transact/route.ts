// Testnet relayer/sponsor (Spec 5 "sponsor abuse"; packages/relayer/README.md). Order of checks:
// policy (free) -> reserve budget and nullifiers (sync) -> chain reads -> eth_call -> send.
import { NextResponse } from "next/server";
import { provedTxFromJSON, type ProvedTx } from "@batin/sdk";
import { checkPolicy, DEFAULT_LIMITS, SPONSORED_GAS_HOLD_WEI } from "../../../../../../../packages/relayer/src/policy.ts";
import { relayChain, relayerAccount } from "@/lib/server/chain";
import { limits, clientKey } from "@/lib/server/limits";
import { CONTRACTS, NETWORK, ASSETS } from "@/lib/config";
import { reserveDurableBudget, releaseDurableBudget } from "@/lib/server/durable-budget";
import { createHash } from "node:crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const j = (status: number, body: any) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function POST(req: Request) {
  const acct = relayerAccount();
  if (!acct) return j(503, { code: "NotConfigured", error: "relayer key not configured" });
  const who = clientKey(req);
  const fail = (status: number, code: string, error: string) => { limits.stats.refused++; console.log(`refuse ${code}`); return j(status, { code, error }); };
  const raw = await req.text();
  if (raw.length > 32_768) return fail(413, "TooLarge", "body too large");
  let tx: ProvedTx;
  try { tx = provedTxFromJSON(JSON.parse(raw)); } catch { return fail(400, "BadRequest", "malformed tx"); }
  const cfg = {
    relayer: acct.address, chainId: BigInt(NETWORK.chainId), pool: CONTRACTS.pool,
    minUnshieldFee: { "1": ASSETS[1].minUnshieldFee, "2": ASSETS[2].minUnshieldFee, "3": ASSETS[3].minUnshieldFee, "4": ASSETS[4].minUnshieldFee }, ...DEFAULT_LIMITS,
  };
  const pol = checkPolicy(tx, cfg);
  if (!pol.ok) return fail(400, pol.code, pol.error);
  const sponsored = pol.mode === "sponsored";
  // A failure after broadcast still burns the sponsor's SEI. The slot stays spent.
  // Only a refusal before send gives the budget and the rate limit back.
  let sent = false;
  // Durable sponsor budget (audit medium): reserved before any chain
  // call, released only when nothing was sent.
  const clientHash = createHash("sha256").update(who).digest("hex").slice(0, 32);
  const budgetReq = sponsored ? [
    { key: "relay-sei:global", maxCount: cfg.sponsoredPerDay, windowMs: 86_400_000, holdWei: SPONSORED_GAS_HOLD_WEI.toString(), maxWei: cfg.gasBudgetWeiPerDay.toString() },
    { key: `relay-sei:client:${clientHash}`, maxCount: cfg.sponsoredPerClientPerHour, windowMs: 3_600_000 },
  ] : [];
  if (sponsored && !(await reserveDurableBudget(budgetReq))) {
    return fail(429, "DailyBudget", "sponsor budget exhausted for today");
  }
  if (sponsored) {
    if (!limits.budget.reserve(cfg.sponsoredPerDay, cfg.gasBudgetWeiPerDay, SPONSORED_GAS_HOLD_WEI)) {
      await releaseDurableBudget(budgetReq);
      return fail(429, "DailyBudget", "sponsor budget exhausted for today");
    }
    if (!limits.sponsored.take(who)) {
      limits.budget.release(SPONSORED_GAS_HOLD_WEI);
      await releaseDurableBudget(budgetReq);
      return fail(429, "RateLimited", "too many sponsored transfers; try later");
    }
  } else if (!limits.paid.take(who)) return fail(429, "RateLimited", "too many requests; try later");
  if (tx.nullifiers.some((n) => limits.inFlight.has(n))) {
    if (!sent) {
      if (sponsored) {
        limits.budget.release(SPONSORED_GAS_HOLD_WEI);
        await releaseDurableBudget(budgetReq);
      }
      (sponsored ? limits.sponsored : limits.paid).putBack(who);
    }
    return fail(409, "NullifierSpent", "nullifier already in flight");
  }
  tx.nullifiers.forEach((n) => limits.inFlight.add(n));
  try {
    try {
      for (const n of tx.nullifiers) if (await relayChain.isSpent(n)) return fail(409, "NullifierSpent", "nullifier already spent (already claimed?)");
      if (!(await relayChain.isKnownRoot(tx.publicSignals[0]))) return fail(400, "UnknownRoot", "root not known on-chain");
    } catch (e: any) {
      return fail(502, "ChainUnavailable", String(e?.shortMessage ?? e?.message ?? e).slice(0, 200));
    }
    try {
      await relayChain.simulate(tx);
    } catch (e: any) {
      const m = String(e?.shortMessage ?? e?.message ?? e);
      const code = /NullifierSpent/.test(m) ? "NullifierSpent" : "SimulationFailed";
      return fail(code === "NullifierSpent" ? 409 : 400, code, m.slice(0, 300));
    }
    sent = true;
    const { hash, costWei } = await relayChain.send(tx);
    if (sponsored) limits.budget.settle(SPONSORED_GAS_HOLD_WEI, costWei);
    limits.stats.submitted++;
    console.log(`sent ${pol.mode} ${tx.kind} ${hash}`);
    return j(200, { hash, mode: pol.mode });
  } catch (e: any) {
    const m = String(e?.shortMessage ?? e?.message ?? e);
    return fail(/insufficient funds/i.test(m) ? 503 : 500, /insufficient funds/i.test(m) ? "RelayerEmpty" : "Internal", m.slice(0, 300));
  } finally {
    tx.nullifiers.forEach((n) => limits.inFlight.delete(n));
    if (!sent) {
      if (sponsored) {
        limits.budget.release(SPONSORED_GAS_HOLD_WEI);
        await releaseDurableBudget(budgetReq);
      }
      (sponsored ? limits.sponsored : limits.paid).putBack(who);
    }
  }
}
