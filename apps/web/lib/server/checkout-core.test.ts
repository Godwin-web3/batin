import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  hashSecret, secretMatches, parseCheckoutAmount, pickReceipt,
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
