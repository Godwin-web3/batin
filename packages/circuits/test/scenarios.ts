// Shared fixtures for the Gate 3 tests and the proof-vector generator.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import {
  buildJoinSplit, dummyInput, noteCommitment, ownerPub, deriveTag,
  ASSET_NONE, ASSET_USDC, type JoinSplitParams, type JoinSplitWitness, type Note, type SpendableNote,
} from "../../sdk/src/index.ts";

export const CHAIN_ID = 1328n;
export const POOL = "0x5e15e15e15e15e15e15e15e15e15e15e15e15e15";
export const ZERO_ADDR = "0x0000000000000000000000000000000000000000";
export const RECIPIENT = "0x00000000000000000000000000000000000beef1";
export const RELAYER = "0x000000000000000000000000000000000000fee5";

/** 113-byte PLACEHOLDER ciphertexts (real note encryption arrives at Gate 5). */
export function fakeCiphertext(label: string): Uint8Array {
  const out = new Uint8Array(113);
  out[0] = 1;
  out.set(keccak_256(utf8ToBytes(label + "/a")), 1);
  out.set(keccak_256(utf8ToBytes(label + "/b")), 33);
  out.set(keccak_256(utf8ToBytes(label + "/c")), 65);
  out.set(keccak_256(utf8ToBytes(label + "/d")).slice(0, 16), 97);
  return out;
}

export interface Account { spendKey: bigint; ownerPub: bigint }
export function account(name: string): Account {
  const spendKey = deriveTag(`test-account/${name}`);
  return { spendKey, ownerPub: ownerPub(spendKey) };
}
export const alice = account("alice");
export const bob = account("bob");
export const linkKey = account("link-secret"); // claim-link payment key

export function note(owner: Account, amount: bigint, tokenId = ASSET_USDC, tag = "n"): Note {
  return { tokenId, amount, ownerPub: owner.ownerPub, blinding: deriveTag(`blinding/${tag}/${amount}`) };
}
export const spendable = (n: Note, owner: Account, leafIndex: number): SpendableNote => ({ note: n, spendKey: owner.spendKey, leafIndex });

const ext = (label: string, recipient = ZERO_ADDR, relayer = ZERO_ADDR) => ({
  recipient, relayer, encryptedOutput0: fakeCiphertext(label + "/0"), encryptedOutput1: fakeCiphertext(label + "/1"),
});

export interface Scenario { name: string; params: JoinSplitParams; witness: JoinSplitWitness }

/** shield -> transfer (claim-link) -> claim -> partial unshield -> emergency exit,
 *  all USDC, one growing tree, variable insertion (12-input circuit):
 *  shield inserts 1 leaf (no dummy), transfer 2 (payment + change),
 *  claim 1 (exact sweep, padding off), unshield 1 (change note only),
 *  exit 0 (both outputs zero, nothing inserted). Leaf indices:
 *  alice 0, payment 1, alice-change 2, bob 3, bob-change 4. */
export function lifecycle(): Scenario[] {
  const leaves: bigint[] = [];
  const out: Scenario[] = [];
  const run = (name: string, params: Omit<JoinSplitParams, "leaves">) => {
    const p = { ...params, leaves: [...leaves] } as JoinSplitParams;
    const w = buildJoinSplit(p);
    out.push({ name, params: p, witness: w });
    for (let i = 0; i < (p.outputCount ?? 2); i++) leaves.push(w.commitments[i]);
  };

  const aliceNote = note(alice, 10_000_000n, ASSET_USDC, "alice-shield");
  run("shield", {
    tokenId: ASSET_USDC, inputs: [dummyInput(ASSET_USDC), dummyInput(ASSET_USDC)],
    outputs: [aliceNote, note(alice, 0n, ASSET_USDC, "alice-shield-dummy")],
    extAmount: 10_000_000n, fee: 0n, publicAssetId: ASSET_USDC, chainId: CHAIN_ID, pool: POOL, extData: ext("shield"),
    outputCount: 1,
  });
  const payment = note(linkKey, 4_000_000n, ASSET_USDC, "payment");
  run("transfer", {
    tokenId: ASSET_USDC, inputs: [spendable(aliceNote, alice, 0), dummyInput(ASSET_USDC)],
    outputs: [payment, note(alice, 6_000_000n, ASSET_USDC, "alice-change")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, chainId: CHAIN_ID, pool: POOL, extData: ext("transfer"),
    outputCount: 2,
  });
  const bobNote = note(bob, 4_000_000n, ASSET_USDC, "bob-claim");
  run("claim", {
    tokenId: ASSET_USDC, inputs: [spendable(payment, linkKey, 1), dummyInput(ASSET_USDC)],
    outputs: [bobNote, note(bob, 0n, ASSET_USDC, "bob-claim-dummy")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, chainId: CHAIN_ID, pool: POOL, extData: ext("claim"),
    outputCount: 1,
  });
  const bobChange = note(bob, 1_000_000n, ASSET_USDC, "bob-change");
  run("unshield", {
    tokenId: ASSET_USDC, inputs: [spendable(bobNote, bob, 3), dummyInput(ASSET_USDC)],
    outputs: [bobChange, note(bob, 0n, ASSET_USDC, "bob-unshield-dummy")],
    extAmount: -2_500_000n, fee: 500_000n, publicAssetId: ASSET_USDC, chainId: CHAIN_ID, pool: POOL,
    extData: ext("unshield", RECIPIENT, RELAYER), outputCount: 1,
  });
  run("exit", {
    tokenId: ASSET_USDC, inputs: [spendable(bobChange, bob, 4), dummyInput(ASSET_USDC)],
    outputs: [note(bob, 0n, ASSET_USDC, "bob-exit-0"), note(bob, 0n, ASSET_USDC, "bob-exit-1")],
    extAmount: -900_000n, fee: 100_000n, publicAssetId: ASSET_USDC, chainId: CHAIN_ID, pool: POOL,
    extData: ext("exit", RECIPIENT, RELAYER), outputCount: 0,
  });
  return out;
}

export { noteCommitment };
