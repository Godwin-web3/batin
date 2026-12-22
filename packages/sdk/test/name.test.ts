import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, encodeAddress, generateSeed } from "../src/keys.ts";
import {
  addressFromName, signName, signNameMove, verifyNameSig,
  NAME_CLAIM_LABEL, NAME_MOVE_LABEL,
} from "../src/name.ts";

test("a name signature verifies, signed by the auth key not the view key", () => {
  const keys = deriveKeys(generateSeed());
  const address = encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub });
  const domain = { chainId: 8453n, contract: "0x00000000000000000000000000000000BA710002", nonce: 0n };
  const proof = signName(keys, "@Ada", address, domain);
  assert.equal(proof.name, "ada");
  assert.equal(verifyNameSig(NAME_CLAIM_LABEL, proof, domain), true);
  assert.equal(addressFromName(proof.ownerPub, proof.viewX, proof.viewY), address);
  assert.equal(verifyNameSig(NAME_CLAIM_LABEL, { ...proof, name: "adb" }, domain), false);
  // Authority separation: signer is the auth point, never the view point.
  assert.equal(proof.signerX, keys.authPub[0]);
  assert.equal(proof.signerY, keys.authPub[1]);
  assert.notEqual(proof.signerX, keys.viewPub[0]);
  assert.notEqual(keys.authKey, keys.viewKey);
  // Substituting the view point as signer must not verify.
  assert.equal(verifyNameSig(NAME_CLAIM_LABEL, { ...proof, signerX: keys.viewPub[0], signerY: keys.viewPub[1] }, domain), false);
  // Claiming for someone else's address is refused client-side.
  const other = deriveKeys(generateSeed());
  const otherAddr = encodeAddress({ ownerPub: other.ownerPub, viewPub: other.viewPub });
  assert.throws(() => signName(keys, "ada", otherAddr, domain), /does not match/);

  const moved = signNameMove(keys.authKey, "ada", other, domain);
  assert.equal(verifyNameSig(NAME_MOVE_LABEL, moved, domain), true);
  assert.equal(moved.signerX, keys.authPub[0]);
  assert.equal(moved.authX, other.authPub[0]);
  assert.notEqual(moved.viewX, keys.viewPub[0]);
  // Claim label cannot be replayed as a move.
  assert.equal(verifyNameSig(NAME_MOVE_LABEL, proof, domain), false);
});
