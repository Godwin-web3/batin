import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeCloudBackup, openCloudBackup, validateCloudBackup, isCloudLookupId,
  cloudLookupId, cloudWriteToken, cloudWriteTokenHash,
} from "../src/cloud-backup.ts";
import { generateSeed } from "../src/keys.ts";
import { randomBytes } from "../src/bytes.ts";

const seed = generateSeed();
const prf = { credentialId: randomBytes(32), prfOutput: randomBytes(32) };

test("cloud backup round-trips through the sealed blob only", async () => {
  const { lookupId, writeToken, blob } = await makeCloudBackup(seed, prf);
  assert.ok(isCloudLookupId(lookupId));
  assert.equal(lookupId, cloudLookupId(prf.credentialId));
  assert.equal(writeToken, cloudWriteToken(prf.prfOutput));
  assert.equal(validateCloudBackup(blob), null);
  // the blob carries no seed, no credential id, no PRF output
  const wire = JSON.stringify(blob);
  for (const secret of [seed, prf.credentialId, prf.prfOutput]) {
    assert.ok(!wire.includes(Buffer.from(secret).toString("base64url")));
  }
  assert.deepEqual(await openCloudBackup(blob, prf), seed);
});

test("wrong passkey cannot open the blob", async () => {
  const { blob } = await makeCloudBackup(seed, prf);
  await assert.rejects(openCloudBackup(blob, { credentialId: prf.credentialId, prfOutput: randomBytes(32) }));
  await assert.rejects(openCloudBackup(blob, { credentialId: randomBytes(32), prfOutput: prf.prfOutput }));
});

test("tampered blob is refused", async () => {
  const { blob } = await makeCloudBackup(seed, prf);
  const ct = Buffer.from(blob.prfWrapped.ct, "base64url");
  ct[0] ^= 1;
  await assert.rejects(openCloudBackup({ ...blob, prfWrapped: { ...blob.prfWrapped, ct: ct.toString("base64url") } }, prf));
});

test("write token is stable per passkey and differs across passkeys", () => {
  assert.equal(cloudWriteToken(prf.prfOutput), cloudWriteToken(prf.prfOutput));
  assert.notEqual(cloudWriteToken(prf.prfOutput), cloudWriteToken(randomBytes(32)));
  assert.match(cloudWriteTokenHash(cloudWriteToken(prf.prfOutput)), /^[0-9a-f]{64}$/);
});

test("validation rejects malformed blobs and lookup ids", async () => {
  const { blob } = await makeCloudBackup(seed, prf);
  assert.ok(validateCloudBackup(null));
  assert.ok(validateCloudBackup({ ...blob, format: "nope" }));
  assert.ok(validateCloudBackup({ ...blob, version: 2 }));
  assert.ok(validateCloudBackup({ ...blob, extra: "field" }));
  assert.ok(validateCloudBackup({ ...blob, prfWrapped: { iv: "AA", ct: blob.prfWrapped.ct } }));
  assert.ok(validateCloudBackup({ ...blob, prfWrapped: { iv: blob.prfWrapped.iv, ct: "AAAA" } }));
  assert.ok(validateCloudBackup({ ...blob, createdAt: "not a date" }));
  assert.equal(isCloudLookupId("../../etc/passwd"), false);
  assert.equal(isCloudLookupId("short"), false);
  assert.equal(isCloudLookupId(42), false);
});

test("short PRF output is refused for sealing, opening and write tokens", async () => {
  const short = { credentialId: prf.credentialId, prfOutput: randomBytes(16) };
  await assert.rejects(makeCloudBackup(seed, short), /too short/);
  const { blob } = await makeCloudBackup(seed, prf);
  await assert.rejects(openCloudBackup(blob, short), /too short/);
  assert.throws(() => cloudWriteToken(short.prfOutput), /too short/);
});

test("rollback to an older blob is refused when a newer one was seen", async () => {
  const { blob } = await makeCloudBackup(seed, prf);
  const newer = new Date(Date.parse(blob.createdAt) + 60_000).toISOString();
  await assert.rejects(openCloudBackup(blob, prf, { minCreatedAt: newer }), /rollback/);
  assert.deepEqual(await openCloudBackup(blob, prf, { minCreatedAt: blob.createdAt }), seed);
  const future = { ...blob, createdAt: new Date(Date.now() + 7 * 24 * 3600_000).toISOString() };
  assert.match(validateCloudBackup(future) ?? "", /future/);
});
