// Asset registry for the shared multi-asset pool (docs/multi-asset-pool.md).
// Asset ids are semantic and shared across chains: 1 native (testnet only),
// 2 USDC, 3 USDG, 4 cNGN. The pool contract binds id -> token in its
// constructor allowlist but does not enforce symbol identity, so clients
// must verify assetToken(id) against this pinned registry before labelling
// a balance. A pool that registered a scam token as id 2 must never render
// as USDC.
import { ASSET_CNGN, ASSET_NATIVE, ASSET_USDG, ASSET_USDC } from "./constants.ts";

export interface AssetInfo {
  id: bigint;
  symbol: string;
  name: string;
  decimals: number;
  kind: "native" | "stablecoin";
  issuer?: string;
}

export const ASSETS: ReadonlyMap<bigint, AssetInfo> = new Map([
  [ASSET_NATIVE, { id: ASSET_NATIVE, symbol: "NATIVE", name: "Native gas asset", decimals: 18, kind: "native" }],
  [ASSET_USDC, { id: ASSET_USDC, symbol: "USDC", name: "USD Coin", decimals: 6, kind: "stablecoin", issuer: "Circle" }],
  [ASSET_USDG, { id: ASSET_USDG, symbol: "USDG", name: "Global Dollar", decimals: 6, kind: "stablecoin", issuer: "Paxos" }],
  [ASSET_CNGN, { id: ASSET_CNGN, symbol: "cNGN", name: "cNGN", decimals: 6, kind: "stablecoin", issuer: "WrappedCBDC" }],
]);

/** Registry entry for an asset id, or undefined for unknown ids. Unknown
 *  ids must display as unknown, never folded into a known asset's total:
 *  the scanner buckets any id whose commitment matches. */
export function assetInfo(id: bigint): AssetInfo | undefined {
  return ASSETS.get(id);
}

export function assetSymbol(id: bigint): string {
  return ASSETS.get(id)?.symbol ?? `asset ${id}`;
}

/** True for the 6-decimal stablecoins the pool allowlist accepts. */
export function isStablecoinAsset(id: bigint): boolean {
  return ASSETS.get(id)?.kind === "stablecoin";
}

/** Format raw units with the asset's decimals, trimming trailing zeros.
 *  cNGN amounts are naira, not dollars: callers must keep the symbol. */
export function formatAssetAmount(id: bigint, raw: bigint): string {
  const info = ASSETS.get(id);
  const decimals = info?.decimals ?? 6;
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** Parse a decimal string into raw units for an asset. Rejects more
 *  fractional digits than the asset supports (no silent truncation). */
export function parseAssetAmount(id: bigint, text: string): bigint {
  const info = ASSETS.get(id);
  if (!info) throw new Error(`unknown asset id ${id}`);
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) throw new Error(`bad amount: ${text}`);
  const frac = m[2] ?? "";
  if (frac.length > info.decimals) throw new Error(`too many decimals for ${info.symbol}`);
  return BigInt(m[1]) * 10n ** BigInt(info.decimals) + BigInt(frac.padEnd(info.decimals, "0") || "0");
}

/** Pinned mainnet token addresses per (chainId, assetId). Verify against
 *  issuer docs before adding a chain; impostor tokens exist (notably USDG
 *  lookalikes on Robinhood Chain). Testnet deployments live in chain.ts. */
export const MAINNET_ASSET_TOKENS: ReadonlyMap<string, string> = new Map([
  ["8453:2", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"], // Base Circle USDC
  ["1329:2", "0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392"], // Sei Circle USDC
  ["4663:3", "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168"], // Robinhood Paxos USDG (verify pre-broadcast)
]);

export function mainnetAssetToken(chainId: bigint, assetId: bigint): string | undefined {
  return MAINNET_ASSET_TOKENS.get(`${chainId}:${assetId}`);
}

/** Check a pool's on-chain assetToken(id) against the pinned registry.
 *  Returns true only on an exact (case-insensitive) match; a pool with no
 *  pinned entry for (chain, asset) is unverified, not trusted. */
export function isPinnedAssetToken(chainId: bigint, assetId: bigint, onChainToken: string): boolean {
  const pinned = mainnetAssetToken(chainId, assetId);
  return pinned !== undefined && pinned.toLowerCase() === onChainToken.toLowerCase();
}
