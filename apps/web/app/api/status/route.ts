import { NextResponse } from "next/server";
import { limits } from "@/lib/server/limits";
import { readStatus } from "@/lib/server/status";
export const dynamic = "force-dynamic";
export async function GET() {
  const s = await readStatus();
  return NextResponse.json({ network: "sei-atlantic-2", chainId: 1328, testnetOnly: true, networks: [{ id: "sei", name: "Sei Atlantic-2", asset: "USDC" }, { id: "base", name: "Base Sepolia", asset: "USDC" }, { id: "stellar", name: "Stellar testnet", asset: "USDC" }, { id: "elysium", name: "Elysium testnet", asset: "MockUSDC" }, { id: "bnb", name: "BNB testnet", asset: "MockUSDC" }, { id: "celo", name: "Celo Sepolia", asset: "USDC" }, { id: "robinhood", name: "Robinhood Chain testnet", chainId: 46630, asset: "MockUSDG", mock: true, pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" }], block: s.chain.head || null, ...s, instance: { ...limits.stats, sponsoredToday: limits.budget.count } }, { headers: { "cache-control": "no-store" } });
}
