// A Batin name is a record on Sei, not a file on a server.
// The AUTH key signs the name and the receive address; the contract checks
// that signature and stores the address + auth point. It does not store who
// sent the transaction. Authority separation (audit 2026-12-22): the
// viewing key never signs name claim/move, so a leaked/shared viewing key
// cannot hijack a name. See docs/security/view-key-authority.md.
//
// Challenge (must match BatinNames._sig2 exactly):
//   domain = keccak256(abi.encode(label, chainid, contract, node, nonce))
//   e = keccak256(abi.encode(domain, ownerPub, viewX, viewY, authX, authY,
//                            Rx, Ry)) mod l, or 1 if that is 0.
// Check s·B = R + e·A where A is the auth point.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { B8, SUBORDER, add, eqPoint, mul, type Point } from "./babyjub.ts";
import { concat, fromBE, toBE, utf8ToBytes } from "./bytes.ts";
import { FIELD } from "./constants.ts";
import { decodeAddress, encodeAddress, type AccountKeys } from "./keys.ts";
import { normalizeTag } from "./tag.ts";

export const NAME_CLAIM_LABEL = "batin-name-v2";
export const NAME_MOVE_LABEL = "batin-name-move-v2";
const NONCE = utf8ToBytes("batin-name-nonce-v2");

export interface NameSig {
  name: string;
  ownerPub: bigint;
  viewX: bigint;
  viewY: bigint;
  /** Auth point bound into the record; the only key that can move the name. */
  authX: bigint;
  authY: bigint;
  sigRx: bigint;
  sigRy: bigint;
  sigS: bigint;
}

/** signerX/signerY is the AUTH point that produced the signature. For a
 *  claim it equals authX/authY. For a move it is the auth point already on
 *  the record (which may differ from the new authX/authY when rotating). */
export interface NameProof extends NameSig {
  signerX: bigint;
  signerY: bigint;
}

export interface NameDomain { chainId: bigint; contract: string; nonce: bigint }
function word(v: bigint): Uint8Array { return toBE(v, 32); }
function addrWord(a: string): Uint8Array {
  const h = a.startsWith("0x") ? a.slice(2) : a;
  if (!/^[0-9a-fA-F]{40}$/.test(h)) throw new RangeError("bad contract address");
  return toBE(BigInt("0x" + h), 32);
}
function abiString(s: string): Uint8Array {
  const b = utf8ToBytes(s); const pad = new Uint8Array((32 - (b.length % 32)) % 32);
  return concat(word(BigInt(b.length)), b, pad);
}
function challenge(
  label: string, domain: NameDomain, name: string,
  ownerPub: bigint, x: bigint, y: bigint, authX: bigint, authY: bigint,
  rx: bigint, ry: bigint,
): bigint {
  const node = keccak_256(utf8ToBytes(name));
  // abi.encode(label, chainid, contract, node, nonce): string is dynamic (offset 160)
  const domainHash = keccak_256(concat(word(160n), word(domain.chainId), addrWord(domain.contract), node, word(domain.nonce), abiString(label)));
  const e = fromBE(keccak_256(concat(
    domainHash, word(ownerPub), word(x), word(y), word(authX), word(authY), word(rx), word(ry),
  ))) % SUBORDER;
  return e === 0n ? 1n : e;
}

function nonce(authKey: bigint, msg: Uint8Array): bigint {
  for (let i = 0; i < 8; i++) {
    const r = fromBE(keccak_256(concat(NONCE, toBE(authKey, 32), msg, Uint8Array.of(i)))) % SUBORDER;
    if (r !== 0n) return r;
  }
  throw new Error("name nonce failed");
}

function sign(
  label: string, domain: NameDomain, authKey: bigint, name: string,
  ownerPub: bigint, x: bigint, y: bigint, authPub: Point,
): NameProof {
  if (authKey <= 0n || authKey >= SUBORDER) throw new RangeError("bad auth key");
  if (ownerPub < 0n || ownerPub >= FIELD) throw new RangeError("bad ownerPub");
  const msg = concat(
    utf8ToBytes(label), utf8ToBytes(name),
    toBE(ownerPub, 32), toBE(x, 32), toBE(y, 32), toBE(authPub[0], 32), toBE(authPub[1], 32),
  );
  const r = nonce(authKey, msg);
  const R = mul(B8, r);
  const A = mul(B8, authKey);
  const e = challenge(label, domain, name, ownerPub, x, y, authPub[0], authPub[1], R[0], R[1]);
  const s = (r + e * authKey) % SUBORDER;
  return {
    name, ownerPub, viewX: x, viewY: y, authX: authPub[0], authY: authPub[1],
    sigRx: R[0], sigRy: R[1], sigS: s, signerX: A[0], signerY: A[1],
  };
}

/** Claim `rawName` for `address`, signed by the account's auth key. The
 *  address must be the account's own receive address (owner/view checked),
 *  so a name can never be claimed pointing at someone else by accident. */
export function signName(keys: AccountKeys, rawName: string, address: string, domain: NameDomain): NameProof {
  const name = normalizeTag(rawName);
  const a = decodeAddress(address);
  if (a.ownerPub !== keys.ownerPub || a.viewPub[0] !== keys.viewPub[0] || a.viewPub[1] !== keys.viewPub[1]) {
    throw new Error("address does not match the account keys");
  }
  return sign(NAME_CLAIM_LABEL, domain, keys.authKey, name, a.ownerPub, a.viewPub[0], a.viewPub[1], keys.authPub);
}

/** Move a held name to a new account's address, signed by the auth key
 *  currently on the record; the new record binds the new account's auth
 *  point. Pass the same account to rotate only the auth point. */
export function signNameMove(
  currentAuthKey: bigint, rawName: string, newKeys: AccountKeys, domain: NameDomain,
): NameProof {
  const name = normalizeTag(rawName);
  return sign(
    NAME_MOVE_LABEL, domain, currentAuthKey, name,
    newKeys.ownerPub, newKeys.viewPub[0], newKeys.viewPub[1], newKeys.authPub,
  );
}

export function verifyNameSig(label: string, proof: NameProof, domain: NameDomain): boolean {
  let name: string;
  try { name = normalizeTag(proof.name); } catch { return false; }
  if (name !== proof.name) return false;
  if (proof.ownerPub < 0n || proof.ownerPub >= FIELD) return false;
  if (proof.sigS <= 0n || proof.sigS >= SUBORDER) return false;
  const R: Point = [proof.sigRx, proof.sigRy];
  const e = challenge(
    label, domain, name, proof.ownerPub, proof.viewX, proof.viewY,
    proof.authX, proof.authY, R[0], R[1],
  );
  const left = mul(B8, proof.sigS);
  const right = add(R, mul([proof.signerX, proof.signerY], e));
  return eqPoint(left, right);
}

export function addressFromName(ownerPub: bigint, viewX: bigint, viewY: bigint): string {
  return encodeAddress({ ownerPub, viewPub: [viewX, viewY] });
}
