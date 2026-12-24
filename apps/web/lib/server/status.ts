// Public health of the testnet deployment. Every value is read from Sei or from this server's own
// configuration at request time; nothing is estimated or made up. No user data.
//
// Per-asset reads are driven by the Sei registry (CHAIN_ASSETS): held,
// backing, caps and the pool's registered token for each asset. On the
// multi-asset pool generation these come from assetConfig/backingTotal/
// assetToken; on today's legacy pool those calls fail and the legacy
// SEI/USDC getters are the fallback. A value that can't be read is null,
// never estimated. tokenMatchesRegistry is the scam-token guard: the
// pool's assetToken(id) must equal the registry's pinned token before
// anyone labels the balance with that symbol.
import "server-only";
import { erc20Abi, formatUnits, parseAbi, type Hex } from "viem";
import { BATIN_POOL_ABI } from "@batin/sdk";
import { ASSETS, CONTRACTS, NAMES_REGISTRY, chainAssets } from "@/lib/config";
import { client, relayerAccount, aspAccount, webKeySeparation, POOL } from "./chain";
import { readMetrics, sponsorState } from "./metrics";

export type Health = "ok" | "low" | "down" | "off";
export interface AssetStatus {
  asset: number;
  symbol: string;
  /** Registry-pinned token; null for native. */
  token: string | null;
  /** Pool's on-chain assetToken(id); null when unreadable (legacy pool). */
  poolToken: string | null;
  /** True/false when poolToken was read; null when it couldn't be. */
  tokenMatchesRegistry: boolean | null;
  /** Raw token/native balance held by the pool, formatted. */
  held: string | null;
  /** Internal backing accounting (multi-asset pools), formatted. */
  backing: string | null;
  perDepositCap: string | null;
  poolCap: string | null;
  minDeposit: string | null;
  usedPct: number | null;
}
export interface StatusReport {
  readAt: string;
  version: { app: string; commit: string; builtAt: string };
  chain: { id: number; head: string; headTime: string | null; ok: boolean };
  pool: { address: Hex; leaves: string | null; deposits: string | null; root: string | null; sei: string | null; usdc: string | null; assets: AssetStatus[] };
  caps: { perDepositSei: string; perDepositUsdc: string; totalSei: string; totalUsdc: string; usedSei: number | null; usedUsdc: number | null } | null;
  relayer: { address: Hex | null; balanceSei: string | null; health: Health };
  asp: { address: Hex | null; onChainPoster: Hex | null; matches: boolean; balanceSei: string | null; pending: number | null; health: Health };
  keySeparation: ReturnType<typeof webKeySeparation>;
  names: { registry: string; chainId: number; canonical: string; firstBasicNameFree: boolean };
}

const sei = (w: bigint) => formatUnits(w, 18);
const usdc = (w: bigint) => formatUnits(w, 6);
const pct = (used: bigint, cap: bigint) => (cap > 0n ? Number((used * 10000n) / cap) / 100 : null);

/** Multi-asset pool views (generation 3). Absent on legacy pools: reads fail to null. */
const V3_ABI = parseAbi([
  "function assetToken(uint256) view returns (address)",
  "function backingTotal(uint256) view returns (uint256)",
  "function assetConfig(uint256) view returns ((uint256 assetId, address token, uint256 maxDeposit, uint256 poolCap, uint256 minDeposit))",
]);

async function safe<T>(p: Promise<T>): Promise<T | null> { try { return await p; } catch { return null; } }

export async function readStatus(): Promise<StatusReport> {
  const c = client();
  const read = (functionName: string) => safe(c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName } as any) as Promise<any>);
  const r = relayerAccount(), a = aspAccount();
  const registry = chainAssets("sei");
  const assetReads = Promise.all(registry.map(async (entry) => {
    const decimals = entry.decimals ?? ASSETS[entry.asset].decimals;
    const fmt = (v: bigint | null) => (v === null ? null : formatUnits(v, decimals));
    const [held, backing, poolToken, cfg] = await Promise.all([
      entry.token
        ? safe(c.readContract({ address: entry.token as Hex, abi: erc20Abi, functionName: "balanceOf", args: [POOL] }) as Promise<bigint>)
        : safe(c.getBalance({ address: POOL })),
      safe(c.readContract({ address: POOL, abi: V3_ABI, functionName: "backingTotal", args: [BigInt(entry.asset)] }) as Promise<bigint>),
      entry.token
        ? safe(c.readContract({ address: POOL, abi: V3_ABI, functionName: "assetToken", args: [BigInt(entry.asset)] }) as Promise<Hex>)
        : Promise.resolve(null),
      safe(c.readContract({ address: POOL, abi: V3_ABI, functionName: "assetConfig", args: [BigInt(entry.asset)] }) as Promise<any>),
    ]);
    const cfgObj = cfg ? (Array.isArray(cfg)
      ? { token: cfg[1], maxDeposit: cfg[2], poolCap: cfg[3], minDeposit: cfg[4] }
      : cfg) : null;
    return { entry, held, backing, poolToken, cfg: cfgObj, fmt };
  }));
  const [head, leaves, deposits, root, capSei, capUsdc, totSei, totUsdc, poster, poolSei, poolUsdc, relBal, aspBal, metrics, perAsset] = await Promise.all([
    safe(c.getBlock()), read("nextIndex"), read("nextDepositId"), read("currentRoot"),
    read("maxDepositSei"), read("maxDepositUsdc"), read("poolCapSei"), read("poolCapUsdc"), read("aspPoster"),
    safe(c.getBalance({ address: POOL })),
    safe(c.readContract({ address: CONTRACTS.usdc as Hex, abi: erc20Abi, functionName: "balanceOf", args: [POOL] })),
    r ? safe(c.getBalance({ address: r.address })) : Promise.resolve(null),
    a ? safe(c.getBalance({ address: a.address })) : Promise.resolve(null),
    safe(readMetrics()),
    assetReads,
  ]);
  const legacyCap: Record<number, { per: bigint | null; total: bigint | null }> = {
    1: { per: capSei, total: totSei },
    2: { per: capUsdc, total: totUsdc },
  };
  const assets: AssetStatus[] = perAsset.map(({ entry, held, backing, poolToken, cfg, fmt }) => {
    const per = cfg ? BigInt(cfg.maxDeposit) : legacyCap[entry.asset]?.per ?? null;
    const total = cfg ? BigInt(cfg.poolCap) : legacyCap[entry.asset]?.total ?? null;
    const used = backing ?? held;
    return {
      asset: entry.asset,
      symbol: entry.symbol,
      token: entry.token,
      poolToken: poolToken ?? null,
      tokenMatchesRegistry: poolToken && entry.token
        ? poolToken.toLowerCase() === entry.token.toLowerCase()
        : null,
      held: fmt(held),
      backing: fmt(backing),
      perDepositCap: fmt(per),
      poolCap: fmt(total),
      minDeposit: cfg ? fmt(BigInt(cfg.minDeposit)) : null,
      usedPct: used !== null && total !== null ? pct(used, total) : null,
    };
  });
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
      assets,
    },
    caps: capSei !== null && capUsdc !== null && totSei !== null && totUsdc !== null ? {
      perDepositSei: sei(capSei), perDepositUsdc: usdc(capUsdc), totalSei: sei(totSei), totalUsdc: usdc(totUsdc),
      usedSei: poolSei !== null ? pct(poolSei, totSei) : null, usedUsdc: poolUsdc !== null ? pct(poolUsdc as bigint, totUsdc) : null,
    } : null,
    relayer: { address: r?.address ?? null, balanceSei: relBal !== null ? sei(relBal) : null, health: relHealth },
    asp: { address: a?.address ?? null, onChainPoster: (poster as Hex) ?? null, matches, balanceSei: aspBal !== null ? sei(aspBal) : null, pending: metrics?.pending ?? null, health: aspHealth },
    keySeparation: webKeySeparation(),
    names: { registry: NAMES_REGISTRY.address, chainId: NAMES_REGISTRY.chainId, canonical: "base", firstBasicNameFree: true },
  };
}
