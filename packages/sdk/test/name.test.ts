import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../src/keys.ts";
import { addressFromName, signName, signNameMove, verifyNameSig } from "../src/name.ts";

test("a name signature verifies, and a move is signed by the key that holds it", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub });
  const proof = signName(keys.viewKey, "@Ada", address);
  assert.equal(proof.name, "ada");
  assert.equal(verifyNameSig("batin-name-v1", proof), true);
  assert.equal(addressFromName(proof.ownerPub, proof.viewX, proof.viewY), address);
  assert.equal(verifyNameSig("batin-name-v1", { ...proof, name: "adb" }), false);

  const next = deriveKeys(generateSeed());
  const nextAddr = encodeAddress({ ownerPub: next.ownerPub, viewPub: next.viewPub });
  const moved = signNameMove(keys.viewKey, "ada", nextAddr);
  assert.equal(verifyNameSig("batin-name-move-v1", moved), true);
  assert.equal(moved.signerX, keys.viewPub[0]);
  assert.notEqual(moved.viewX, keys.viewPub[0]);
});
