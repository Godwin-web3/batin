import { NextResponse } from "next/server";
import { relayerAccount, client } from "@/lib/server/chain";
import { DEFAULT_LIMITS } from "../../../../../../../packages/relayer/src/policy.ts";
import { CONTRACTS, NETWORK, ASSETS } from "@/lib/config";

export const dynamic = "force-dynamic";
export async function GET() {
  const acct = relayerAccount();
  if (!acct) return NextResponse.json({ code: "NotConfigured", error: "relayer key not configured" }, { status: 503 });
  let balanceWei: string | undefined;
  try { balanceWei = (await client().getBalance({ address: acct.address })).toString(); } catch {}
  return NextResponse.json({
    relayer: acct.address, chainId: String(NETWORK.chainId), pool: CONTRACTS.pool,
    minUnshieldFee: { "1": ASSETS[1].minUnshieldFee.toString(), "2": ASSETS[2].minUnshieldFee.toString(), "3": ASSETS[3].minUnshieldFee.toString(), "4": ASSETS[4].minUnshieldFee.toString() },
    limits: { sponsoredPerClientPerHour: DEFAULT_LIMITS.sponsoredPerClientPerHour, paidPerClientPerHour: DEFAULT_LIMITS.paidPerClientPerHour, sponsoredPerDay: DEFAULT_LIMITS.sponsoredPerDay, perInstance: true },
    balanceWei, testnetOnly: true,
  }, { headers: { "cache-control": "no-store" } });
}
