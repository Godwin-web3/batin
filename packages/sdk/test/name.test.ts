import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../src/keys.ts";
import { addressFromName, signName, signNameMove, verifyNameSig } from "../src/name.ts";

test("a name signature verifies, and a move is signed by the key that holds it", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub });
  const domain = { chainId: 8453n, contract: "0x00000000000000000000000000000000BA710002", nonce: 0n };
  const proof = signName(keys.viewKey, "@Ada", address, domain);
  assert.equal(proof.name, "ada");
  assert.equal(verifyNameSig("batin-name-v1", proof, domain), true);
  assert.equal(addressFromName(proof.ownerPub, proof.viewX, proof.viewY), address);
  assert.equal(verifyNameSig("batin-name-v1", { ...proof, name: "adb" }, domain), false);

  const next = deriveKeys(generateSeed());
  const nextAddr = encodeAddress({ ownerPub: next.ownerPub, viewPub: next.viewPub });
  const moved = signNameMove(keys.viewKey, "ada", nextAddr, domain);
  assert.equal(verifyNameSig("batin-name-move-v1", moved, domain), true);
  assert.equal(moved.signerX, keys.viewPub[0]);
  assert.notEqual(moved.viewX, keys.viewPub[0]);
});
