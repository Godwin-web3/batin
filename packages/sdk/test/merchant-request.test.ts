import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveKeys, generateSeed, encodeAddress,
  merchantRequestFor, formatMerchantRequest, parseMerchantRequest,
  isMerchantRequest, merchantRequestExpired, parseRequest,
} from "../src/index.ts";

const who = deriveKeys(generateSeed());

test("merchant request v2: round trip amount/purpose/reference/expiry/name", () => {
  const r = merchantRequestFor(who, { amount: 5_000_000n, expiry: 1_800_000_000, name: "Mama Ngozi", purpose: "Rice and stew", reference: "SHOP-42" });
  const url = formatMerchantRequest(r, "https://batin.online");
  assert.ok(url.startsWith("https://batin.online/r#v2."));
  assert.ok(isMerchantRequest(url));
  const back = parseMerchantRequest(url);
  assert.equal(back.amount, 5_000_000n);
  assert.equal(back.expiry, 1_800_000_000);
  assert.equal(back.name, "Mama Ngozi");
  assert.equal(back.purpose, "Rice and stew");
  assert.equal(back.reference, "SHOP-42");
  assert.equal(encodeAddress(back.address), encodeAddress(who));
  assert.equal(merchantRequestExpired(back, 1_800_000_001), true);
  assert.equal(merchantRequestExpired(back, 1_799_999_999), false);
});

test("merchant request v2: open amount, no expiry, tamper rejected, not v1", () => {
  const url = formatMerchantRequest(merchantRequestFor(who));
  const back = parseMerchantRequest(url);
  assert.equal(back.amount, 0n);
  assert.equal(back.expiry, 0);
  assert.throws(() => parseRequest(url));
  const frag = url.split("#")[1];
  const bad = "https://batin.online/r#" + frag.slice(0, -2) + (frag.endsWith("AA") ? "BB" : "AA");
  assert.throws(() => parseMerchantRequest(bad));
  assert.throws(() => merchantRequestFor(who, { purpose: "x".repeat(65) }));
  assert.throws(() => merchantRequestFor(who, { amount: -1n }));
});

test("merchant request v3: deposit addresses round trip, v2 stays private-only", () => {
  const evm = "0xd53802c416195560bdba2b63FfB91F657cDEC6ff";
  const stellar = "GBABNTOGAZLVQ2R4AOVZLPMYW3Q5RHVYRNSEQHDQQIDXCRU674DEQTBH";
  const url = formatMerchantRequest(merchantRequestFor(who, { amount: 1_000_000n, reference: "EXT-1", evmDeposit: evm, stellarDeposit: stellar }), "https://batin.online");
  assert.ok(url.startsWith("https://batin.online/r#v3."));
  assert.ok(isMerchantRequest(url));
  const back = parseMerchantRequest(url);
  assert.equal(back.evmDeposit, evm.toLowerCase());
  assert.equal(back.stellarDeposit, stellar);
  assert.equal(back.amount, 1_000_000n);
  const v2 = parseMerchantRequest(formatMerchantRequest(merchantRequestFor(who)));
  assert.equal(v2.evmDeposit, undefined);
  assert.throws(() => merchantRequestFor(who, { evmDeposit: "0x123" }));
  assert.throws(() => merchantRequestFor(who, { stellarDeposit: "not-a-stellar-address" }));
});

test("merchant request v4: asset field round trips; v2/v3 parse as USDC", () => {
  const evm = "0xd53802c416195560bdba2b63FfB91F657cDEC6ff";
  for (const assetId of [3n, 4n]) {
    const url = formatMerchantRequest(
      merchantRequestFor(who, { assetId, amount: 1_500_000_000n, reference: "NGN-1", evmDeposit: evm }),
      "https://batin.online",
    );
    assert.ok(url.startsWith("https://batin.online/r#v4."), url);
    assert.ok(isMerchantRequest(url));
    const back = parseMerchantRequest(url);
    assert.equal(back.assetId, assetId);
    assert.equal(back.amount, 1_500_000_000n);
    assert.equal(back.evmDeposit, evm.toLowerCase());
    // Re-formatting the parsed request is stable (canonical v4).
    assert.equal(formatMerchantRequest(back, "https://batin.online"), url);
  }
  // Non-USDC without deposit addresses is still v4, never a bare v2 that an
  // old parser would price as USDC.
  const bare = formatMerchantRequest(merchantRequestFor(who, { assetId: 4, amount: 5_000_000n }));
  assert.ok(bare.includes("/r#v4."));
  assert.equal(parseMerchantRequest(bare).assetId, 4n);
  // Legacy formats: no asset field means USDC.
  const v2 = parseMerchantRequest(formatMerchantRequest(merchantRequestFor(who, { amount: 1n })));
  assert.equal(v2.assetId, 2n);
  const v3 = parseMerchantRequest(formatMerchantRequest(merchantRequestFor(who, { amount: 1n, evmDeposit: evm })));
  assert.equal(v3.assetId, 2n);
  // Explicit USDC still mints the legacy versions.
  assert.ok(formatMerchantRequest(merchantRequestFor(who, { assetId: 2n })).includes("/r#v2."));
  assert.ok(formatMerchantRequest(merchantRequestFor(who, { assetId: 2n, evmDeposit: evm })).includes("/r#v3."));
  // Unknown / native assets are refused at mint time.
  assert.throws(() => merchantRequestFor(who, { assetId: 1n }), /assetId/);
  assert.throws(() => merchantRequestFor(who, { assetId: 5n }), /assetId/);
  assert.throws(() => merchantRequestFor(who, { assetId: 0n }), /assetId/);
});
