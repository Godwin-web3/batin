import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileBackupStore } from "./backup-store-core.ts";
import { handleAction } from "./handle-core.ts";
import { deriveKeys, encodeAddress } from "../../../../packages/sdk/src/keys.ts";
import { signHandleRecord, handleRecordMessage, HANDLE_DOMAIN } from "../../../../packages/sdk/src/directory.ts";
import { signAuth } from "../../../../packages/sdk/src/auth.ts";

const alice = deriveKeys(new Uint8Array(32).fill(21));
const mallory = deriveKeys(new Uint8Array(32).fill(22));
const aliceAddr = encodeAddress(alice);
const malloryAddr = encodeAddress(mallory);

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "batin-handle-"));
  return fileBackupStore(join(dir, "h"));
}
const claim = (store: any, keys: any, address: string, handle = "ada", displayName = "Ada") =>
  handleAction(store, {
    action: "claim", handle, displayName, address,
    sig: signHandleRecord(keys.viewKey, handle, displayName, address),
  });

test("unsigned claim refused; signed claim resolves verified, no secret issued", async () => {
  const store = await setup();
  const unsigned = await handleAction(store, { action: "claim", handle: "ada", displayName: "Ada", address: aliceAddr });
  assert.equal(unsigned.status, 403);
  const ok = await claim(store, alice, aliceAddr);
  assert.equal(ok.status, 201);
  assert.equal(ok.body.claimSecret, undefined, "no bearer secret anymore");
  const look = await handleAction(store, { action: "lookup", handle: "$ada" });
  assert.equal(look.body.address, aliceAddr);
  assert.equal(look.body.verified, true);
  assert.equal(typeof look.body.sig, "string");
});

test("taken handle cannot be repointed without current owner's move signature", async () => {
  const store = await setup();
  await claim(store, alice, aliceAddr);
  const steal = await claim(store, mallory, malloryAddr, "ada", "Ada");
  assert.equal(steal.status, 409);
  // With Alice's move signature over Mallory's record, the move is allowed.
  const move = await handleAction(store, {
    action: "update", handle: "ada", displayName: "Ada", address: malloryAddr,
    sig: signHandleRecord(mallory.viewKey, "ada", "Ada", malloryAddr),
    moveSig: signAuth(alice.viewKey, HANDLE_DOMAIN, handleRecordMessage("ada", "Ada", malloryAddr)),
  });
  assert.equal(move.status, 200);
  const look = await handleAction(store, { action: "lookup", handle: "ada" });
  assert.equal(look.body.address, malloryAddr);
  assert.equal(look.body.verified, true);
});

test("legacy unsigned record resolves flagged; owner re-claim upgrades it", async () => {
  const store = await setup();
  const { createHash } = await import("node:crypto");
  const id = createHash("sha256").update("batin-handle-v1\0ada").digest("hex");
  await store.put(id, {
    blob: { handle: "ada", displayName: "Ada", address: aliceAddr },
    writeTokenHash: "legacy", updatedAt: new Date().toISOString(),
  });
  const look = await handleAction(store, { action: "lookup", handle: "ada" });
  assert.equal(look.body.verified, false);
  assert.equal(look.body.sig, null);
  const upgrade = await claim(store, alice, aliceAddr);
  assert.equal(upgrade.status, 200);
  assert.equal((await handleAction(store, { action: "lookup", handle: "ada" })).body.verified, true);
  // Reserved names still blocked.
  assert.equal((await claim(store, alice, aliceAddr, "admin")).status, 400);
});
