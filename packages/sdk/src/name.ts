// A Batin name is a record on Sei, not a file on a server.
// The viewing key signs the name and the receive address. The contract checks
// that signature and stores the address. It does not store who sent the transaction.
//
// Claim preimage, abi.encodePacked:
//   "batin-name-v1" || name || ownerPub || viewX || viewY || Rx || Ry
// Move preimage, signed by the key currently on the record:
//   "batin-name-move-v1" || name || newOwner || newX || newY || Rx || Ry
// Each integer is 32 bytes, big-endian. e = keccak256(preimage) mod l, or 1 if that is 0.
// Check s·B = R + e·A.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { B8, SUBORDER, add, eqPoint, mul, type Point } from "./babyjub.ts";
import { concat, fromBE, toBE, utf8ToBytes } from "./bytes.ts";
import { FIELD } from "./constants.ts";
import { decodeAddress, encodeAddress } from "./keys.ts";
import { normalizeTag } from "./tag.ts";

const CLAIM = "batin-name-v1";
const MOVE = "batin-name-move-v1";
const NONCE = utf8ToBytes("batin-name-nonce-v1");

export interface NameSig {
  name: string;
  ownerPub: bigint;
  viewX: bigint;
  viewY: bigint;
  sigRx: bigint;
  sigRy: bigint;
  sigS: bigint;
}

/** signerX/signerY is the viewing key that produced the signature. For a claim it equals viewX/viewY. For a move it is the key the name already points at. */
export interface NameProof extends NameSig {
  signerX: bigint;
  signerY: bigint;
}

function challenge(label: string, name: string, ownerPub: bigint, x: bigint, y: bigint, rx: bigint, ry: bigint): bigint {
  const pre = concat(
    utf8ToBytes(label), utf8ToBytes(name),
    toBE(ownerPub, 32), toBE(x, 32), toBE(y, 32), toBE(rx, 32), toBE(ry, 32),
  );
  const e = fromBE(keccak_256(pre)) % SUBORDER;
  return e === 0n ? 1n : e;
}

function nonce(viewKey: bigint, msg: Uint8Array): bigint {
  for (let i = 0; i < 8; i++) {
    const r = fromBE(keccak_256(concat(NONCE, toBE(viewKey, 32), msg, Uint8Array.of(i)))) % SUBORDER;
    if (r !== 0n) return r;
  }
  throw new Error("name nonce failed");
}

function sign(label: string, viewKey: bigint, name: string, ownerPub: bigint, x: bigint, y: bigint): NameProof {
  if (viewKey <= 0n || viewKey >= SUBORDER) throw new RangeError("bad view key");
  if (ownerPub < 0n || ownerPub >= FIELD) throw new RangeError("bad ownerPub");
  const msg = concat(utf8ToBytes(label), utf8ToBytes(name), toBE(ownerPub, 32), toBE(x, 32), toBE(y, 32));
  const r = nonce(viewKey, msg);
  const R = mul(B8, r);
  const A = mul(B8, viewKey);
  const e = challenge(label, name, ownerPub, x, y, R[0], R[1]);
  const s = (r + e * viewKey) % SUBORDER;
  return { name, ownerPub, viewX: x, viewY: y, sigRx: R[0], sigRy: R[1], sigS: s, signerX: A[0], signerY: A[1] };
}

export function signName(viewKey: bigint, rawName: string, address: string): NameProof {
  const name = normalizeTag(rawName);
  const a = decodeAddress(address);
  const got = sign(CLAIM, viewKey, name, a.ownerPub, a.viewPub[0], a.viewPub[1]);
  if (got.signerX !== a.viewPub[0] || got.signerY !== a.viewPub[1]) throw new Error("view key does not match the address");
  return got;
}

/** Signed by the viewing key that currently holds the name. */
export function signNameMove(viewKey: bigint, rawName: string, newAddress: string): NameProof {
  const name = normalizeTag(rawName);
  const a = decodeAddress(newAddress);
  return sign(MOVE, viewKey, name, a.ownerPub, a.viewPub[0], a.viewPub[1]);
}

export function verifyNameSig(label: string, proof: NameProof): boolean {
  let name: string;
  try { name = normalizeTag(proof.name); } catch { return false; }
  if (name !== proof.name) return false;
  if (proof.ownerPub < 0n || proof.ownerPub >= FIELD) return false;
  if (proof.sigS <= 0n || proof.sigS >= SUBORDER) return false;
  const R: Point = [proof.sigRx, proof.sigRy];
  const e = challenge(label, name, proof.ownerPub, proof.viewX, proof.viewY, R[0], R[1]);
  const left = mul(B8, proof.sigS);
  const right = add(R, mul([proof.signerX, proof.signerY], e));
  return eqPoint(left, right);
}

export function addressFromName(ownerPub: bigint, viewX: bigint, viewY: bigint): string {
  return encodeAddress({ ownerPub, viewPub: [viewX, viewY] });
}
