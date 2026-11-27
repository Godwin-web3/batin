// Public health of the testnet deployment. Every value is read from Sei or from this server's own
// configuration at request time; nothing is estimated or made up. No user data.
import "server-only";
import { erc20Abi, formatUnits, type Hex } from "viem";
import { BATIN_POOL_ABI } from "@batin/sdk";
import { CONTRACTS } from "@/lib/config";
import { client, relayerAccount, aspAccount, POOL } from "./chain";
import { readMetrics, sponsorState } from "./metrics";

export type Health = "ok" | "low" | "down" | "off";
export interface StatusReport {
  readAt: string;
  version: { app: string; commit: string; builtAt: string };
  chain: { id: number; head: string; headTime: string | null; ok: boolean };
  pool: { address: Hex; leaves: string | null; deposits: string | null; root: string | null; sei: string | null; usdc: string | null };
  caps: { perDepositSei: string; perDepositUsdc: string; totalSei: string; totalUsdc: string; usedSei: number | null; usedUsdc: number | null } | null;
  relayer: { address: Hex | null; balanceSei: string | null; health: Health };
  asp: { address: Hex | null; onChainPoster: Hex | null; matches: boolean; balanceSei: string | null; pending: number | null; health: Health };
}

const sei = (w: bigint) => formatUnits(w, 18);
const usdc = (w: bigint) => formatUnits(w, 6);
const pct = (used: bigint, cap: bigint) => (cap > 0n ? Number((used * 10000n) / cap) / 100 : null);

async function safe<T>(p: Promise<T>): Promise<T | null> { try { return await p; } catch { return null; } }

export async function readStatus(): Promise<StatusReport> {
  const c = client();
  const read = (functionName: string) => safe(c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName } as any) as Promise<any>);
  const r = relayerAccount(), a = aspAccount();
  const [head, leaves, deposits, root, capSei, capUsdc, totSei, totUsdc, poster, poolSei, poolUsdc, relBal, aspBal, metrics] = await Promise.all([
    safe(c.getBlock()), read("nextIndex"), read("nextDepositId"), read("currentRoot"),
    read("maxDepositSei"), read("maxDepositUsdc"), read("poolCapSei"), read("poolCapUsdc"), read("aspPoster"),
    safe(c.getBalance({ address: POOL })),
    safe(c.readContract({ address: CONTRACTS.usdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [POOL] })),
    r ? safe(c.getBalance({ address: r.address })) : Promise.resolve(null),
    a ? safe(c.getBalance({ address: a.address })) : Promise.resolve(null),
    safe(readMetrics()),
  ]);
  const relHealth: Health = !r ? "off" : relBal === null ? "down" : sponsorState(relBal) === "ok" ? "ok" : sponsorState(relBal) === "low" ? "low" : "down";
  const matches = !!a && !!poster && String(poster).toLowerCase() === a.address.toLowerCase();
  const aspHealth: Health = !a ? "off" : !matches ? "down" : aspBal === null ? "down" : aspBal < 50_000_000_000_000_000n ? "low" : "ok";
  return {
    readAt: new Date().toISOString(),
    version: { app: process.env.BATIN_APP_VERSION ?? "unknown", commit: process.env.BATIN_COMMIT ?? "unknown", builtAt: process.env.BATIN_BUILT_AT ?? "unknown" },
    chain: { id: 1328, head: head ? head.number.toString() : "", headTime: head ? new Date(Number(head.timestamp) * 1000).toISOString() : null, ok: !!head },
    pool: {
      address: POOL, leaves: leaves?.toString() ?? null, deposits: deposits?.toString() ?? null,
      root: root !== null ? "0x" + BigInt(root).toString(16).padStart(64, "0") : null,
      sei: poolSei !== null ? sei(poolSei) : null, usdc: poolUsdc !== null ? usdc(poolUsdc as bigint) : null,
    },
    caps: capSei !== null && capUsdc !== null && totSei !== null && totUsdc !== null ? {
      perDepositSei: sei(capSei), perDepositUsdc: usdc(capUsdc), totalSei: sei(totSei), totalUsdc: usdc(totUsdc),
      usedSei: poolSei !== null ? pct(poolSei, totSei) : null, usedUsdc: poolUsdc !== null ? pct(poolUsdc as bigint, totUsdc) : null,
    } : null,
    relayer: { address: r?.address ?? null, balanceSei: relBal !== null ? sei(relBal) : null, health: relHealth },
    asp: { address: a?.address ?? null, onChainPoster: (poster as Hex) ?? null, matches, balanceSei: aspBal !== null ? sei(aspBal) : null, pending: metrics?.pending ?? null, health: aspHealth },
  };
}
