// Testnet ASP poster (Spec 7.2). The client names a pending deposit and re-supplies its two commitments;
// the server checks the on-chain record (pending, hash matches) and approves it. On testnet every
// pending deposit is approved; the contract re-checks everything, so a bad request only wastes a call.
import { NextResponse } from "next/server";
import type { Hex } from "viem";
import { approveDeposits, readDeposit, commitmentsHash, aspAccount } from "@/lib/server/chain";
import { limits, clientKey } from "@/lib/server/limits";
import { DEPOSIT_CAP } from "@/lib/wallet/caps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const j = (status: number, body: any) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const B32 = /^0x[0-9a-fA-F]{64}$/;
const g = globalThis as any;
const recent: Map<string, Promise<Hex>> = (g.__batinAspRecent ??= new Map());

export async function POST(req: Request) {
  if (!aspAccount()) return j(503, { code: "NotConfigured", error: "approval service not configured" });
  let body: any;
  try { body = await req.json(); } catch { return j(400, { code: "BadRequest", error: "invalid JSON" }); }
  const ids = String(body?.id ?? "");
  const cs: string[] = Array.isArray(body?.commitments) ? body.commitments : [];
  if (!/^\d{1,12}$/.test(ids) || cs.length !== 2 || !cs.every((c) => B32.test(c))) return j(400, { code: "BadRequest", error: "need id and two bytes32 commitments" });
  if (!limits.asp.take(clientKey(req))) return j(429, { code: "RateLimited", error: "too many approval requests; try later" });
  const id = BigInt(ids);
  try {
    const d = await readDeposit(id);
    if (d.state === 2) return j(200, { code: "NotPending", state: "approved" });
    if (d.state !== 1) return j(409, { code: "NotPending", error: d.state === 3 ? "deposit was refunded" : "no such deposit" });
    // Defence in depth: the pool already refuses deposits over its cap, so this should never fire.
    // Fail closed on an asset with no verified cap copy (not in the Sei registry yet).
    const cap = DEPOSIT_CAP[d.assetId as 1 | 2 | 3 | 4];
    if (cap === undefined) return j(409, { code: "UnknownAsset", error: "deposit names an asset this pool does not hold" });
    if (d.amount > cap) return j(409, { code: "OverCap", error: "deposit is above the per-deposit cap" });
    if (commitmentsHash(cs[0] as Hex, cs[1] as Hex).toLowerCase() !== d.commitmentsHash.toLowerCase()) return j(400, { code: "CommitmentsMismatch", error: "commitments do not match the deposit" });
    let p = recent.get(ids);
    if (!p) {
      p = approveDeposits([{ id, c0: cs[0] as Hex, c1: cs[1] as Hex }]);
      recent.set(ids, p);
      // Cache successes briefly (double-tap), never failures: a cached
      // rejection replayed the same error for 60s after the cause was fixed.
      p.then(() => setTimeout(() => recent.delete(ids), 60_000),
             () => recent.delete(ids)).catch(() => {});
    }
    const hash = await p;
    limits.stats.approved++;
    return j(200, { hash, state: "approved" });
  } catch (e: any) {
    const m = String(e?.shortMessage ?? e?.message ?? e);
    const reason = e?.cause?.data?.errorName ?? e?.data?.errorName ?? "";
    if (/NotPending/.test(m) || reason === "NotPending") return j(200, { code: "NotPending", state: "approved-or-refunded" });
    if (reason === "NotAspPoster") return j(502, { code: "AspKeyMismatch", error: "The approval service key does not match the pool's ASP poster. This is a Batin deployment problem, not your deposit." });
    if (/insufficient funds|exceeds the balance/i.test(m)) return j(502, { code: "AspOutOfGas", error: "The approval service is out of testnet SEI for gas. Your deposit is safe and pending; Batin tops it up automatically, try again in a minute." });
    return j(502, { code: "ApproveFailed", error: (reason ? `${reason}: ` : "") + m.slice(0, 300) });
  }
}
