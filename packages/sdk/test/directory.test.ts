import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress } from "../src/keys.ts";
import {
  addressFingerprint, signHandleRecord, verifyHandleRecord,
  signPhoneRecord, verifyPhoneRecord, normalizeHandle,
} from "../src/directory.ts";
import { assertQuoteBinding, type SolverQuote } from "../src/solver.ts";
import { buildTx, planShieldTo } from "../src/tx.ts";
import { parseCheckoutParams } from "../src/checkout.ts";

const alice = deriveKeys(new Uint8Array(32).fill(3));
const mallory = deriveKeys(new Uint8Array(32).fill(4));
const aliceAddr = encodeAddress(alice);
const malloryAddr = encodeAddress(mallory);

test("handle record: only the named address's view key can sign it", () => {
  const sig = signHandleRecord(alice.viewKey, "$Ada", "Ada Lovelace", aliceAddr);
  assert.equal(verifyHandleRecord("ada", "Ada Lovelace", aliceAddr, sig), true);
  // Directory swaps the address: signature no longer verifies.
  assert.equal(verifyHandleRecord("ada", "Ada Lovelace", malloryAddr, sig), false);
  // Directory swaps the display name: also covered.
  assert.equal(verifyHandleRecord("ada", "Mallory", aliceAddr, sig), false);
  // Mallory signing Alice's record does not verify against Alice's address.
  const forged = signHandleRecord(mallory.viewKey, "ada", "Ada Lovelace", aliceAddr);
  assert.equal(verifyHandleRecord("ada", "Ada Lovelace", aliceAddr, forged), false);
  assert.equal(verifyHandleRecord("ada", "Ada Lovelace", aliceAddr, null), false);
  assert.equal(verifyHandleRecord("ada", "Ada Lovelace", aliceAddr, "junk"), false);
});

test("phone record binds lookup id to address", () => {
  const id = "b".repeat(64);
  const sig = signPhoneRecord(alice.viewKey, id, aliceAddr);
  assert.equal(verifyPhoneRecord(id, aliceAddr, sig), true);
  assert.equal(verifyPhoneRecord("c".repeat(64), aliceAddr, sig), false);
  assert.equal(verifyPhoneRecord(id, malloryAddr, sig), false);
});

test("fingerprint is stable, distinct, and rejects garbage", () => {
  assert.match(addressFingerprint(aliceAddr), /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
  assert.equal(addressFingerprint(aliceAddr), addressFingerprint(aliceAddr));
  assert.notEqual(addressFingerprint(aliceAddr), addressFingerprint(malloryAddr));
  assert.throws(() => addressFingerprint("batin1nope"));
  assert.equal(normalizeHandle(" $Ada_1 "), "ada_1");
  assert.throws(() => normalizeHandle("ab"));
});

const quote = (over: Partial<SolverQuote> = {}): SolverQuote => ({
  id: "q1", status: "quoted", assetId: 2n, mode: "public", chainId: 84532,
  destinationAddress: "0x1111111111111111111111111111111111111111",
  destinationBatinAddress: null, cctp: null, stellar: null, elysium: null,
  bnb: null, celo: null, payoutAmount7: null, commitment0: null,
  trustDisclosure: null, amount: 10_000_000n, fee: 100_000n,
  payoutAmount: 9_900_000n, batinAddress: aliceAddr,
  expiresAt: "2026-12-22T18:00:00.000Z", createdAt: "2026-12-22T17:50:00.000Z",
  payoutTxHash: null, explorerUrl: null, raw: {}, ...over,
});

test("quote binding: drift in any term fails closed", () => {
  const accepted = quote();
  assert.doesNotThrow(() => assertQuoteBinding(accepted, quote({ status: "paying" })));
  for (const drift of [
    { id: "q2" }, { chainId: 97 }, { amount: 1n }, { fee: 0n },
    { payoutAmount: 10_000_000n }, { batinAddress: malloryAddr },
    { destinationAddress: "0x2222222222222222222222222222222222222222" },
    { expiresAt: "2027-01-01T00:00:00.000Z" }, { mode: "private-celo" as const },
  ]) {
    assert.throws(() => assertQuoteBinding(accepted, quote(drift)), /does not match/, String(Object.keys(drift)[0]));
  }
});

test("quote binding: bare paid without payout evidence is refused", () => {
  const accepted = quote({ status: "paying" });
  assert.throws(() => assertQuoteBinding(accepted, quote({ status: "paid" })), /paid without payout evidence/);
  assert.doesNotThrow(() => assertQuoteBinding(accepted,
    quote({ status: "paid", payoutTxHash: "0x" + "ab".repeat(32) })));
  assert.throws(() => assertQuoteBinding(quote({ status: "paid", payoutTxHash: "0x" + "ab".repeat(32) }),
    quote({ status: "quoted" })), /status went backwards/);
});

test("local merchant shield: rootOverride builds for the receiver, real inputs refused", () => {
  const ephemeral = deriveKeys(new Uint8Array(32).fill(5));
  const plan = planShieldTo(ephemeral, 2n, 5_000_000n, alice);
  const root = 123456789n;
  const built = buildTx(plan, ephemeral, [], 84532n, "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", 27, root);
  assert.equal(built.root, root);
  assert.equal(built.witness.publicSignals[0], root);
  // Output 0 is Alice's note: commitment matches her ownerPub.
  assert.equal(built.plan.outputs[0].amount, 5_000_000n);
  const realInput = planShieldTo(ephemeral, 2n, 5_000_000n, alice);
  realInput.inputs[0] = { ...realInput.inputs[0], note: { ...realInput.inputs[0].note, amount: 1n } };
  assert.throws(() => buildTx(realInput, ephemeral, [], 84532n, "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", 27, root),
    /rootOverride is only for dummy-input shields/);
});

test("checkout params: invalid amount is refused, not auto-created", () => {
  for (const bad of ["amount=-5", "amount=0", "amount=abc", "amount=1.1234567", "amount=99999999"]) {
    assert.throws(() => parseCheckoutParams(new URLSearchParams(bad)), TypeError, bad);
  }
  assert.equal(parseCheckoutParams(new URLSearchParams("amount=2.5")).amount, "2.5");
});
