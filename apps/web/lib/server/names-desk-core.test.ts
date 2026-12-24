import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyName, nameSkeleton, nextStatus, quoteIdFor, quoteMatchesProof,
  signQuote, verifyQuote, type NameQuote,
} from "./names-desk-core.ts";

test("reserved and lookalike names are blocked", () => {
  assert.equal(classifyName("batin").cls, "reserved");
  assert.equal(classifyName("support").cls, "reserved");
  assert.equal(classifyName("bat1n").cls, "lookalike");
  assert.equal(classifyName("supp0rt").cls, "lookalike");
  assert.equal(classifyName("batinhelp").cls, "lookalike");
  assert.equal(classifyName("0fficial").cls, "lookalike");
  assert.equal(nameSkeleton("rnodern"), nameSkeleton("modern"));
});

test("basic vs premium vs business policy", () => {
  assert.equal(classifyName("godwinxbt").cls, "basic");
  assert.equal(classifyName("ada").cls, "premium");
  assert.equal(classifyName("aaaaaa").cls, "premium");
  assert.equal(classifyName("myshopname", "business").cls, "business");
});

function quote(): NameQuote {
  const base = {
    v: 1 as const, name: "godwinxbt", cls: "basic" as const,
    ownerPub: "1", viewX: "2", viewY: "3", authX: "4", authY: "5",
    registry: "0xb0b9a375564402ee8e231d87c8c5b0ccec65a96e",
    registryChainId: 84532, nonce: "0", priceUsdMicro: 0,
    pricingStatus: "free_beta" as const, payment: null,
    refundAddress: "batin1refund", expiresAt: 2000, issuedAt: 1000,
  };
  return { ...base, quoteId: quoteIdFor(base) };
}

test("signed quote binds owner keys and cannot be redirected", () => {
  const q = quote();
  const sig = signQuote("secret", q);
  assert.equal(verifyQuote("secret", q, sig), true);
  assert.equal(verifyQuote("secret", { ...q, authX: "9" }, sig), false);
  assert.equal(verifyQuote("other", q, sig), false);
  assert.equal(quoteMatchesProof(q, {
    name: "godwinxbt", ownerPub: 1n, viewX: 2n, viewY: 3n, authX: 4n, authY: 5n,
  }), true);
  assert.equal(quoteMatchesProof(q, {
    name: "godwinxbt", ownerPub: 1n, viewX: 2n, viewY: 3n, authX: 9n, authY: 5n,
  }), false);
});

test("paid quote cannot claim before payment; taken after payment refunds", () => {
  assert.equal(nextStatus("quoted", "claim_start", true), "awaiting_payment");
  assert.equal(nextStatus("quoted", "claim_start", false), "claiming");
  assert.equal(nextStatus("payment_seen", "claim_taken", true), "refund_required");
  assert.equal(nextStatus("claiming", "claim_taken", true), "refund_required");
  assert.equal(nextStatus("claiming", "claim_taken", false), "failed");
  assert.equal(nextStatus("refund_required", "refund_ok", true), "refunded");
  assert.equal(nextStatus("claimed", "expire", false), "claimed");
});
