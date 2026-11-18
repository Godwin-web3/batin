// Batin Gate 4: the end-to-end pool flow as a sequence of join-split witnesses, built against
// a model of the on-chain tree. Used by the Foundry vector generator (fixed keys, fixed pool
// address) and by the testnet smoke test (random keys, the deployed pool address).
//
// Leaf order (vault inserts every pair of output commitments, deposits only once approved):
//   approve([shieldSei, shieldUsdc]) -> leaves 0..3                      root R1
//   transferUsdc (root R1): alice USDC -> claim-link payment + change    leaves 4,5  root R2
//   transferSei  (root R2): alice SEI  -> bob + change                   leaves 6,7  root R3
//   claim        (root R2, i.e. an OLD root: race case R5): bob claims    leaves 8,9  root R4
//   reclaim      (root R2): alice reclaims the same payment (R1 loser)
//   unshieldUsdc (root R4): bob -> recipient, fee -> relayer             leaves 10,11
//   unshieldSei  (root R5): bob's SEI -> recipient                       leaves 12,13
//   shieldUsdcRefund: a deposit that is never approved (ragequit path)
import { keccak_256 } from "@noble/hashes/sha3.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import {
  buildJoinSplit, dummyInput, ownerPub, deriveTag, randomField,
  ASSET_NONE, ASSET_SEI, ASSET_USDC,
  type JoinSplitParams, type JoinSplitWitness, type Note, type SpendableNote, type ExtData,
} from "../../sdk/src/index.ts";

export const ZERO_ADDR = "0x0000000000000000000000000000000000000000";

export interface FlowConfig {
  pool: string;
  chainId: bigint;
  random: boolean; // true: fresh random keys/blindings/ciphertexts (smoke test); false: deterministic (vectors)
  sei: bigint; // SEI shielded (wei)
  seiToBob: bigint;
  usdc: bigint; // USDC shielded (6 decimals)
  usdcToLink: bigint;
  unshieldFee: bigint;
  usdcRefund: bigint;
  recipient: string; // unshield recipient
  relayer: string; // unshieldUsdc relayer (must be msg.sender)
}

export interface Step {
  name: string;
  kind: "shield" | "transact";
  params: JoinSplitParams;
  witness: JoinSplitWitness;
}

interface Account { spendKey: bigint; ownerPub: bigint }

/** 113-byte PLACEHOLDER ciphertext (real note encryption is Gate 5). */
function placeholder(label: string, random: boolean): Uint8Array {
  const out = new Uint8Array(113);
  if (random) crypto.getRandomValues(out);
  else {
    out.set(keccak_256(utf8ToBytes(label + "/a")), 1);
    out.set(keccak_256(utf8ToBytes(label + "/b")), 33);
    out.set(keccak_256(utf8ToBytes(label + "/c")), 65);
    out.set(keccak_256(utf8ToBytes(label + "/d")).slice(0, 16), 97);
  }
  out[0] = 1; // version byte
  return out;
}

export function poolFlow(cfg: FlowConfig): Record<string, Step> {
  const rnd = (label: string) => (cfg.random ? randomField() : deriveTag(`gate4/${label}`));
  const acct = (name: string): Account => {
    const spendKey = rnd(`account/${name}`);
    return { spendKey, ownerPub: ownerPub(spendKey) };
  };
  const alice = acct("alice");
  const bob = acct("bob");
  const link = acct("link");
  const note = (o: Account, amount: bigint, tokenId: bigint, tag: string): Note => ({
    tokenId, amount, ownerPub: o.ownerPub, blinding: rnd(`blinding/${tag}`),
  });
  const sp = (n: Note, o: Account, leafIndex: number): SpendableNote => ({ note: n, spendKey: o.spendKey, leafIndex });
  const ext = (label: string, recipient = ZERO_ADDR, relayer = ZERO_ADDR): ExtData => ({
    recipient, relayer,
    encryptedOutput0: placeholder(`${label}/0`, cfg.random),
    encryptedOutput1: placeholder(`${label}/1`, cfg.random),
  });
  const common = { chainId: cfg.chainId, pool: cfg.pool };

  const leaves: bigint[] = [];
  const steps: Record<string, Step> = {};
  const build = (name: string, kind: Step["kind"], p: Omit<JoinSplitParams, "leaves" | "chainId" | "pool">, tree = leaves) => {
    const params = { ...p, ...common, leaves: [...tree] } as JoinSplitParams;
    steps[name] = { name, kind, params, witness: buildJoinSplit(params) };
    return steps[name].witness;
  };
  const push = (w: JoinSplitWitness) => leaves.push(w.commitments[0], w.commitments[1]);
  const shieldOf = (name: string, tokenId: bigint, amount: bigint, out: Note) =>
    build(name, "shield", {
      tokenId, inputs: [dummyInput(tokenId), dummyInput(tokenId)],
      outputs: [out, note(alice, 0n, tokenId, `${name}-dummy`)],
      extAmount: amount, fee: 0n, publicAssetId: tokenId, extData: ext(name),
    });

  // Deposits (pending until approved).
  const aliceSei = note(alice, cfg.sei, ASSET_SEI, "alice-sei");
  const aliceUsdc = note(alice, cfg.usdc, ASSET_USDC, "alice-usdc");
  const wSei = shieldOf("shieldSei", ASSET_SEI, cfg.sei, aliceSei);
  const wUsdc = shieldOf("shieldUsdc", ASSET_USDC, cfg.usdc, aliceUsdc);
  shieldOf("shieldUsdcRefund", ASSET_USDC, cfg.usdcRefund, note(alice, cfg.usdcRefund, ASSET_USDC, "alice-refund"));
  push(wSei); // leaves 0,1
  push(wUsdc); // leaves 2,3

  // Private USDC transfer to a claim-link note.
  const payment = note(link, cfg.usdcToLink, ASSET_USDC, "payment");
  push(build("transferUsdc", "transact", {
    tokenId: ASSET_USDC, inputs: [sp(aliceUsdc, alice, 2), dummyInput(ASSET_USDC)],
    outputs: [payment, note(alice, cfg.usdc - cfg.usdcToLink, ASSET_USDC, "alice-usdc-change")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("transferUsdc"),
  }));
  const rootR2Leaves = [...leaves]; // 6 leaves

  // Private SEI transfer alice -> bob.
  const bobSei = note(bob, cfg.seiToBob, ASSET_SEI, "bob-sei");
  push(build("transferSei", "transact", {
    tokenId: ASSET_SEI, inputs: [sp(aliceSei, alice, 0), dummyInput(ASSET_SEI)],
    outputs: [bobSei, note(alice, cfg.sei - cfg.seiToBob, ASSET_SEI, "alice-sei-change")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("transferSei"),
  }));

  // Claim and reclaim both spend the payment note (leaf 4), proven against the OLD root R2.
  const bobUsdc = note(bob, cfg.usdcToLink, ASSET_USDC, "bob-usdc");
  push(build("claim", "transact", {
    tokenId: ASSET_USDC, inputs: [sp(payment, link, 4), dummyInput(ASSET_USDC)],
    outputs: [bobUsdc, note(bob, 0n, ASSET_USDC, "bob-claim-dummy")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("claim"),
  }, rootR2Leaves));
  build("reclaim", "transact", {
    tokenId: ASSET_USDC, inputs: [sp(payment, link, 4), dummyInput(ASSET_USDC)],
    outputs: [note(alice, cfg.usdcToLink, ASSET_USDC, "alice-reclaim"), note(alice, 0n, ASSET_USDC, "alice-reclaim-dummy")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("reclaim"),
  }, rootR2Leaves);

  // Unshield USDC with a relayer fee, then unshield bob's SEI (self-submitted).
  push(build("unshieldUsdc", "transact", {
    tokenId: ASSET_USDC, inputs: [sp(bobUsdc, bob, 8), dummyInput(ASSET_USDC)],
    outputs: [note(bob, 0n, ASSET_USDC, "bob-usdc-0"), note(bob, 0n, ASSET_USDC, "bob-usdc-1")],
    extAmount: -(cfg.usdcToLink - cfg.unshieldFee), fee: cfg.unshieldFee, publicAssetId: ASSET_USDC,
    extData: ext("unshieldUsdc", cfg.recipient, cfg.relayer),
  }));
  push(build("unshieldSei", "transact", {
    tokenId: ASSET_SEI, inputs: [sp(bobSei, bob, 6), dummyInput(ASSET_SEI)],
    outputs: [note(bob, 0n, ASSET_SEI, "bob-sei-0"), note(bob, 0n, ASSET_SEI, "bob-sei-1")],
    extAmount: -cfg.seiToBob, fee: 0n, publicAssetId: ASSET_SEI, extData: ext("unshieldSei", cfg.recipient),
  }));
  return steps;
}

export const STEP_ORDER = [
  "shieldSei", "shieldUsdc", "shieldUsdcRefund", "transferUsdc", "transferSei", "claim", "reclaim", "unshieldUsdc", "unshieldSei",
] as const;
