// Rotating shield address slots: expire/auto-expire/limits, seeded registry
// (no network — fresh/rotate derivation hits factory RPCs and is proven live).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ShieldAddresses } from "../src/shieldAddress.ts";
import { deriveKeys, encodeAddress } from "../../sdk/src/keys.ts";

const receiver = encodeAddress(deriveKeys(new Uint8Array(32).fill(7)));
function seeded(slots: unknown[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-shield-test-"));
  const file = path.join(dir, "shield-addresses.json");
  fs.writeFileSync(file, JSON.stringify([{ receiver, vaults: { sei: "0x1111111111111111111111111111111111111111" }, slots }]));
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
  const r: any = await s.register({ receiver, action: "expire", slotId: "a1" });
  assert.equal(r.slots[0].status, "expired");
  assert.equal(r.slots[0].shieldAddresses.sei, "0x2222222222222222222222222222222222222222");
  assert.equal(r.shieldAddresses.sei, "0x1111111111111111111111111111111111111111");
});

test("past-expiry fresh slot auto-expires on register", async () => {
  const s = seeded([slot("old", new Date(Date.now() - 1000).toISOString())]);
  const r: any = await s.register({ receiver });
  assert.equal(r.slots[0].status, "expired");
});

test("bad slot / bad action / slot cap are refused plainly", async () => {
  const s = seeded(Array.from({ length: 24 }, (_, i) => slot(`s${i}`, null)));
  await assert.rejects(() => s.register({ receiver, action: "expire", slotId: "nope" }), /No such/);
  await assert.rejects(() => s.register({ receiver, action: "bogus" }), /action must be/);
  await assert.rejects(() => s.register({ receiver, action: "fresh" }), /At most 24/);
});
