import { test } from "node:test";
import assert from "node:assert/strict";
import { clearBatinStorage, isBatinStorageKey } from "./storage-keys.ts";

function fakeStorage(entries: Record<string, string>) {
  const store: Record<string, unknown> = { ...entries };
  store.removeItem = (k: string) => { delete store[k]; };
  return store;
}

test("erase clears only Batin local storage keys", () => {
  const local = fakeStorage({
    "batin.v1.vault": "sealed",
    "batin.v2.events.1328.0xpool": "cache",
    "batin.handle.secret.ada": "legacy",
    "batin-ui-pref": "x",
    "other-app.wallet": "keep",
    theme: "dark",
    batin: "not a Batin-namespaced key",
  });
  clearBatinStorage(local as never);
  assert.deepEqual(Object.keys(local).filter((k) => k !== "removeItem").sort(), ["batin", "other-app.wallet", "theme"]);
});

test("erase clears Batin session keys the same way", () => {
  const session = fakeStorage({
    "batin.v1.pay-request": "stash",
    "batin.v1.backup-ok-dismissed": "1",
    "other.session": "keep",
  });
  clearBatinStorage(session as never);
  assert.deepEqual(Object.keys(session).filter((k) => k !== "removeItem"), ["other.session"]);
});

test("key rule matches batin. and batin- prefixes only", () => {
  assert.equal(isBatinStorageKey("batin.v1.vault"), true);
  assert.equal(isBatinStorageKey("batin-foo"), true);
  assert.equal(isBatinStorageKey("batin"), false);
  assert.equal(isBatinStorageKey("xbatin.v1.vault"), false);
  assert.equal(isBatinStorageKey("other.batin.v1"), false);
});
