import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../src/keys.ts";
import { formatTag, normalizeTag, parseTag, signTag, verifyTag } from "../src/tag.ts";

test("a tag verifies, and a changed name or address does not", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub });
  const tag = signTag(keys.viewKey, "@Ada", address);
  assert.equal(tag.name, "ada");
  assert.equal(verifyTag(tag), true);
  assert.equal(verifyTag({ ...tag, name: "adb" }), false);
  const other = deriveKeys(generateSeed());
  const otherAddr = encodeAddress({ ownerPub: other.ownerPub, viewPub: other.viewPub });
  assert.equal(verifyTag({ ...tag, address: otherAddr }), false);
  assert.equal(verifyTag(signTag(other.viewKey, "ada", otherAddr)), true);
  const parsed = parseTag(formatTag(tag, "https://batin.vercel.app"));
  assert.ok(parsed);
  assert.equal(verifyTag(parsed), true);
  assert.equal(parseTag("https://batin.vercel.app/t#v1.ada.batin1nope.aaaa"), null);
});

test("names are short and start with a letter", () => {
  assert.equal(normalizeTag("  @Rain3 "), "rain3");
  assert.throws(() => normalizeTag("ab"));
  assert.throws(() => normalizeTag("1ada"));
  assert.throws(() => normalizeTag("ada.eth"));
});
