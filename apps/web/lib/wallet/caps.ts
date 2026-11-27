// Deposit caps. The pool contract fixed these at deployment (immutable; it has no owner), and it
// refuses any deposit above them with CapExceeded. These copies let the app and the approval
// service say no before anyone pays gas. /status reads the live values from the contract.
export type CapAsset = 1 | 2;
export const DEPOSIT_CAP: Record<CapAsset, bigint> = { 1: 100n * 10n ** 18n, 2: 500n * 10n ** 6n };
export const POOL_CAP: Record<CapAsset, bigint> = { 1: 10_000n * 10n ** 18n, 2: 25_000n * 10n ** 6n };
export const CAP_TEXT: Record<CapAsset, { deposit: string; pool: string }> = {
  1: { deposit: "100 SEI", pool: "10,000 SEI" },
  2: { deposit: "500 USDC", pool: "25,000 USDC" },
};

/** Null when the deposit fits; otherwise a sentence that says why not. `poolHeld` is optional. */
export function capProblem(asset: CapAsset, amount: bigint, poolHeld?: bigint): string | null {
  if (amount <= 0n) return "Enter an amount above zero.";
  if (amount > DEPOSIT_CAP[asset]) return `One deposit can be at most ${CAP_TEXT[asset].deposit} on testnet.`;
  if (poolHeld !== undefined && poolHeld + amount > POOL_CAP[asset]) return `The pool is near its ${CAP_TEXT[asset].pool} testnet limit. Try a smaller amount.`;
  return null;
}
