// Unnoticeable-gas policy (pure, shared by solver + web).
//
// The model: a private send or claim is free for the receiver — fee 0,
// exact amount lands, no gas needed, Batin sponsors the first claim in
// the beta. Gas only becomes visible at cash-out: a withdrawal pays a
// quoted network fee in the shielded stablecoin itself. Exact-amount is
// the default (recipient receives exactly the amount, fee taken on top
// from the private balance); the deducted option (fee out of the amount)
// stays for cash-outs where the balance only just covers the amount.
//
// The quoted fee per asset doubles as the sponsor's cap: a sponsored
// unshield may carry a fee up to the quote for its asset, never above,
// so a proof can never quietly take more than the quoted network fee.
// Asset ids: 2 USDC, 3 USDG, 4 cNGN (all 6 decimals). SEI (1) is gas
// only and never unshields through the sponsored EVM relay.

/** Quoted withdrawal network fee per stablecoin asset, in base units.
 *  Also the maximum fee a sponsored unshield may carry for that asset. */
export const UNSHIELD_NETWORK_FEE: Readonly<Record<number, bigint>> = {
  2: 50_000n, // 0.05 USDC
  3: 50_000n, // 0.05 USDG
  4: 75_000_000n, // 75 cNGN (naira, not dollars)
};

/** Quoted fee / sponsor cap for an asset, or null if it never unshields. */
export function unshieldFeeCap(assetId: bigint | number): bigint | null {
  return UNSHIELD_NETWORK_FEE[Number(assetId)] ?? null;
}

export interface SponsoredFeeProblem { code: string; message: string }

/**
 * Pure fee gate for a sponsored proved tx. Returns null when the fee
 * fits the model, else the problem to reject with:
 *  - extAmount == 0 (private send / claim-link / claim): fee must be 0.
 *  - extAmount < 0 (unshield): fee may be 0..cap for the public asset.
 *  - extAmount > 0 (shield): not judged here; shields are never
 *    sponsored and the caller rejects them before this gate.
 */
export function sponsoredFeeProblem(
  extAmount: bigint, publicAssetId: bigint, fee: bigint,
): SponsoredFeeProblem | null {
  if (fee < 0n) return { code: "FEE_NEGATIVE", message: "Fee cannot be negative." };
  if (extAmount === 0n) {
    return fee === 0n ? null : {
      code: "FEE_NOT_ZERO",
      message: "Private sends and claims are free for the receiver and must carry fee 0.",
    };
  }
  if (extAmount < 0n) {
    const cap = unshieldFeeCap(publicAssetId);
    if (cap === null) return { code: "NOT_STABLECOIN", message: "Only stablecoin withdrawals are sponsored." };
    return fee <= cap ? null : {
      code: "FEE_TOO_HIGH",
      message: `Withdrawal network fee is above the quoted fee for this asset (max ${cap} base units).`,
    };
  }
  return null;
}

/** Receiver-facing copy, one wording everywhere it appears. */
export const RECEIVER_FREE_COPY =
  "They receive exactly this amount. Claiming is free for them — no gas needed. Batin sponsors their first claim in the beta.";
export const CLAIM_FREE_COPY =
  "You receive exactly this amount. Claiming is free — no gas needed. Batin sponsors your first claim in the beta.";
