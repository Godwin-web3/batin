// Testnet gas sponsor for the funding account. A deposit must be sent by the depositor (the contract
// records msg.sender as the only address that can refund it), so the relayer can't send it for you.
// What it can do: when testnet USDC arrives at a funding account that has no SEI for gas, send that
// account just enough SEI for one USDC approval and one deposit. SEI deposits pay their own gas.
import { NextResponse } from "next/server";
import { createWalletClient, http, parseAbi, isAddress, getAddress, type Hex } from "viem";
import { ATLANTIC_2 } from "@batin/sdk";
import { client, relayerAccount } from "@/lib/server/chain";
import { limits, clientKey } from "@/lib/server/limits";
import { RateLimiter } from "../../../../../../../packages/relayer/src/policy.ts";
import { CONTRACTS, NETWORK } from "@/lib/config";
import { readLeafFeeWei } from "@/lib/wallet/leaf-fee";
import { reserveDurableBudget, releaseDurableBudget } from "@/lib/server/durable-budget";
import { createHash } from "node:crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const j = (status: number, body: any) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);

const DEPOSIT_GAS = 900_000n;            // USDC approve ~107k + shield ~728k, measured on Atlantic-2
const MIN_USDC = 500_000n;               // 0.5 USDC: below this, the sponsor won't pay to move it
const RESERVE = 25n * 10n ** 16n;        // keep 0.25 SEI in the relayer for gasless claims and withdrawals
const g = globalThis as any;
const s = (g.__batinSponsor ??= {
  perAddress: new RateLimiter(1, 24 * 3_600_000),
  perClient: new RateLimiter(20, 24 * 3_600_000),
  daily: { day: "", count: 0 },
});
const DAILY_MAX = 200;

export async function POST(req: Request) {
  const acct = relayerAccount();
  if (!acct) return j(503, { code: "NotConfigured", error: "The gas sponsor isn't set up." });
  let body: any;
  try { body = await req.json(); } catch { return j(400, { code: "BadRequest", error: "invalid JSON" }); }
  const a = String(body?.address ?? "");
  if (!isAddress(a)) return j(400, { code: "BadRequest", error: "need an address" });
  const to = getAddress(a) as Hex;
  try {
    if ((await client().getChainId()) !== NETWORK.chainId) return j(503, { code: "WrongChain", error: "not on testnet" });
    const c = client();
    const [gasPrice, sei, usdc, mine, leafFeeWei] = await Promise.all([
      c.getGasPrice(),
      c.getBalance({ address: to }),
      c.readContract({ address: CONTRACTS.usdc as Hex, abi: ERC20, functionName: "balanceOf", args: [to] }) as Promise<bigint>,
      c.getBalance({ address: acct.address }),
      // The shield must also carry the pool leaf fee as msg.value.
      readLeafFeeWei(c, CONTRACTS.pool as Hex),
    ]);
    const need = (DEPOSIT_GAS * gasPrice * 13n) / 10n + leafFeeWei;
    if (usdc < MIN_USDC) return j(409, { code: "NothingToMove", error: "Sponsored gas is for moving at least 0.5 USDC." });
    if (sei >= need) return j(200, { code: "HasGas", needWei: need.toString() });
    const drip = need - sei;
    if (mine < drip + RESERVE) return j(503, { code: "SponsorEmpty", error: "The testnet gas sponsor is out of SEI right now." });
    const day = new Date().toISOString().slice(0, 10);
    if (s.daily.day !== day) s.daily = { day, count: 0 };
    if (s.daily.count >= DAILY_MAX) return j(429, { code: "DailyLimit", error: "Today's sponsored gas is used up." });
    if (!s.perAddress.take(to.toLowerCase()) || !s.perClient.take(clientKey(req))) return j(429, { code: "RateLimited", error: "This account already had sponsored gas today." });
    // Durable budget (audit medium): cold starts must not reset caps.
    // Per-address 1/day also stops drip cycling with the same 0.5 USDC.
    const clientHash = createHash("sha256").update(clientKey(req)).digest("hex").slice(0, 32);
    const budgetReq = [
      { key: "sponsor-sei:global", maxCount: DAILY_MAX, windowMs: 86_400_000, holdWei: drip.toString(), maxWei: (2n * 10n ** 18n).toString() },
      { key: `sponsor-sei:addr:${to.toLowerCase()}`, maxCount: 1, windowMs: 86_400_000 },
      { key: `sponsor-sei:client:${clientHash}`, maxCount: 20, windowMs: 86_400_000 },
    ];
    if (!(await reserveDurableBudget(budgetReq))) {
      return j(429, { code: "DailyLimit", error: "Today's sponsored gas is used up." });
    }
    s.daily.count++;
    const w = createWalletClient({ account: acct, chain: ATLANTIC_2, transport: http(NETWORK.rpc) });
    let hash: Hex;
    try {
      hash = await w.sendTransaction({ to, value: drip, chain: ATLANTIC_2 });
    } catch (e) {
      await releaseDurableBudget(budgetReq);
      throw e;
    }
    const rc = await c.waitForTransactionReceipt({ hash, timeout: 45_000 });
    if (rc.status !== "success") return j(502, { code: "SendFailed", error: "The gas transfer failed on-chain.", hash });
    limits.stats.submitted++;
    return j(200, { code: "Sent", hash, wei: drip.toString() });
  } catch (e: any) {
    return j(502, { code: "SponsorFailed", error: String(e?.shortMessage ?? e?.message ?? e).slice(0, 300) });
  }
}
