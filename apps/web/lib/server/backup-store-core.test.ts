import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileBackupStore, decideWrite, type BackupRecord } from "./backup-store-core.ts";

const rec = (hash: string): BackupRecord => ({ blob: { format: "batin-passkey-backup" }, writeTokenHash: hash, updatedAt: "2026-12-15T00:00:00.000Z" });

test("first write binds the token; only that token may overwrite or delete", () => {
  assert.equal(decideWrite(null, "aaa").ok, true);
  assert.equal(decideWrite(rec("aaa"), "aaa").ok, true);
  const denied = decideWrite(rec("aaa"), "bbb");
  assert.equal(denied.ok, false);
  if (!denied.ok) assert.equal(denied.status, 403);
});

test("file store round-trips and deletes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "batin-backup-"));
  const store = fileBackupStore(join(dir, "nested"));
  const id = "A".repeat(43);
  assert.equal(await store.get(id), null);
  await store.put(id, rec("aaa"));
  assert.deepEqual(await store.get(id), rec("aaa"));
  await store.put(id, rec("bbb"));
  assert.equal((await store.get(id))?.writeTokenHash, "bbb");
  await store.del(id);
  assert.equal(await store.get(id), null);
  await store.del(id); // deleting twice is fine
});
