import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fileStellarArchiveStore,
  stellarArchiveBlobToken,
  stellarArchiveServingEnabled,
  stellarArchiveBlobSnapshotDue,
  stellarArchiveStoreKind,
} from "./stellar-archive-core.ts";
import type { StellarArchive } from "../../../../packages/sdk/src/stellar-archive/index.ts";

test("serving is flag-gated (public flag or server override)", () => {
  assert.equal(stellarArchiveServingEnabled({}), false);
  assert.equal(stellarArchiveServingEnabled({ NEXT_PUBLIC_STELLAR_ENABLED: "1" }), true);
  assert.equal(stellarArchiveServingEnabled({ NEXT_PUBLIC_STELLAR_ENABLED: "0" }), false);
  assert.equal(stellarArchiveServingEnabled({ BATIN_STELLAR_ENABLED: "1" }), true);
});

test("store selection: supabase primary, blob fallback/snapshot, file in dev, unconfigured in prod", () => {
  assert.equal(
    stellarArchiveStoreKind({
      BATIN_SUPABASE_URL: "https://x.supabase.co",
      BATIN_SUPABASE_SERVICE_ROLE_KEY: "k",
      NODE_ENV: "production",
    }),
    "supabase",
  );
  assert.equal(
    stellarArchiveStoreKind({
      BATIN_STELLAR_ARCHIVE_BLOB_TOKEN: "x",
      BATIN_SUPABASE_URL: "https://x.supabase.co",
      BATIN_SUPABASE_SERVICE_ROLE_KEY: "k",
      NODE_ENV: "production",
    }),
    "supabase",
  );
  assert.equal(
    stellarArchiveStoreKind({ BATIN_STELLAR_ARCHIVE_BLOB_TOKEN: "x", NODE_ENV: "production" }),
    "blob",
  );
  // Vercel's prefixed connection name is recognised, but Supabase stays primary.
  assert.equal(
    stellarArchiveStoreKind({
      BATIN_STELLAR_ARCHIVE_READ_WRITE_TOKEN: "x",
      BATIN_SUPABASE_URL: "https://x.supabase.co",
      BATIN_SUPABASE_SERVICE_ROLE_KEY: "k",
      NODE_ENV: "production",
    }),
    "supabase",
  );
  assert.equal(
    stellarArchiveBlobToken({
      BATIN_STELLAR_ARCHIVE_READ_WRITE_TOKEN: "prefixed",
      BATIN_STELLAR_ARCHIVE_BLOB_TOKEN: "legacy",
    }),
    "prefixed",
  );
  assert.equal(stellarArchiveBlobToken({ BATIN_STELLAR_ARCHIVE_BLOB_TOKEN: "legacy" }), "legacy");
  assert.equal(stellarArchiveBlobToken({}), undefined);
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
    // A name of its own: the tmpdir fallback is keyed by file name, so another run's copy can't leak in.
    const store = fileStellarArchiveStore(join(dir, "nested", `archive-${process.pid}-${Date.now()}.json`));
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

test("blob snapshot throttle: weekly, only when archive advanced", () => {
  const week = 7 * 24 * 60 * 60 * 1000;
  assert.equal(stellarArchiveBlobSnapshotDue(null, 100, 0), true);
  assert.equal(stellarArchiveBlobSnapshotDue({ at: 0, toLedger: 100 }, 101, week - 1), false);
  assert.equal(stellarArchiveBlobSnapshotDue({ at: 0, toLedger: 100 }, 101, week), true);
  assert.equal(stellarArchiveBlobSnapshotDue({ at: 0, toLedger: 100 }, 100, week * 2), false);
});
