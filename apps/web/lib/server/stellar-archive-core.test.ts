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

test("store selection: Supabase first, then blob, file in dev, unconfigured in prod", () => {
  const supa = { BATIN_STELLAR_ARCHIVE_SUPABASE_URL: "https://x.supabase.co", BATIN_STELLAR_ARCHIVE_SUPABASE_KEY: "k" };
  assert.equal(stellarArchiveStoreKind({ ...supa, BATIN_STELLAR_ARCHIVE_BLOB_TOKEN: "x", NODE_ENV: "production" }), "supabase");
  assert.equal(stellarArchiveStoreKind({ BATIN_STELLAR_ARCHIVE_SUPABASE_URL: "https://x.supabase.co", NODE_ENV: "production" }), null);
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

test("file store in production refuses the tmpdir fallback instead of losing writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stellar-archive-"));
  try {
    // A path under a regular file cannot be created: the write to the real path fails.
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(dir, "blocker"), "x");
    // Unique name: the preview fallback copy lives in a shared tmpdir by basename.
    const name = `archive-${process.pid}-${Date.now()}.json`;
    const path = join(dir, "blocker", name);
    const archive = { v: 1, pool: "C", toLedger: 5, events: [] } as unknown as StellarArchive;
    const prod = fileStellarArchiveStore(path, { allowTmpFallback: false });
    await assert.rejects(prod.write(archive), /read-only on this deployment/);
    const preview = fileStellarArchiveStore(path, { allowTmpFallback: true });
    await preview.write(archive);
    assert.equal((await preview.read())?.toLedger, 5);
    await rm(join(tmpdir(), "batin-stellar-events", name), { force: true });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
