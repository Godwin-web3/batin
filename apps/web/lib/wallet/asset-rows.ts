// Pure per-asset balance rules for Home and the unified total. No imports,
// so tests can load it. The registry itself lives in lib/config
// (CHAIN_ASSETS); screens pass registry facts in here.
//
// The money rules (docs/multi-asset-pool.md):
// - The unified total is dollars only. cNGN (asset 4, naira), MockUSDC
//   (test money), native gas assets (1) and unknown ids NEVER count, even
//   if a registry entry wrongly flags them.
// - A balance in an asset the registry doesn't list for that chain is
//   still shown as its own row. Money must never become invisible just
//   because this build doesn't know the asset yet.

export interface UsdPart {
  asset: number;
  /** Registry flag: dollar stablecoin with real value. */
  usdTotal?: boolean;
  mock?: boolean;
  /** Raw units (6dp for dollar stablecoins); null = not synced yet. */
  amount: bigint | null;
  /** Sync failed for this chain: total settles without it (partial), never hangs. */
  failed?: boolean;
}

/** Sum the dollar total. `known` is false while any counted part is still
 *  unsynced, so the UI never shows a partial sum as the total. */
export function sumUsdTotal(parts: readonly UsdPart[]): { total: bigint; known: boolean; partial: boolean } {
  let total = 0n;
  let known = true;
  let partial = false;
  for (const p of parts) {
    if (!p.usdTotal || p.mock || p.asset === 4 || p.asset === 1) continue;
    if (p.amount === null) {
      if (p.failed) partial = true; else known = false;
      continue;
    }
    total += p.amount;
  }
  return { total, known, partial };
}

export interface ExtraBalance { asset: number; amount: bigint }

/** Nonzero balances whose asset id is not in the chain's registry list,
 *  sorted by asset id. Includes known-but-unlisted assets (e.g. cNGN
 *  notes before the registry entry lands) and fully unknown ids. */
export function extraBalances(
  balances: Record<string, bigint> | undefined,
  listedAssets: readonly number[],
): ExtraBalance[] {
  if (!balances) return [];
  const listed = new Set(listedAssets);
  return Object.entries(balances)
    .map(([k, amount]) => ({ asset: Number(k), amount }))
    .filter((b) => Number.isInteger(b.asset) && b.asset > 1 && b.amount > 0n && !listed.has(b.asset)) // asset 1 = native gas (SEI/ETH), never a user-facing asset row
    .sort((a, b) => a.asset - b.asset);
}

/** Display symbol for an asset id with no chain registry entry. Known ids
 *  keep their symbol; unknown ids display as unknown, never as USDC. */
export function unlistedSymbol(asset: number): string {
  return asset === 1 ? "native" : asset === 2 ? "USDC" : asset === 3 ? "USDG" : asset === 4 ? "cNGN" : `asset ${asset}`;
}

/** Why an unlisted balance is not in the dollar total, in plain words. */
export function unlistedNote(asset: number): string {
  if (asset === 4) return "Naira balance · not in your dollar total";
  if (asset === 1) return "Native balance · not in your dollar total";
  if (asset === 2 || asset === 3) return "Not in this build's registry for this chain · not in your total";
  return "Unknown asset · shown so it isn't hidden · not in your total";
}
