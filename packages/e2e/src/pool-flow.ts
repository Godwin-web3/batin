// Batin Gate 4: the end-to-end pool flow as a sequence of join-split witnesses, built against
// a model of the on-chain tree. Used by the Foundry vector generator (fixed keys, fixed pool
// address) and by the testnet smoke test (random keys, the deployed pool address).
//
// Leaf order depends on cfg.variableOutputs.
// Legacy (11-input pools, always insert both outputs):
//   approve([shieldSei, shieldUsdc]) -> leaves 0..3                      root R1
//   transferUsdc (root R1): alice USDC -> claim-link payment + change    leaves 4,5  root R2
//   transferSei  (root R2): alice SEI  -> bob + change                   leaves 6,7  root R3
//   claim        (root R2, i.e. an OLD root: race case R5): bob claims    leaves 8,9  root R4
//   reclaim      (root R2): alice reclaims the same payment (R1 loser)
//   unshieldUsdc (root R4): bob -> recipient, fee -> relayer             leaves 10,11
//   unshieldSei  (root R5): bob's SEI -> recipient                       leaves 12,13
//   shieldUsdcRefund: a deposit that is never approved (ragequit path)
// Variable (12-input pools, outputCount): shields insert 1 leaf each,
// transfers 2, claim 1 (exact sweep), exact unshields 0 via emergencyExit,
// and a partial unshield inserts its 1 change leaf:
//   approve([shieldSei, shieldUsdc]) -> leaves 0,1
//   transferUsdc -> leaves 2,3; transferSei -> leaves 4,5; claim -> leaf 6
//   unshieldUsdc (exit, 0 leaves); unshieldSei (exit, 0 leaves)
//   unshieldPartialUsdc: alice change -> recipient + change leaf 7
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
  /** 12-input pool semantics (outputCount). Default false = legacy deployed pools. */
  variableOutputs?: boolean;
  /** Merkle depth. Default: 27 for variableOutputs, 20 for legacy pools.
   *  Must match the proving artifacts (build/ vs legacy-depth20/). */
  depth?: number;
}

export interface Step {
  name: string;
  kind: "shield" | "transact" | "exit";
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

  const variable = cfg.variableOutputs ?? false;
  const depth = cfg.depth ?? (variable ? 27 : 20);
  const oc = (n: 0 | 1 | 2) => (variable ? n : undefined);
  const leaves: bigint[] = [];
  const steps: Record<string, Step> = {};
  const build = (name: string, kind: Step["kind"], p: Omit<JoinSplitParams, "leaves" | "chainId" | "pool">, tree = leaves) => {
    const params = { ...p, ...common, depth, leaves: [...tree] } as JoinSplitParams;
    steps[name] = { name, kind, params, witness: buildJoinSplit(params) };
    return steps[name].witness;
  };
  /** Insert the step's commitments into the model tree; returns first leaf index. */
  const push = (name: string) => {
    const w = steps[name].witness;
    const count = steps[name].params.outputCount ?? 2;
    const first = leaves.length;
    for (let i = 0; i < count; i++) leaves.push(w.commitments[i]);
    return first;
  };
  const shieldOf = (name: string, tokenId: bigint, amount: bigint, out: Note) =>
    build(name, "shield", {
      tokenId, inputs: [dummyInput(tokenId), dummyInput(tokenId)],
      outputs: [out, note(alice, 0n, tokenId, `${name}-dummy`)],
      extAmount: amount, fee: 0n, publicAssetId: tokenId, extData: ext(name), outputCount: oc(1),
    });

  // Deposits (pending until approved).
  const aliceSei = note(alice, cfg.sei, ASSET_SEI, "alice-sei");
  const aliceUsdc = note(alice, cfg.usdc, ASSET_USDC, "alice-usdc");
  shieldOf("shieldSei", ASSET_SEI, cfg.sei, aliceSei);
  shieldOf("shieldUsdc", ASSET_USDC, cfg.usdc, aliceUsdc);
  shieldOf("shieldUsdcRefund", ASSET_USDC, cfg.usdcRefund, note(alice, cfg.usdcRefund, ASSET_USDC, "alice-refund"));
  const seiLeaf = push("shieldSei");
  const usdcLeaf = push("shieldUsdc");

  // Private USDC transfer to a claim-link note.
  const payment = note(link, cfg.usdcToLink, ASSET_USDC, "payment");
  const aliceUsdcChange = note(alice, cfg.usdc - cfg.usdcToLink, ASSET_USDC, "alice-usdc-change");
  build("transferUsdc", "transact", {
    tokenId: ASSET_USDC, inputs: [sp(aliceUsdc, alice, usdcLeaf), dummyInput(ASSET_USDC)],
    outputs: [payment, aliceUsdcChange],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("transferUsdc"), outputCount: oc(2),
  });
  const paymentLeaf = push("transferUsdc");
  const aliceChangeLeaf = paymentLeaf + 1;
  const rootR2Leaves = [...leaves];

  // Private SEI transfer alice -> bob.
  const bobSei = note(bob, cfg.seiToBob, ASSET_SEI, "bob-sei");
  build("transferSei", "transact", {
    tokenId: ASSET_SEI, inputs: [sp(aliceSei, alice, seiLeaf), dummyInput(ASSET_SEI)],
    outputs: [bobSei, note(alice, cfg.sei - cfg.seiToBob, ASSET_SEI, "alice-sei-change")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("transferSei"), outputCount: oc(2),
  });
  const bobSeiLeaf = push("transferSei");

  // Claim and reclaim both spend the payment note, proven against the OLD root R2.
  const bobUsdc = note(bob, cfg.usdcToLink, ASSET_USDC, "bob-usdc");
  build("claim", "transact", {
    tokenId: ASSET_USDC, inputs: [sp(payment, link, paymentLeaf), dummyInput(ASSET_USDC)],
    outputs: [bobUsdc, note(bob, 0n, ASSET_USDC, "bob-claim-dummy")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("claim"), outputCount: oc(1),
  }, rootR2Leaves);
  const bobUsdcLeaf = push("claim");
  build("reclaim", "transact", {
    tokenId: ASSET_USDC, inputs: [sp(payment, link, paymentLeaf), dummyInput(ASSET_USDC)],
    outputs: [note(alice, cfg.usdcToLink, ASSET_USDC, "alice-reclaim"), note(alice, 0n, ASSET_USDC, "alice-reclaim-dummy")],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, extData: ext("reclaim"), outputCount: oc(1),
  }, rootR2Leaves);

  // Exact unshields: variable pools insert nothing (emergency exit); legacy
  // pools insert the two zero outputs through transact as before.
  const exitKind: Step["kind"] = variable ? "exit" : "transact";
  build("unshieldUsdc", exitKind, {
    tokenId: ASSET_USDC, inputs: [sp(bobUsdc, bob, bobUsdcLeaf), dummyInput(ASSET_USDC)],
    outputs: [note(bob, 0n, ASSET_USDC, "bob-usdc-0"), note(bob, 0n, ASSET_USDC, "bob-usdc-1")],
    extAmount: -(cfg.usdcToLink - cfg.unshieldFee), fee: cfg.unshieldFee, publicAssetId: ASSET_USDC,
    extData: ext("unshieldUsdc", cfg.recipient, cfg.relayer), outputCount: oc(0),
  });
  push("unshieldUsdc");
  build("unshieldSei", exitKind, {
    tokenId: ASSET_SEI, inputs: [sp(bobSei, bob, bobSeiLeaf), dummyInput(ASSET_SEI)],
    outputs: [note(bob, 0n, ASSET_SEI, "bob-sei-0"), note(bob, 0n, ASSET_SEI, "bob-sei-1")],
    extAmount: -cfg.seiToBob, fee: 0n, publicAssetId: ASSET_SEI, extData: ext("unshieldSei", cfg.recipient),
    outputCount: oc(0),
  });
  push("unshieldSei");

  if (variable) {
    // Partial unshield of alice's change: one change leaf inserted.
    const partial = (cfg.usdc - cfg.usdcToLink) / 3n;
    build("unshieldPartialUsdc", "transact", {
      tokenId: ASSET_USDC, inputs: [sp(aliceUsdcChange, alice, aliceChangeLeaf), dummyInput(ASSET_USDC)],
      outputs: [note(alice, cfg.usdc - cfg.usdcToLink - partial, ASSET_USDC, "alice-partial-change"),
        note(alice, 0n, ASSET_USDC, "alice-partial-dummy")],
      extAmount: -partial, fee: 0n, publicAssetId: ASSET_USDC,
      extData: ext("unshieldPartialUsdc", cfg.recipient), outputCount: 1,
    });
    push("unshieldPartialUsdc");
  }
  return steps;
}

export const STEP_ORDER = [
  "shieldSei", "shieldUsdc", "shieldUsdcRefund", "transferUsdc", "transferSei", "claim", "reclaim", "unshieldUsdc", "unshieldSei", "unshieldPartialUsdc",
] as const;
