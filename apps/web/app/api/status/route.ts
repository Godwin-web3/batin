import { NextResponse } from "next/server";
import { client, relayerAccount, aspAccount, POOL } from "@/lib/server/chain";
import { limits } from "@/lib/server/limits";
import { BATIN_POOL_ABI } from "@batin/sdk";
export const dynamic = "force-dynamic";
export async function GET() {
  const c = client();
  const [block, nextIndex, nextDepositId] = await Promise.all([
    c.getBlockNumber(),
    c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "nextIndex" }),
    c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "nextDepositId" }),
  ]).catch(() => [null, null, null] as any);
  const r = relayerAccount(), a = aspAccount();
  return NextResponse.json({
    network: "sei-atlantic-2", chainId: 1328, testnetOnly: true, block: block?.toString() ?? null,
    pool: { address: POOL, leaves: nextIndex?.toString() ?? null, deposits: nextDepositId?.toString() ?? null },
    relayer: r ? r.address : null, aspPoster: a ? a.address : null,
    instance: { ...limits.stats, sponsoredToday: limits.budget.count },
  }, { headers: { "cache-control": "no-store" } });
}
