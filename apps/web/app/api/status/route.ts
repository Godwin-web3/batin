import { NextResponse } from "next/server";
import { limits } from "@/lib/server/limits";
import { readStatus } from "@/lib/server/status";
export const dynamic = "force-dynamic";
export async function GET() {
  const s = await readStatus();
  return NextResponse.json({ network: "sei-atlantic-2", chainId: 1328, testnetOnly: true, block: s.chain.head || null, ...s, instance: { ...limits.stats, sponsoredToday: limits.budget.count } }, { headers: { "cache-control": "no-store" } });
}
