import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress } from "../../../../packages/sdk/src/keys.ts";
import { signTag } from "../../../../packages/sdk/src/tag.ts";
import {
  checkPin, confirmPin, bindShieldAddress, classifyPayUrl, explorerTxUrl,
  checkDirectoryRecord, directoryWarning,
} from "./redirection.ts";
import { readSealed, writeSealed } from "./sealed-store.ts";
import { rememberTag, findTag, TagConflict } from "./tags.ts";

function fakeStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    map: m,
  };
}

const alice = encodeAddress(deriveKeys(new Uint8Array(32).fill(11)));
const mallory = encodeAddress(deriveKeys(new Uint8Array(32).fill(12)));

test("pin: first sight new, same stays, change is loud with both fingerprints", () => {
  const s = fakeStore();
  assert.equal(checkPin("handle", "ada", alice, s).status, "new");
  confirmPin("handle", "ada", alice, s);
  assert.equal(checkPin("handle", "ada", alice, s).status, "same");
  const changed = checkPin("handle", "ada", mallory, s);
  assert.equal(changed.status, "changed");
  if (changed.status === "changed") {
    assert.notEqual(changed.fingerprint, changed.oldFingerprint);
    assert.equal(changed.oldAddress, alice);
  }
  // Different kind/key does not collide.
  assert.equal(checkPin("phone", "ada", mallory, s).status, "new");
});

test("tag overwrite: silent replace refused, explicit force works", () => {
  const s = fakeStore();
  (globalThis as any).localStorage = s;
  const aliceKeys = deriveKeys(new Uint8Array(32).fill(11));
  const malloryKeys = deriveKeys(new Uint8Array(32).fill(12));
  rememberTag(signTag(aliceKeys.viewKey, "ada", alice));
  assert.equal(findTag("ada")?.address, alice);
  assert.throws(
    () => rememberTag(signTag(malloryKeys.viewKey, "ada", mallory)),
    (e: unknown) => e instanceof TagConflict,
  );
  assert.equal(findTag("ada")?.address, alice, "old mapping survives the attack link");
  rememberTag(signTag(malloryKeys.viewKey, "ada", mallory), true);
  assert.equal(findTag("ada")?.address, mallory);
  delete (globalThis as any).localStorage;
});

test("shield binding: derived wins, solver mismatch ignored+warned, stellar pin change held", () => {
  const derived = "0x1111111111111111111111111111111111111111";
  const evil = "0x2222222222222222222222222222222222222222";
  assert.deepEqual(bindShieldAddress(derived, derived, null),
    { address: derived, trust: "derived", warning: null });
  const mm = bindShieldAddress(derived, evil, null);
  assert.equal(mm.address, derived);
  assert.equal(mm.trust, "mismatch");
  assert.equal(mm.warning, null, "derived wins silently; solver operator/legacy address is not a user warning");
  const s = fakeStore();
  confirmPin("shield", "recv:stellar:2", "GAAA", s);
  const pin = checkPin("shield", "recv:stellar:2", "GBBB", s);
  const held = bindShieldAddress(null, "GBBB", pin);
  assert.equal(held.address, "GAAA", "old pinned address stays shown");
  assert.equal(held.trust, "changed");
  assert.match(held.warning ?? "", /changed/);
});

test("classifyPayUrl: batin routes in-app, foreign origin external, junk invalid", () => {
  const origin = "https://batin.online";
  assert.deepEqual(classifyPayUrl("https://batin.online/c#abc", origin), { kind: "batin", path: "/c#abc" });
  assert.equal(classifyPayUrl("https://evil.example/c#abc", origin).kind, "external");
  assert.equal(classifyPayUrl("https://evil.example/phish", origin).kind, "external");
  assert.equal(classifyPayUrl("javascript:alert(1)", origin).kind, "invalid");
  assert.equal(classifyPayUrl("", origin).kind, "invalid");
});

test("explorer allowlist: solver cannot invent the tx link origin", () => {
  const hash = "0x" + "cd".repeat(32);
  assert.equal(explorerTxUrl(84532, hash, "https://evil.example"),
    `https://sepolia.basescan.org/tx/${hash}`);
  assert.equal(explorerTxUrl(46630, hash), `https://explorer.testnet.chain.robinhood.com/tx/${hash}`);
  assert.equal(explorerTxUrl(999999, hash), null);
  assert.equal(explorerTxUrl(84532, "notahash"), null);
});

test("directory warning: changed pin and unsigned both surface", () => {
  const s = fakeStore();
  (globalThis as any).localStorage = s;
  confirmPin("handle", "ada", alice);
  const changed = checkDirectoryRecord("handle", "ada", mallory, () => true);
  assert.match(directoryWarning(changed.verified, changed.pin) ?? "", /different address/);
  const unsigned = checkDirectoryRecord("handle", "bob", alice, () => false);
  assert.match(directoryWarning(unsigned.verified, unsigned.pin) ?? "", /not signed/);
  const ok = checkDirectoryRecord("handle", "ada", alice, () => true);
  assert.equal(directoryWarning(ok.verified, ok.pin), null);
  delete (globalThis as any).localStorage;
});

test("sealed store: slot transplant and rollback refused, legacy reads", async () => {
  const s = fakeStore();
  const key = new Uint8Array(32).fill(7);
  await writeSealed(key, "batin.v1.payroll", { links: ["secret1"] }, s);
  assert.deepEqual(await readSealed(key, "batin.v1.payroll", s), { links: ["secret1"] });
  // Transplant payroll ciphertext into the split slot: AD mismatch.
  s.map.set("batin.v1.split", s.map.get("batin.v1.payroll")!);
  assert.equal(await readSealed(key, "batin.v1.split", s), null);
  // Rollback: older envelope after a newer write is refused.
  const oldEnv = s.map.get("batin.v1.payroll")!;
  await writeSealed(key, "batin.v1.payroll", { links: [] }, s);
  s.map.set("batin.v1.payroll", oldEnv);
  assert.equal(await readSealed(key, "batin.v1.payroll", s), null, "spent link must not resurrect");
  // Legacy v1 envelope (no AD) still reads once.
  const iv = new Uint8Array(12).fill(1);
  const ck = await crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource }, ck, new TextEncoder().encode(JSON.stringify([1, 2]))));
  const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
  s.map.set("batin.v1.activity", JSON.stringify({ iv: b64(iv), ct: b64(ct) }));
  assert.deepEqual(await readSealed(key, "batin.v1.activity", s), [1, 2]);
});
