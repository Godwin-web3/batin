import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fileStellarArchiveStore,
  stellarArchiveServingEnabled,
  stellarArchiveStoreKind,
} from "./stellar-archive-core.ts";
import type { StellarArchive } from "../../../../packages/sdk/src/stellar-archive/index.ts";

test("serving is flag-gated (public flag or server override)", () => {
  assert.equal(stellarArchiveServingEnabled({}), false);
  assert.equal(stellarArchiveServingEnabled({ NEXT_PUBLIC_STELLAR_ENABLED: "1" }), true);
  assert.equal(stellarArchiveServingEnabled({ NEXT_PUBLIC_STELLAR_ENABLED: "0" }), false);
  assert.equal(stellarArchiveServingEnabled({ BATIN_STELLAR_ENABLED: "1" }), true);
});

test("store selection: blob token wins, file in dev, unconfigured in prod", () => {
  assert.equal(
    stellarArchiveStoreKind({ BATIN_STELLAR_ARCHIVE_BLOB_TOKEN: "x", NODE_ENV: "production" }),
    "blob",
  );
  assert.equal(stellarArchiveStoreKind({ NODE_ENV: "production" }), null);
  assert.equal(
    stellarArchiveStoreKind({ NODE_ENV: "production", BATIN_STELLAR_ARCHIVE_STORE: "file" }),
    "file",
  );
  assert.equal(stellarArchiveStoreKind({ NODE_ENV: "development" }), "file");
});

test("file store round-trips and reads null when absent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stellar-archive-"));
  try {
    const store = fileStellarArchiveStore(join(dir, "nested", "archive.json"));
    assert.equal(await store.read(), null);
    const archive = { v: 1, pool: "C", events: [] } as unknown as StellarArchive;
    await store.write(archive);
    assert.deepEqual(await store.read(), archive);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
