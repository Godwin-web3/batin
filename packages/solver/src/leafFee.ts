// Pool anti-spam leaf fee (BatinPool.leafFeeWei, immutable per pool).
// Charged on every leaf-inserting call: shield (USDC: msg.value == fee;
// native asset 1: msg.value == amount + fee) and transact (msg.value ==
// fee; emergencyExit inserts no leaves and charges nothing). Every solver
// submit site must read it from the pool it is calling — never hardcode 0:
// a pool deployed with leafFeeWei > 0 reverts BadLeafFee on a wrong value.
// Current testnet pools have it 0, so this is a no-op until a fee pool
// deploys. EscrowShield.sweep / ShieldVault.sweep forward the same value.
import { parseAbi, type Hex, type PublicClient } from "viem";

export const LEAF_FEE_ABI = parseAbi(["function leafFeeWei() view returns (uint256)"]);

// Immutable per pool, so cache per (client chain, pool). A failed read is
// evicted so the next caller retries instead of caching an RPC hiccup.
const cache = new Map<string, Promise<bigint>>();

export function readLeafFeeWei(pub: PublicClient, pool: Hex): Promise<bigint> {
  const key = `${pub.chain?.id ?? "?"}:${pool.toLowerCase()}`;
  let p = cache.get(key);
  if (!p) {
    p = (pub.readContract({
      address: pool, abi: LEAF_FEE_ABI, functionName: "leafFeeWei",
    }) as Promise<bigint>).catch((e) => { cache.delete(key); throw e; });
    cache.set(key, p);
  }
  return p;
}

/** msg.value for BatinPool.shield: stablecoins (2 USDC, 3 USDG, 4 cNGN)
 *  pay the leaf fee only (the amount is pulled by transferFrom); native
 *  (asset 1) pays amount + fee. */
export function shieldValue(assetId: bigint, amount: bigint, leafFeeWei: bigint): bigint {
  if (assetId === 2n || assetId === 3n || assetId === 4n) return leafFeeWei;
  if (assetId === 1n) return amount + leafFeeWei;
  throw new Error(`shieldValue: unknown assetId ${assetId}`);
}

/** msg.value for a proved pool call: transact inserts leaves and charges
 *  the leaf fee; emergencyExit inserts none and must send 0. */
export function transactValue(functionName: string, leafFeeWei: bigint): bigint {
  return functionName === "emergencyExit" ? 0n : leafFeeWei;
}
