import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  hashSecret, secretMatches, parseCheckoutAmount, parseCheckoutAssetId, pickReceipt,
  webhookSignature, webhookUrlOk, type ShieldReceipt,
} from "./checkout-core.ts";

test("amount parsing is exact, never float-rounded down", () => {
  assert.equal(parseCheckoutAmount("2.5"), 2_500_000n);
  assert.equal(parseCheckoutAmount("0.000001"), 1n);
  assert.equal(parseCheckoutAmount("123456789.123456"), null); // over cap
  assert.equal(parseCheckoutAmount("1.0000001"), null);
  assert.equal(parseCheckoutAmount("0"), null);
  assert.equal(parseCheckoutAmount("-5"), null);
  assert.equal(parseCheckoutAmount("1e3"), null);
  assert.equal(parseCheckoutAmount(5 as never), null);
});

test("one receipt cannot pay for two sessions", () => {
  const r: ShieldReceipt = {
    receiver: "batin1x", chain: "base", amount: "5000000", tx: "0xabc",
    depositId: "1", at: "2026-12-21T10:00:00.000Z",
  };
  const since = "2026-12-21T09:00:00.000Z";
  assert.equal(pickReceipt([r], 5_000_000n, since, new Set())?.tx, "0xabc");
  // Already claimed by another session: refused.
  assert.equal(pickReceipt([r], 5_000_000n, since, new Set(["0xabc"])), null);
  // Before the session existed / under amount: refused.
  assert.equal(pickReceipt([r], 5_000_000n, "2026-12-21T11:00:00.000Z", new Set()), null);
  assert.equal(pickReceipt([r], 5_000_001n, since, new Set()), null);
});

test("webhook signature key is sha256(secret), recomputable by the merchant", () => {
  const secret = "whsec_test";
  const payload = JSON.stringify({ id: "cs_1", status: "paid" });
  const sig = webhookSignature(hashSecret(secret), payload);
  const merchant = createHmac("sha256", hashSecret(secret)).update(payload).digest("hex");
  assert.equal(sig, merchant);
  assert.notEqual(sig, webhookSignature(hashSecret("whsec_other"), payload));
});

test("secret check and webhook URL gate", () => {
  assert.equal(secretMatches("whsec_a", hashSecret("whsec_a")), true);
  assert.equal(secretMatches("whsec_b", hashSecret("whsec_a")), false);
  assert.equal(secretMatches(undefined, hashSecret("whsec_a")), false);
  assert.equal(webhookUrlOk("https://shop.example.com/hook"), true);
  assert.equal(webhookUrlOk("http://shop.example.com/hook"), false);
  assert.equal(webhookUrlOk("https://localhost/hook"), false);
  assert.equal(webhookUrlOk("https://127.0.0.1/hook"), false);
  assert.equal(webhookUrlOk("https://10.0.0.5/hook"), false);
  assert.equal(webhookUrlOk("https://169.254.169.254/latest/meta-data"), false);
  assert.equal(webhookUrlOk("https://user:pass@shop.example.com/hook"), false);
});

test("assetId parsing: absent is USDC, unknown is refused, never coerced", () => {
  assert.equal(parseCheckoutAssetId(undefined), 2);
  assert.equal(parseCheckoutAssetId(null), 2);
  assert.equal(parseCheckoutAssetId(2), 2);
  assert.equal(parseCheckoutAssetId("3"), 3);
  assert.equal(parseCheckoutAssetId(4), 4);
  assert.equal(parseCheckoutAssetId(1), null);
  assert.equal(parseCheckoutAssetId(5), null);
  assert.equal(parseCheckoutAssetId("USDC"), null);
  assert.equal(parseCheckoutAssetId(2.5), null);
});

test("a cNGN sweep cannot satisfy a USDC checkout, and vice versa", () => {
  const since = "2026-12-21T09:00:00.000Z";
  const at = "2026-12-21T10:00:00.000Z";
  // 5,000 cNGN swept: numerically far above a 5 USDC ask, still not payment.
  const cngn: ShieldReceipt = {
    receiver: "batin1x", chain: "sei", assetId: 4, amount: "5000000000",
    tx: "0xcngn", depositId: "2", at,
  };
  assert.equal(pickReceipt([cngn], 5_000_000n, since, new Set(), 2), null);
  assert.equal(pickReceipt([cngn], 5_000_000n, since, new Set()), null); // default USDC
  assert.equal(pickReceipt([cngn], 5_000_000_000n, since, new Set(), 4)?.tx, "0xcngn");
  // And a USDC sweep cannot pay a cNGN session.
  const usdc: ShieldReceipt = { ...cngn, assetId: 2, tx: "0xusdc" };
  assert.equal(pickReceipt([usdc], 5_000_000n, since, new Set(), 4), null);
  assert.equal(pickReceipt([usdc], 5_000_000n, since, new Set(), 2)?.tx, "0xusdc");
  // Legacy receipt (no assetId, recorded when sweeps were USDC-only) still
  // pays a USDC session, and only a USDC session.
  const legacy: ShieldReceipt = {
    receiver: "batin1x", chain: "base", amount: "5000000", tx: "0xlegacy",
    depositId: "1", at,
  };
  assert.equal(pickReceipt([legacy], 5_000_000n, since, new Set(), 2)?.tx, "0xlegacy");
  assert.equal(pickReceipt([legacy], 5_000_000n, since, new Set(), 4), null);
  // Unknown asset on a receipt never matches any session.
  const bogus: ShieldReceipt = { ...cngn, assetId: 9, tx: "0xbogus" };
  assert.equal(pickReceipt([bogus], 1n, since, new Set(), 2), null);
  assert.equal(pickReceipt([bogus], 1n, since, new Set(), 4), null);
  // Mixed list: the matching-asset receipt is the one picked.
  assert.equal(pickReceipt([cngn, usdc], 5_000_000n, since, new Set(), 2)?.tx, "0xusdc");
});
