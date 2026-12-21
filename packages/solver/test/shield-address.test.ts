// Rotating shield address slots: expire/auto-expire/limits, seeded registry
// (no network — fresh/rotate derivation hits factory RPCs and is proven live).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ShieldAddresses } from "../src/shieldAddress.ts";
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
