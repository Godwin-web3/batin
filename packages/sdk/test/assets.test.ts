import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ASSET_CNGN, ASSET_NATIVE, ASSET_NONE, ASSET_USDG, ASSET_USDC,
  assetInfo, assetSymbol, formatAssetAmount, isPinnedAssetToken,
  isStablecoinAsset, mainnetAssetToken, parseAssetAmount,
} from "../src/index.ts";

test("asset ids are the semantic registry", () => {
  assert.equal(ASSET_NONE, 0n);
  assert.equal(ASSET_NATIVE, 1n);
  assert.equal(ASSET_USDC, 2n);
  assert.equal(ASSET_USDG, 3n);
  assert.equal(ASSET_CNGN, 4n);
  assert.equal(assetSymbol(ASSET_USDG), "USDG");
  assert.equal(assetSymbol(ASSET_CNGN), "cNGN");
  assert.equal(assetInfo(99n), undefined);
  assert.equal(assetSymbol(99n), "asset 99"); // unknown stays unknown
  assert.ok(isStablecoinAsset(ASSET_USDC) && isStablecoinAsset(ASSET_USDG) && isStablecoinAsset(ASSET_CNGN));
  assert.ok(!isStablecoinAsset(ASSET_NATIVE) && !isStablecoinAsset(ASSET_NONE) && !isStablecoinAsset(99n));
});

test("amount format/parse per asset decimals", () => {
  assert.equal(formatAssetAmount(ASSET_USDC, 1_500_000n), "1.5");
  assert.equal(formatAssetAmount(ASSET_CNGN, 2_000_000_000_000n), "2000000");
  assert.equal(formatAssetAmount(ASSET_NATIVE, 1_500_000_000_000_000_000n), "1.5");
  assert.equal(parseAssetAmount(ASSET_USDG, "12.34"), 12_340_000n);
  assert.equal(parseAssetAmount(ASSET_CNGN, "500"), 500_000_000n);
  assert.throws(() => parseAssetAmount(ASSET_USDC, "0.0000001"), /decimals/);
  assert.throws(() => parseAssetAmount(99n, "1"), /unknown asset/);
  assert.throws(() => parseAssetAmount(ASSET_USDC, "-1"), /bad amount/);
});

test("pinned mainnet tokens verify pool registry entries", () => {
  assert.equal(mainnetAssetToken(8453n, ASSET_USDC), "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
  assert.equal(mainnetAssetToken(4663n, ASSET_USDG), "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168");
  assert.equal(mainnetAssetToken(4663n, ASSET_USDC), undefined);
  assert.ok(isPinnedAssetToken(8453n, ASSET_USDC, "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"));
  assert.ok(!isPinnedAssetToken(8453n, ASSET_USDC, "0x" + "11".repeat(20)));
  assert.ok(!isPinnedAssetToken(9999n, ASSET_USDC, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"));
});
