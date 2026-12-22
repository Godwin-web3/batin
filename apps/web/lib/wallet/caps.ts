// Deposit caps. The pool contract fixed these at deployment (immutable; it has no owner), and it
// refuses any deposit above them with CapExceeded. These copies let the app and the approval
// service say no before anyone pays gas. /status reads the live values from the contract.
//
// Per asset: only assets with a deployed pool and verified caps are listed.
// An asset with no entry here has no client-side cap copy — the contract
// still enforces its own cap, and the UI must not invent a limit number.
// When a redeploy adds USDG/cNGN, add its verified caps here (cNGN in
// naira units, never copied from USDC).
export type CapAsset = 1 | 2 | 3 | 4;
export const DEPOSIT_CAP: Partial<Record<CapAsset, bigint>> = { 1: 100n * 10n ** 18n, 2: 500n * 10n ** 6n };
export const POOL_CAP: Partial<Record<CapAsset, bigint>> = { 1: 10_000n * 10n ** 18n, 2: 25_000n * 10n ** 6n };
export const CAP_TEXT: Partial<Record<CapAsset, { deposit: string; pool: string }>> = {
  1: { deposit: "100 SEI", pool: "10,000 SEI" },
  2: { deposit: "500 USDC", pool: "25,000 USDC" },
};

/** Null when the deposit fits; otherwise a sentence that says why not. `poolHeld` is optional. */
export function capProblem(asset: CapAsset, amount: bigint, poolHeld?: bigint): string | null {
  if (amount <= 0n) return "Enter an amount above zero.";
  const cap = DEPOSIT_CAP[asset];
  const text = CAP_TEXT[asset];
  if (cap !== undefined && amount > cap) return `One deposit can be at most ${text?.deposit ?? "the pool limit"} on testnet.`;
  const poolCap = POOL_CAP[asset];
  if (poolHeld !== undefined && poolCap !== undefined && poolHeld + amount > poolCap) {
    return `The pool is near its ${text?.pool ?? "testnet"} limit. Try a smaller amount.`;
  }
  return null;
}
