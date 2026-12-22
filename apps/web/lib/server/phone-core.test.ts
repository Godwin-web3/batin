import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileBackupStore } from "./backup-store-core.ts";
import { phoneAction, devCodesAllowed, phoneHmacKey, phoneStoreKey, CODE_TTL_MS, MAX_ATTEMPTS } from "./phone-core.ts";

const id = "a".repeat(64);
const owner = "batin1owner";
const attacker = "batin1attacker";

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "batin-phone-"));
  const stores = { verified: fileBackupStore(join(dir, "v")), pending: fileBackupStore(join(dir, "p")) };
  const call = (body: object, dev = true, now?: number) =>
    phoneAction(stores, { id, ...body }, dev, now, "test-hmac-key-0123456789abcdef0123456789");
  const start = async (address: string) => (await call({ action: "start", address })).body.devCode as string;
  const register = async (address: string) => call({ action: "verify", address, code: await start(address) });
  const lookup = async () => (await call({ action: "lookup" })).body.address;
  return { call, start, register, lookup };
}
const wrong = (code: string) => (code === "000000" ? "000001" : "000000");

test("starting a registration never changes what lookup returns", async () => {
  const s = await setup();
  await s.start(attacker);
  assert.equal(await s.lookup(), undefined);
  assert.equal((await s.register(owner)).status, 200);
  await s.start(attacker);
  assert.equal(await s.lookup(), owner);
});

test("a code restarted by someone else cannot register their address", async () => {
  const s = await setup();
  await s.start(owner);
  const theirs = await s.start(attacker);
  assert.equal((await s.call({ action: "verify", address: owner, code: theirs })).status, 400);
  assert.equal(await s.lookup(), undefined);
});

test("registration is off without the dev flag; lookup still works", async () => {
  const s = await setup();
  await s.register(owner);
  const res = await s.call({ action: "start", address: attacker }, false);
  assert.equal(res.status, 503);
  assert.equal(res.body.devCode, undefined);
  assert.equal((await s.call({ action: "verify", address: attacker, code: "123456" }, false)).status, 503);
  assert.equal((await s.call({ action: "lookup" }, false)).body.address, owner);
});

test("dev codes are never allowed in production", () => {
  assert.equal(devCodesAllowed({}), false);
  assert.equal(devCodesAllowed({ BATIN_PHONE_DEV_CODES: "1" }), true);
  assert.equal(devCodesAllowed({ BATIN_PHONE_DEV_CODES: "1", VERCEL_ENV: "production" }), false);
});

test("codes die after too many wrong guesses, on expiry, and after use", async () => {
  const s = await setup();
  const guessed = await s.start(owner);
  for (let i = 0; i < MAX_ATTEMPTS; i++) await s.call({ action: "verify", address: owner, code: wrong(guessed) });
  assert.equal((await s.call({ action: "verify", address: owner, code: guessed })).status, 400);
  const old = await s.start(owner);
  assert.equal((await s.call({ action: "verify", address: owner, code: old }, true, Date.now() + CODE_TTL_MS + 1000)).status, 400);
  const used = await s.start(owner);
  assert.equal((await s.call({ action: "verify", address: owner, code: used })).status, 200);
  assert.equal((await s.call({ action: "verify", address: owner, code: used })).status, 400);
});

test("directory stores only the HMAC of the phone id, never the enumerable id", async () => {
  const s = await setup();
  assert.equal((await s.register(owner)).status, 200);
  // The raw client id (unsalted hash of the number) is not a store key.
  assert.equal(await s.lookup(), owner);
  const key = phoneStoreKey(id, "test-hmac-key-0123456789abcdef0123456789");
  assert.notEqual(key, id);
  assert.match(key, /^[0-9a-f]{64}$/);
});

test("no HMAC key means the directory refuses; production requires a real key", async () => {
  const dir = await mkdtemp(join(tmpdir(), "batin-phone-"));
  const stores = { verified: fileBackupStore(join(dir, "v")), pending: fileBackupStore(join(dir, "p")) };
  assert.equal((await phoneAction(stores, { action: "lookup", id }, true)).status, 503);
  assert.equal(phoneHmacKey({ VERCEL_ENV: "production" }), null);
  assert.equal(phoneHmacKey({ VERCEL_ENV: "production", BATIN_PHONE_HMAC_KEY: "short" }), null);
  assert.equal(phoneHmacKey({ VERCEL_ENV: "production", BATIN_PHONE_HMAC_KEY: "x".repeat(32) }), "x".repeat(32));
  assert.ok(phoneHmacKey({})); // dev fallback outside production
});
