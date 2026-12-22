// Join-split witness builder + tx planners for the Stellar pool. Same
// LEGACY 11-input circuit/zkey/VK as the deployed EVM pools; only binding
// signals (chainId/pool/extDataHash public-input slots) get Stellar semantics
// (binding.ts). Variable insertion / emergency exit (outputCount, 12th public
// input) are NOT live here: the deployed Soroban pool verifies 11 signals and
// always inserts both outputs, so a full Stellar tree has no no-insertion
// exit yet. Parity needs a redeployed Soroban pool + 12-input verifier +
// approve/transact/emergencyExit entrypoints mirroring BatinPool, at the same
// time as its depth-27 redeploy. Until then this builder must keep emitting
// exactly 11 signals; see docs/emergency-exit-variable-insertion.md.
// Planner shapes mirror the EVM SDK (../tx.ts): recipient/relayer are Stellar
// strkeys or null (EVM: 0x address / ZERO_ADDRESS), amounts are 7-decimal SAC
// units. Proving is injected (../tx.ts Prover) so the SDK does not bundle
// snarkjs. Reuses dummyInput/randomField/encodeExtAmount (../joinsplit.ts),
// merkle (../merkle.ts), poseidon (../poseidon.ts), keys (../keys.ts).
import { fromBE } from "../bytes.ts";
import { ASSET_NONE, TREE_DEPTH } from "../constants.ts";
import { dummyInput, encodeExtAmount, randomField, type SpendableNote } from "../joinsplit.ts";
import { decodeAddress, validateAddress, type AccountKeys, type Address } from "../keys.ts";
import { linkKeys } from "../link.ts";
import { computeZeros, fullTreeRoot, merkleProof } from "../merkle.ts";
import {
  encryptNoteStellar, selfCheckStellar, KIND_LINK, KIND_NOTE, type Plaintext,
} from "../noteenc.ts";
import { assertAmount, assertField, noteCommitment, nullifier, type Note } from "../poseidon.ts";
import type { OwnedNote } from "../scan.ts";
import { stellarExtDataHash, type StellarExtData } from "./binding.ts";
import { stellarLinkNote, type StellarLink } from "./link.ts";

export { dummyInput, randomField };

/** Accept a `batin1...` string or an { ownerPub, viewPub } object. */
export function normalizeBatinAddress(a: string | Address): Address {
  if (typeof a === "string") return decodeAddress(a);
  if (a && typeof a.ownerPub === "bigint" && Array.isArray(a.viewPub)) return validateAddress(a); // Dave #8
  throw new TypeError("address must be a batin1... string or { ownerPub, viewPub }");
}

export interface StellarJoinSplitWitness {
  input: Record<string, unknown>; // circuit input JSON (decimal strings)
  publicSignals: bigint[]; // 11, PUBLIC_INPUT_NAMES order, Stellar signals in slots 8/9/10
  nullifiers: [bigint, bigint];
  commitments: [bigint, bigint];
  root: bigint;
  extDataHash: bigint;
}

export interface StellarJoinSplitParams {
  /** Pool depth. Default LEGACY_TREE_DEPTH (20, deployed Stellar testnet pool).
   *  Depth 27 needs a redeployed Soroban pool + depth-27 verifier. */
  depth?: number;
  leaves: readonly bigint[];
  tokenId: bigint;
  inputs: [SpendableNote, SpendableNote];
  outputs: [Note, Note];
  extAmount: bigint;
  fee: bigint;
  publicAssetId: bigint;
  chainSignal: bigint;
  poolSignal: bigint;
  extData: StellarExtData;
  rootOverride?: bigint;
}

export function buildStellarJoinSplit(p: StellarJoinSplitParams): StellarJoinSplitWitness {
  const depth = p.depth ?? TREE_DEPTH;
  if (p.publicAssetId === 0n && p.inputs[0].note.amount + p.inputs[1].note.amount === 0n) {
    throw new Error("private transfer must spend a real note (dummy-only spend banned)");
  }
  // Shield is dummy-only (circuit-enforced in JoinSplit): extAmount > 0
  // must not also burn a real note; shield callers account only for
  // extAmount. Mirrors buildJoinSplit in ../joinsplit.ts.
  if (p.extAmount > 0n && p.inputs[0].note.amount + p.inputs[1].note.amount !== 0n) {
    throw new Error("shield must use dummy inputs only (extAmount > 0 with a real input note banned)");
  }
  const root = p.rootOverride ?? fullTreeRoot(p.leaves, depth);
  const zeros = computeZeros(depth);
  for (const n of [...p.inputs.map((i) => i.note), ...p.outputs]) assertAmount(n.amount);
  assertAmount(p.fee, "fee");
  assertField(p.publicAssetId, "publicAssetId");
  assertField(p.chainSignal, "chainSignal");
  assertField(p.poolSignal, "poolSignal");
  const inSum = p.inputs.reduce((s, i) => s + i.note.amount, 0n);
  const outSum = p.outputs.reduce((s, o) => s + o.amount, 0n);
  if (inSum + p.extAmount !== outSum + p.fee) {
    throw new Error(`balance mismatch: in ${inSum} + ext ${p.extAmount} != out ${outSum} + fee ${p.fee}`);
  }
  for (const i of p.inputs) if (i.note.tokenId !== p.tokenId) throw new Error("input tokenId mismatch");
  for (const o of p.outputs) if (o.tokenId !== p.tokenId) throw new Error("output tokenId mismatch");
  const nfs = p.inputs.map((i) => nullifier(noteCommitment(i.note), BigInt(i.leafIndex), i.spendKey)) as [bigint, bigint];
  const cms = p.outputs.map(noteCommitment) as [bigint, bigint];
  const paths = p.inputs.map((i) =>
    i.note.amount === 0n ? zeros.slice(0, depth) : merkleProof(p.leaves, i.leafIndex, depth).pathElements);
  const s = (x: bigint | number): string => x.toString();
  const edh = stellarExtDataHash(p.extData);
  const ext = encodeExtAmount(p.extAmount);
  const input = {
    root: s(root),
    inputNullifier: nfs.map(s),
    outputCommitment: cms.map(s),
    extAmount: s(ext),
    fee: s(p.fee),
    publicAssetId: s(p.publicAssetId),
    chainId: s(p.chainSignal),
    pool: s(p.poolSignal),
    extDataHash: s(edh),
    tokenId: s(p.tokenId),
    inAmount: p.inputs.map((i) => s(i.note.amount)),
    inSpendKey: p.inputs.map((i) => s(i.spendKey)),
    inBlinding: p.inputs.map((i) => s(i.note.blinding)),
    inLeafIndex: p.inputs.map((i) => s(i.leafIndex)),
    inPathElements: paths.map((x) => x.map(s)),
    outAmount: p.outputs.map((o) => s(o.amount)),
    outOwnerPub: p.outputs.map((o) => s(o.ownerPub)),
    outBlinding: p.outputs.map((o) => s(o.blinding)),
  };
  return {
    input,
    publicSignals: [root, nfs[0], nfs[1], cms[0], cms[1], ext, p.fee,
      p.publicAssetId, p.chainSignal, p.poolSignal, edh],
    nullifiers: nfs, commitments: cms, root, extDataHash: edh,
  };
}

export type StellarOutputSpec = {
  amount: bigint;
  to: { kind: "address"; address: Address } | { kind: "link"; link: StellarLink };
};

export interface StellarTxPlan {
  kind: "shield" | "transfer" | "unshield";
  tokenId: bigint;
  inputs: [SpendableNote, SpendableNote];
  outputs: [StellarOutputSpec, StellarOutputSpec];
  extAmount: bigint;
  fee: bigint;
  publicAssetId: bigint;
  recipient: string | null;
  relayer: string | null;
  rootOverride?: bigint;
}

export interface StellarBuiltTx {
  plan: StellarTxPlan;
  witness: StellarJoinSplitWitness;
  ciphertexts: [Uint8Array, Uint8Array];
  outputNotes: [Note, Note];
  extData: StellarExtData;
  root: bigint;
}

/** Encrypt outputs (mandatory self-check) then build the witness. */
export function buildStellarTx(
  plan: StellarTxPlan, me: AccountKeys, leaves: readonly bigint[],
  binding: { chainSignal: bigint; poolSignal: bigint },
): StellarBuiltTx {
  const notes: Note[] = [];
  const cts: Uint8Array[] = [];
  for (const o of plan.outputs) {
    let note: Note, pt: Plaintext, V: AccountKeys["viewPub"], owner: bigint, ownView: bigint | undefined;
    if (o.to.kind === "link") {
      const l = o.to.link;
      if (l.tokenId !== plan.tokenId || l.amount !== o.amount) throw new Error("link does not match output");
      note = stellarLinkNote(l);
      pt = { kind: KIND_LINK, tokenId: plan.tokenId, amount: o.amount, secret: fromBE(l.linkSecret) };
      V = me.viewPub; // link notes encrypt to the SENDER (reclaim after recovery)
      owner = note.ownerPub;
      ownView = me.viewKey;
    } else {
      const addr = normalizeBatinAddress(o.to.address);
      const blinding = randomField();
      owner = addr.ownerPub;
      V = addr.viewPub;
      note = { tokenId: plan.tokenId, amount: o.amount, ownerPub: owner, blinding };
      pt = { kind: KIND_NOTE, tokenId: plan.tokenId, amount: o.amount, secret: blinding };
      ownView = owner === me.ownerPub ? me.viewKey : undefined;
    }
    const cm = noteCommitment(note);
    const bind = { chainSignal: binding.chainSignal, poolSignal: binding.poolSignal, cm };
    const enc = encryptNoteStellar(pt, V, bind);
    selfCheckStellar(enc, V, owner, bind, pt, ownView); // throws before anything is proven/sent
    notes.push(note);
    cts.push(enc.output);
  }
  const extData: StellarExtData = {
    recipient: plan.recipient ?? null,
    relayer: plan.relayer ?? null,
    encryptedOutput0: cts[0],
    encryptedOutput1: cts[1],
  };
  const witness = buildStellarJoinSplit({
    leaves, tokenId: plan.tokenId, inputs: plan.inputs,
    outputs: [notes[0], notes[1]],
    extAmount: plan.extAmount, fee: plan.fee ?? 0n, publicAssetId: plan.publicAssetId,
    chainSignal: binding.chainSignal, poolSignal: binding.poolSignal, extData,
    rootOverride: plan.rootOverride,
  });
  return {
    plan, witness, ciphertexts: [cts[0], cts[1]],
    outputNotes: [notes[0], notes[1]], extData, root: witness.root,
  };
}

/** snarkjs proof -> Soroban bytes: a 64B be(X)||be(Y),
 *  b 128B be(X.c1)||be(X.c0)||be(Y.c1)||be(Y.c0), c 64B (phase-1 proven). */
export function stellarProofToSorobanBytes(proof: {
  pi_a: unknown[]; pi_b: unknown[][]; pi_c: unknown[];
}): { proofA: Uint8Array; proofB: Uint8Array; proofC: Uint8Array } {
  const word = (x: unknown): Uint8Array => {
    const hex = BigInt(x as string).toString(16).padStart(64, "0");
    return Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  };
  const cat = (...parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  return {
    proofA: cat(word(proof.pi_a[0]), word(proof.pi_a[1])),
    proofB: cat(word(proof.pi_b[0][1]), word(proof.pi_b[0][0]), word(proof.pi_b[1][1]), word(proof.pi_b[1][0])),
    proofC: cat(word(proof.pi_c[0]), word(proof.pi_c[1])),
  };
}

export interface StellarProvedTx {
  proofA: Uint8Array;
  proofB: Uint8Array;
  proofC: Uint8Array;
  publicSignals: bigint[];
  proveMs: number;
}

/** Prove a buildStellarTx() result with the injected prover; signals must match exactly.
 *  The prover may carry a `verify(proof, publicSignals)` hook (snarkjs VK check). */
export async function proveStellarTx(
  built: StellarBuiltTx,
  prover: ((input: Record<string, unknown>) => Promise<{ proof: never; publicSignals: string[] }>) & {
    verify?: (proof: never, publicSignals: bigint[]) => Promise<boolean>;
  },
): Promise<StellarProvedTx> {
  const t0 = performance.now();
  const { proof, publicSignals } = await prover(built.witness.input);
  const ps = publicSignals.map(BigInt);
  if (ps.length !== 11 || ps.some((x, i) => x !== built.witness.publicSignals[i])) {
    throw new Error("prover public signals mismatch");
  }
  if (prover.verify && !(await prover.verify(proof, ps))) {
    throw new Error("local VK verification failed — refusing to submit");
  }
  return {
    publicSignals: ps, proveMs: Math.round(performance.now() - t0),
    ...stellarProofToSorobanBytes(proof as { pi_a: unknown[]; pi_b: unknown[][]; pi_c: unknown[] }),
  };
}

// ------------------------------------------------------------------ planners
const spendable = (n: OwnedNote): SpendableNote => ({ note: n.note, spendKey: n.spendKey, leafIndex: n.leafIndex });
const self = (me: AccountKeys): StellarOutputSpec["to"] =>
  ({ kind: "address", address: { ownerPub: me.ownerPub, viewPub: me.viewPub } });

/** Picks at most two unspent own notes of tokenId covering `need` (circuit has two inputs). */
export function selectStellarNotes(
  notes: readonly OwnedNote[], tokenId: bigint, need: bigint,
): OwnedNote[] {
  const c = notes
    .filter((n) => !n.spent && n.kind === "note" && n.note.tokenId === tokenId && n.note.amount > 0n)
    .sort((a, b) => (a.note.amount > b.note.amount ? -1 : 1));
  for (const n of [...c].reverse()) if (n.note.amount >= need) return [n];
  if (c.length >= 2 && c[0].note.amount + c[1].note.amount >= need) return [c[0], c[1]];
  throw new Error("insufficient shielded balance in at most two notes (merge first)");
}

const inputsFor = (sel: OwnedNote[], tokenId: bigint): [SpendableNote, SpendableNote] =>
  [spendable(sel[0]), sel[1] ? spendable(sel[1]) : dummyInput(tokenId)];
const total = (sel: OwnedNote[]): bigint => sel.reduce((s, n) => s + n.note.amount, 0n);

/** Shield public SAC funds into own private note (+ zero padding note).
 *  Lands PENDING; spendable only after ASP approval inserts it. */
export function planStellarShield(me: AccountKeys, tokenId: bigint, amount: bigint): StellarTxPlan {
  return planStellarShieldTo(me, tokenId, amount, { ownerPub: me.ownerPub, viewPub: me.viewPub });
}

/** Shield straight into someone else's Batin address (they never sign). */
export function planStellarShieldTo(
  me: AccountKeys, tokenId: bigint, amount: bigint, to: string | Address,
): StellarTxPlan {
  if (amount <= 0n) throw new Error("shield amount must be positive");
  return {
    kind: "shield", tokenId,
    inputs: [dummyInput(tokenId), dummyInput(tokenId)],
    outputs: [{ amount, to: { kind: "address", address: normalizeBatinAddress(to) } },
              { amount: 0n, to: self(me) }],
    extAmount: amount, fee: 0n, publicAssetId: tokenId, recipient: null, relayer: null,
  };
}

/** Shield public funds straight into a claim link (no prior private balance
 *  needed). Claimable after ASP approval. */
export function planStellarShieldToLink(me: AccountKeys, link: StellarLink): StellarTxPlan {
  return {
    kind: "shield", tokenId: link.tokenId,
    inputs: [dummyInput(link.tokenId), dummyInput(link.tokenId)],
    outputs: [{ amount: link.amount, to: { kind: "link", link } },
              { amount: 0n, to: self(me) }],
    extAmount: link.amount, fee: 0n, publicAssetId: link.tokenId, recipient: null, relayer: null,
  };
}

/** Private payment to an address or a fresh claim link, from scanned notes. */
export function planStellarPay(
  me: AccountKeys, notes: readonly OwnedNote[], tokenId: bigint, amount: bigint,
  to: StellarOutputSpec["to"], relayer: string | null = null,
): StellarTxPlan {
  if (amount <= 0n) throw new Error("pay amount must be positive");
  const sel = selectStellarNotes(notes, tokenId, amount);
  return {
    kind: "transfer", tokenId, inputs: inputsFor(sel, tokenId),
    outputs: [{ amount, to }, { amount: total(sel) - amount, to: self(me) }],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, recipient: null, relayer,
  };
}

/** Claim (recipient) or reclaim (sender): spend the link note into own note. */
export function planStellarClaim(
  me: AccountKeys, link: StellarLink, leafIndex: number, relayer: string | null = null,
): StellarTxPlan {
  const { spendKey } = linkKeys(link.linkSecret);
  return {
    kind: "transfer", tokenId: link.tokenId,
    inputs: [{ note: stellarLinkNote(link), spendKey, leafIndex }, dummyInput(link.tokenId)],
    outputs: [{ amount: link.amount, to: self(me) }, { amount: 0n, to: self(me) }],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, recipient: null, relayer,
  };
}

/** Unshield `amount` to a Stellar recipient strkey. Optional `fee` (same
 *  asset, on top of payout) goes to `relayer`, who must authorize the call. */
export function planStellarUnshield(
  me: AccountKeys, notes: readonly OwnedNote[], tokenId: bigint, amount: bigint,
  recipient: string, fee: bigint = 0n, relayer: string | null = null,
): StellarTxPlan {
  if (amount <= 0n) throw new Error("unshield amount must be positive");
  if (!recipient) throw new Error("unshield needs a recipient strkey");
  if (fee > 0n && !relayer) throw new Error("a fee needs a relayer");
  const sel = selectStellarNotes(notes, tokenId, amount + fee);
  return {
    kind: "unshield", tokenId, inputs: inputsFor(sel, tokenId),
    outputs: [{ amount: total(sel) - amount - fee, to: self(me) }, { amount: 0n, to: self(me) }],
    extAmount: -amount, fee, publicAssetId: tokenId, recipient, relayer,
  };
}
