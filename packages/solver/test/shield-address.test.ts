// Rotating shield address slots: expire/auto-expire/limits, seeded registry
// (no network — fresh/rotate derivation hits factory RPCs and is proven live).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ShieldAddresses, parseEscrowRegistry, DEFAULT_ESCROW_REGISTRY } from "../src/shieldAddress.ts";
import { deriveKeys, encodeAddress } from "../../sdk/src/keys.ts";
import { signShieldAuth } from "../../sdk/src/auth.ts";

const keys = deriveKeys(new Uint8Array(32).fill(7));
const receiver = encodeAddress(keys);
const auth = (action: string, slotId = "") => signShieldAuth(keys.viewKey, receiver, action, slotId);
function seeded(slots: unknown[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-shield-test-"));
  const file = path.join(dir, "shield-addresses.json");
  fs.writeFileSync(file, JSON.stringify([{ receiver, escrowSlot: 0, nextEscrowSlot: 1, vaults: { sei: "0x1111111111111111111111111111111111111111" }, slots }]));
  return new ShieldAddresses({
    file, evmPrivateKey: ("0x" + "11".repeat(32)) as never,
    seed: new Uint8Array(32).fill(3), prover: { prove: async () => { throw new Error("unused"); } } as never,
    groth16: {} as never, stellarAsp: null, approve: async () => {},
  });
}
const slot = (id: string, expiresAt: string | null) => ({
  id, label: id, mode: "fresh", createdAt: new Date().toISOString(),
  expiresAt, status: "active", vaults: { sei: "0x2222222222222222222222222222222222222222" },
});

test("standing returns slots; expire marks expired but keeps the slot (forwarding)", async () => {
  const s = seeded([slot("a1", null)]);
  const r: any = await s.register({ receiver, action: "expire", slotId: "a1", auth: auth("expire", "a1") });
  assert.equal(r.slots[0].status, "expired");
  assert.equal(r.slots[0].shieldAddresses.sei, "0x2222222222222222222222222222222222222222");
  assert.equal(r.shieldAddresses.sei, "0x1111111111111111111111111111111111111111");
  // Fixed per-asset escrows register under chain:assetId keys, distinct
  // per asset (a wrong-token send to an escrow is not rescuable).
  assert.match(r.shieldAddresses["base:2"], /^0x[0-9a-fA-F]{40}$/);
  assert.match(r.shieldAddresses["base:3"], /^0x[0-9a-fA-F]{40}$/);
  // Robinhood MockUSDG escrow registers under robinhood:3 (generic watcher).
  assert.match(r.shieldAddresses["robinhood:3"], /^0x[0-9a-fA-F]{40}$/);
  assert.notEqual(r.shieldAddresses["robinhood:3"].toLowerCase(), r.shieldAddresses["base:3"].toLowerCase());
  assert.notEqual(r.shieldAddresses["base:2"].toLowerCase(), r.shieldAddresses["base:3"].toLowerCase());
});

test("escrow registry: default Base factories, env override merges per chain", () => {
  assert.equal(DEFAULT_ESCROW_REGISTRY.base.assets["2"].factory, "0xe631891AFb78EB35d3a3261c07D944B69aA5CBa5");
  assert.equal(DEFAULT_ESCROW_REGISTRY.robinhood.pool, "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca");
  assert.equal(DEFAULT_ESCROW_REGISTRY.robinhood.assets["3"].token, "0x6A57A748771f2d499E4B499B51075feB382218A2");
  assert.equal(DEFAULT_ESCROW_REGISTRY.robinhood.assets["3"].factory, "0x43c8FDADf76688C46234EF4f70f0aebb07612b77");
  const merged = parseEscrowRegistry(JSON.stringify({
    robinhood: { pool: "0x" + "33".repeat(20), assets: { "3": { factory: "0x" + "44".repeat(20), token: "0x" + "55".repeat(20), poseidon5: "0x" + "66".repeat(20), maxFeeAbs: "1000000" } } },
  }));
  assert.equal(merged.base.pool, DEFAULT_ESCROW_REGISTRY.base.pool);
  assert.equal(merged.robinhood.assets["3"].factory, "0x" + "44".repeat(20));
  assert.throws(() => parseEscrowRegistry('{"base":{}}'), /pool \+ assets/);
});

test("past-expiry fresh slot auto-expires on register", async () => {
  const s = seeded([slot("old", new Date(Date.now() - 1000).toISOString())]);
  const r: any = await s.register({ receiver, auth: auth("standing") });
  assert.equal(r.slots[0].status, "expired");
});

test("bad slot / bad action / slot cap are refused plainly", async () => {
  const s = seeded(Array.from({ length: 24 }, (_, i) => slot(`s${i}`, null)));
  await assert.rejects(() => s.register({ receiver, action: "expire", slotId: "nope", auth: auth("expire", "nope") }), /No such/);
  await assert.rejects(() => s.register({ receiver, action: "bogus", auth: auth("bogus") }), /action must be/);
  await assert.rejects(() => s.register({ receiver, action: "fresh", auth: auth("fresh") }), /At most 24/);
});

test("unauthenticated rotation/expire/fresh/receipts are refused (phase-B audit)", async () => {
  const s = seeded([slot("a1", null)]);
  // Attacker knows only the public batin1 address.
  await assert.rejects(() => s.register({ receiver, action: "rotate-standing" }), /signature/);
  await assert.rejects(() => s.register({ receiver, action: "expire", slotId: "a1" }), /signature/);
  await assert.rejects(() => s.register({ receiver, action: "fresh" }), /signature/);
  await assert.rejects(() => s.register({ receiver }), /signature/);
  assert.throws(() => s.receipts({ receiver }), /signature/);
  // Wrong signer's signature is refused; the owner's works.
  const attacker = deriveKeys(new Uint8Array(32).fill(9));
  const forged = signShieldAuth(attacker.viewKey, receiver, "rotate-standing");
  await assert.rejects(() => s.register({ receiver, action: "rotate-standing", auth: forged }), /signature/);
  const ok: any = await s.register({ receiver, action: "rotate-standing", auth: auth("rotate-standing") });
  assert.equal(ok.slots.length, 2);
  assert.deepEqual(s.receipts({ receiver, auth: auth("receipts") }), { receipts: [] });
  assert.deepEqual(s.receipts({ receiver }, { serverSecretOk: true }), { receipts: [] });
});

test("shield receipts carry assetId; legacy receipts read back as USDC", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-shield-test-"));
  const file = path.join(dir, "shield-addresses.json");
  fs.writeFileSync(file, JSON.stringify([{ receiver, escrowSlot: 0, nextEscrowSlot: 1, vaults: { sei: "0x1111111111111111111111111111111111111111" }, slots: [] }]));
  // One legacy receipt (no assetId: USDC-only era) and one cNGN receipt.
  fs.writeFileSync(path.join(dir, "shield-receipts.json"), JSON.stringify([
    { receiver, chain: "base", amount: "5000000", tx: "0xlegacy", depositId: "1", at: "2026-12-21T10:00:00.000Z" },
    { receiver, chain: "sei", assetId: 4, amount: "5000000000", tx: "0xcngn", depositId: "2", at: "2026-12-21T11:00:00.000Z" },
  ]));
  const s = new ShieldAddresses({
    file, evmPrivateKey: ("0x" + "11".repeat(32)) as never,
    seed: new Uint8Array(32).fill(3), prover: { prove: async () => { throw new Error("unused"); } } as never,
    groth16: {} as never, stellarAsp: null, approve: async () => {},
  });
  const out: any = s.receipts({ receiver }, { serverSecretOk: true });
  assert.equal(out.receipts.length, 2);
  assert.equal(out.receipts[0].assetId, 2);
  assert.equal(out.receipts[1].assetId, 4);
});

test("serverless bounds: sweepAll caps pending retries, reports stats, onStateChange fires", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-shield-test-"));
  const file = path.join(dir, "shield-addresses.json");
  fs.writeFileSync(file, JSON.stringify([]));
  fs.writeFileSync(path.join(dir, "shield-pending-approvals.json"), JSON.stringify([
    { chain: "base", id: "1", commitments: [], stage: "approve" },
    { chain: "base", id: "2", commitments: [], stage: "approve" },
    { chain: "base", id: "3", commitments: [], stage: "approve" },
  ]));
  let approved = 0, notified = 0;
  const s = new ShieldAddresses({
    file, evmPrivateKey: ("0x" + "11".repeat(32)) as never,
    seed: new Uint8Array(32).fill(3), prover: { prove: async () => { throw new Error("unused"); } } as never,
    groth16: {} as never, stellarAsp: null,
    approve: async () => { approved++; },
    onStateChange: () => { notified++; },
  });
  const stats = await s.sweepAll({ budgetMs: 30_000, maxJobs: 2, maxPending: 2 });
  assert.equal(approved, 2); // third pending waits for the next tick
  assert.equal(stats.pendingTried, 2);
  assert.equal(stats.pendingLeft, 1);
  assert.equal(stats.jobsRun, 0);
  assert.ok(notified >= 2); // pending-file writes notify the persister
  const again = await s.sweepAll({ maxPending: 4 });
  assert.equal(again.pendingLeft, 0);
});

test("H5: signed delete removes the entry; unsigned delete refused", async () => {
  const s = seeded([slot("a1", null)]);
  await assert.rejects(() => s.register({ receiver, action: "delete" }), /signature/);
  const r: any = await s.register({ receiver, action: "delete", auth: auth("delete") });
  assert.equal(r.deleted, true);
  // Re-registering after deletion creates a fresh entry (budget permitting).
  const again: any = await s.register({ receiver, auth: auth("standing") });
  assert.equal(again.receiver, receiver);
  assert.equal(again.slots.length, 0);
});

test("H5: empty backoff grows and caps; receipts cap is per-receiver", async () => {
  const { emptyBackoffMs, capReceipts } = await import("../src/shieldAddress.ts");
  assert.equal(emptyBackoffMs(1), 30_000);
  assert.ok(emptyBackoffMs(10) <= 300_000);
  const flood = Array.from({ length: 600 }, (_, i) => ({
    receiver: "attacker", at: `2026-01-02T00:00:${String(i % 60).padStart(2, "0")}Z`,
  }));
  const capped = capReceipts([{ receiver: "victim", at: "2026-01-01T00:00:00Z" }, ...flood]);
  assert.ok(capped.some((r) => r.receiver === "victim"));
  assert.equal(capped.filter((r) => r.receiver === "attacker").length, 100);
});
