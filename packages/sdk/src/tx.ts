// Building Batin transactions: coin selection, output encryption + mandatory self-check
// (Spec 8.2), witness construction and proof formatting. Proving is injected (Prover) so the
// SDK doesn't bundle snarkjs (GPL-3.0); @batin/e2e and @batin/relayer supply a snarkjs prover.
import { buildJoinSplit, dummyInput, randomField, type JoinSplitWitness, type SpendableNote } from "./joinsplit.ts";
import { noteCommitment, type Note } from "./poseidon.ts";
import { encryptNote, selfCheck, KIND_NOTE, KIND_LINK, type Plaintext } from "./noteenc.ts";
import { linkKeys, linkNote, type Link } from "./link.ts";
import { fromBE, hex0x } from "./bytes.ts";
import { ASSET_NATIVE, ASSET_NONE } from "./constants.ts";
import { isStablecoinAsset } from "./assets.ts";
import { validateAddress, type AccountKeys, type Address } from "./keys.ts";
import type { OwnedNote } from "./scan.ts";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** snarkjs-shaped Groth16 prover: (circuit input) -> { proof, publicSignals }. */
export type Prover = (input: Record<string, unknown>) => Promise<{ proof: any; publicSignals: string[] }>;

export interface OutputSpec {
  amount: bigint;
  to: { kind: "address"; address: Address; blinding?: bigint } | { kind: "link"; link: Link };
}

export interface TxPlan {
  kind: "shield" | "transfer" | "unshield" | "exit";
  tokenId: bigint;
  inputs: [SpendableNote, SpendableNote];
  outputs: [OutputSpec, OutputSpec];
  extAmount: bigint;
  fee: bigint;
  publicAssetId: bigint;
  recipient: string;
  relayer: string;
  /** Leaves inserted (0, 1 or 2) on 12-input-circuit pools. Undefined = legacy
   *  11-input pool, which always inserts both outputs. Count 0 (kind "exit")
   *  inserts nothing and must be submitted to emergencyExit(), not transact(). */
  outputCount?: 0 | 1 | 2;
}

/** Planner options for variable insertion (12-input-circuit pools only).
 *  variableOutputs: use outputCount at all; leave off for legacy pools.
 *  padOutputs (default true): private transfers/claims keep the uniform
 *  two-leaf shape even when the second output is zero padding, so an observer
 *  cannot tell an exact spend from one with change. Turning padding off saves
 *  a leaf per exact payment/claim and leaks exactly that shape bit; see
 *  docs/emergency-exit-variable-insertion.md. Shield/unshield/exit amounts are
 *  already public, so they never pad. */
export interface OutputCountOpts {
  variableOutputs?: boolean;
  padOutputs?: boolean;
}

export interface BuiltTx {
  plan: TxPlan;
  witness: JoinSplitWitness;
  ciphertexts: [Uint8Array, Uint8Array];
  root: bigint;
}

export interface ProvedTx {
  kind: TxPlan["kind"];
  /** Leaves inserted (0/1/2); undefined on legacy 11-input pools. */
  outputCount?: 0 | 1 | 2;
  proof: { a: [bigint, bigint]; b: [[bigint, bigint], [bigint, bigint]]; c: [bigint, bigint] };
  publicSignals: bigint[];
  nullifiers: [bigint, bigint];
  commitments: [bigint, bigint];
  extAmount: bigint;
  fee: bigint;
  publicAssetId: bigint;
  ext: { recipient: string; relayer: string; encryptedOutput0Hex: `0x${string}`; encryptedOutput1Hex: `0x${string}` };
  proveMs: number;
}

/** Encrypts every output, runs the Spec 8.2 self-check, then builds the witness. */
export function buildTx(plan: TxPlan, me: AccountKeys, leaves: readonly bigint[], chainId: bigint, pool: string, depth?: number, rootOverride?: bigint): BuiltTx {
  const notes: Note[] = [];
  const cts: Uint8Array[] = [];
  for (const o of plan.outputs) {
    let note: Note, pt: Plaintext, V: AccountKeys["viewPub"], owner: bigint, ownView: bigint | undefined;
    if (o.to.kind === "link") {
      const l = o.to.link;
      if (l.tokenId !== plan.tokenId || l.amount !== o.amount) throw new Error("link does not match output");
      note = linkNote(l);
      pt = { kind: KIND_LINK, tokenId: plan.tokenId, amount: o.amount, secret: fromBE(l.linkSecret) };
      V = me.viewPub; // link notes are encrypted to the SENDER (reclaim after recovery)
      owner = note.ownerPub;
      ownView = me.viewKey;
    } else {
      const blinding = o.to.blinding ?? randomField();
      validateAddress(o.to.address); // Dave #8: object-form addresses get string-form checks
      owner = o.to.address.ownerPub;
      V = o.to.address.viewPub;
      note = { tokenId: plan.tokenId, amount: o.amount, ownerPub: owner, blinding };
      pt = { kind: KIND_NOTE, tokenId: plan.tokenId, amount: o.amount, secret: blinding };
      ownView = owner === me.ownerPub ? me.viewKey : undefined;
    }
    const cm = noteCommitment(note);
    const bind = { chainId, pool, cm };
    const enc = encryptNote(pt, V, bind);
    selfCheck(enc, V, owner, bind, pt, ownView); // throws before anything is proven or sent
    notes.push(note);
    cts.push(enc.output);
  }
  const witness = buildJoinSplit({
    depth, outputCount: plan.outputCount, leaves, tokenId: plan.tokenId, inputs: plan.inputs, outputs: [notes[0], notes[1]],
    extAmount: plan.extAmount, fee: plan.fee, publicAssetId: plan.publicAssetId, chainId, pool,
    extData: { recipient: plan.recipient, relayer: plan.relayer, encryptedOutput0: cts[0], encryptedOutput1: cts[1] }, rootOverride,
  });
  if (witness.commitments[0] !== noteCommitment(notes[0]) || witness.commitments[1] !== noteCommitment(notes[1])) {
    throw new Error("commitment order mismatch");
  }
  return { plan, witness, ciphertexts: [cts[0], cts[1]], root: witness.publicSignals[0] };
}

export async function proveTx(b: BuiltTx, prover: Prover): Promise<ProvedTx> {
  const t0 = performance.now();
  const { proof, publicSignals } = await prover(b.witness.input);
  const proveMs = Math.round(performance.now() - t0);
  const ps = publicSignals.map(BigInt);
  if (ps.length !== b.witness.publicSignals.length || ps.some((x, i) => x !== b.witness.publicSignals[i])) {
    throw new Error("prover public signals mismatch");
  }
  const B = (x: string) => BigInt(x);
  return {
    kind: b.plan.kind,
    outputCount: b.plan.outputCount,
    proof: {
      a: [B(proof.pi_a[0]), B(proof.pi_a[1])],
      b: [[B(proof.pi_b[0][1]), B(proof.pi_b[0][0])], [B(proof.pi_b[1][1]), B(proof.pi_b[1][0])]],
      c: [B(proof.pi_c[0]), B(proof.pi_c[1])],
    },
    publicSignals: ps,
    nullifiers: b.witness.nullifiers,
    commitments: b.witness.commitments,
    extAmount: b.plan.extAmount,
    fee: b.plan.fee,
    publicAssetId: b.plan.publicAssetId,
    ext: { recipient: b.plan.recipient, relayer: b.plan.relayer, encryptedOutput0Hex: hex0x(b.ciphertexts[0]), encryptedOutput1Hex: hex0x(b.ciphertexts[1]) },
    proveMs,
  };
}

// ------------------------------------------------------------------ planners
const spendable = (n: OwnedNote): SpendableNote => ({ note: n.note, spendKey: n.spendKey, leafIndex: n.leafIndex });
const self = (me: AccountKeys): OutputSpec["to"] => ({ kind: "address", address: { ownerPub: me.ownerPub, viewPub: me.viewPub } });

/** Picks at most two unspent own notes of tokenId covering `need` (circuit has two inputs). */
export function selectNotes(notes: readonly OwnedNote[], tokenId: bigint, need: bigint): OwnedNote[] {
  const c = notes.filter((n) => !n.spent && n.kind === "note" && n.note.tokenId === tokenId && n.note.amount > 0n)
    .sort((a, b) => (a.note.amount > b.note.amount ? -1 : 1));
  for (const n of [...c].reverse()) if (n.note.amount >= need) return [n]; // smallest single note that covers
  if (c.length >= 2 && c[0].note.amount + c[1].note.amount >= need) return [c[0], c[1]];
  throw new Error("insufficient shielded balance in at most two notes (merge first)");
}

function inputsFor(sel: OwnedNote[], tokenId: bigint): [SpendableNote, SpendableNote] {
  return [spendable(sel[0]), sel[1] ? spendable(sel[1]) : dummyInput(tokenId)];
}
const total = (sel: OwnedNote[]) => sel.reduce((s, n) => s + n.note.amount, 0n);

/** Exact msg.value a pool.shield call must carry. The pool charges its
 *  anti-spam leafFeeWei on shield (approval inserts the leaves), reverting
 *  BadLeafFee on any other value: USDC shields send the fee alone (the amount
 *  is pulled with transferFrom), native-asset shields send
 *  amount + fee. Read leafFeeWei from the pool (leafFeeWei()) rather than
 *  hardcoding it; it is 0 on pools deployed without the fee. Call sites that
 *  sweep an escrow/vault forward this same value to sweep(). */
export function shieldValue(assetId: bigint, amount: bigint, leafFeeWei: bigint): bigint {
  if (amount <= 0n) throw new Error("shield amount must be positive");
  if (leafFeeWei < 0n) throw new Error("leaf fee cannot be negative");
  if (isStablecoinAsset(assetId)) return leafFeeWei;
  if (assetId === ASSET_NATIVE) return amount + leafFeeWei;
  throw new Error(`shield asset must be native (1) or a stablecoin (2 USDC, 3 USDG, 4 cNGN), got ${assetId}`);
}

export function planShield(me: AccountKeys, tokenId: bigint, amount: bigint, opts: OutputCountOpts = {}): TxPlan {
  return planShieldTo(me, tokenId, amount, { ownerPub: me.ownerPub, viewPub: me.viewPub }, undefined, opts);
}

/**
 * Shield public funds straight into someone else's Batin address. The depositor pays the
 * public amount (extAmount) and proves the join-split; the real output note belongs to `to`
 * and only they can scan/spend it. The zero padding output stays with `me`, so the
 * transaction shape matches a self-shield. Used by the cross-chain solver to shield CCTP-minted
 * USDC on Base for a receiver who never signs there (CctpShieldWrapper carries this proof in
 * the CCTP hook data).
 */
export function planShieldTo(
  me: AccountKeys, tokenId: bigint, amount: bigint, to: Address, blinding?: bigint, opts: OutputCountOpts = {},
): TxPlan {
  if (amount <= 0n) throw new Error("shield amount must be positive");
  return {
    kind: "shield", tokenId, inputs: [dummyInput(tokenId), dummyInput(tokenId)],
    outputs: [{ amount, to: { kind: "address", address: to, blinding } }, { amount: 0n, to: self(me) }],
    extAmount: amount, fee: 0n, publicAssetId: tokenId, recipient: ZERO_ADDRESS, relayer: ZERO_ADDRESS,
    // Shield amount is public: skipping the zero padding leaf leaks nothing new.
    outputCount: opts.variableOutputs ? 1 : undefined,
  };
}

/** Private payment to an address or to a fresh claim link. `relayer` = sponsor address or zero. */
export function planPay(
  me: AccountKeys, notes: readonly OwnedNote[], tokenId: bigint, amount: bigint, to: OutputSpec["to"],
  relayer = ZERO_ADDRESS, opts: OutputCountOpts = {},
): TxPlan {
  const sel = selectNotes(notes, tokenId, amount);
  const change = total(sel) - amount;
  return {
    kind: "transfer", tokenId, inputs: inputsFor(sel, tokenId),
    outputs: [{ amount, to }, { amount: change, to: self(me) }],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, recipient: ZERO_ADDRESS, relayer,
    // Exact spend (no change) can insert one leaf, but that shape tells an
    // observer the payment consumed the input note(s) exactly. Pad by default.
    outputCount: !opts.variableOutputs ? undefined : change > 0n || opts.padOutputs !== false ? 2 : 1,
  };
}

/** Claim (recipient) or reclaim (sender): spends the link note into a note for `me`. */
export function planClaim(
  me: AccountKeys, link: Link, leafIndex: number, relayer = ZERO_ADDRESS, opts: OutputCountOpts = {},
): TxPlan {
  const k = linkKeys(link.linkSecret);
  return {
    kind: "transfer", tokenId: link.tokenId,
    inputs: [{ note: linkNote(link), spendKey: k.spendKey, leafIndex }, dummyInput(link.tokenId)],
    outputs: [{ amount: link.amount, to: self(me) }, { amount: 0n, to: self(me) }],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, recipient: ZERO_ADDRESS, relayer,
    // A claim is always an exact sweep of the link note; one leaf would say so
    // on-chain. Pad by default, same as planPay.
    outputCount: !opts.variableOutputs ? undefined : opts.padOutputs === false ? 1 : 2,
  };
}

/** Unshield `amount` to `recipient`; `fee` goes to `relayer` (must be msg.sender if non-zero). */
export function planUnshield(
  me: AccountKeys, notes: readonly OwnedNote[], tokenId: bigint, amount: bigint, recipient: string,
  fee = 0n, relayer = ZERO_ADDRESS, opts: OutputCountOpts = {},
): TxPlan {
  if (fee > 0n && relayer === ZERO_ADDRESS) throw new Error("a fee needs a relayer");
  const sel = selectNotes(notes, tokenId, amount + fee);
  const change = total(sel) - amount - fee;
  // The unshield amount is public. With change, one leaf (the change note)
  // suffices; exact (no change) inserts nothing and routes to emergencyExit,
  // which also means no leaf fee. Change existence is the only new shape bit,
  // and the public amount already anchors most of that inference.
  const outputCount = !opts.variableOutputs ? undefined : change > 0n ? 1 : 0;
  return {
    kind: outputCount === 0 ? "exit" : "unshield", tokenId, inputs: inputsFor(sel, tokenId),
    outputs: [{ amount: change, to: self(me) }, { amount: 0n, to: self(me) }],
    extAmount: -amount, fee, publicAssetId: tokenId, recipient, relayer, outputCount,
  };
}

/**
 * Emergency exit: sweep up to two notes straight out of the pool, inserting no
 * leaves (outputCount 0). Works from a full tree. There is no change output,
 * so the exit amount is the selected notes' total minus the relayer fee;
 * exiting more than two notes means repeated exits. Only for 12-input pools.
 * Pass `selected` to exit specific notes instead of the two largest.
 */
export function planExit(
  me: AccountKeys, notes: readonly OwnedNote[], tokenId: bigint, recipient: string,
  fee = 0n, relayer = ZERO_ADDRESS, selected?: readonly OwnedNote[],
): TxPlan {
  if (fee > 0n && relayer === ZERO_ADDRESS) throw new Error("a fee needs a relayer");
  if (recipient === ZERO_ADDRESS) throw new Error("exit needs a recipient");
  const sel = selected
    ? [...selected]
    : notes.filter((n) => !n.spent && n.kind === "note" && n.note.tokenId === tokenId && n.note.amount > 0n)
        .sort((a, b) => (a.note.amount > b.note.amount ? -1 : 1)).slice(0, 2);
  if (sel.length === 0 || sel.length > 2) throw new Error("exit spends one or two notes");
  for (const n of sel) {
    if (n.spent || n.note.tokenId !== tokenId || n.note.amount <= 0n) throw new Error("exit note not spendable");
  }
  const amount = total(sel) - fee;
  if (amount <= 0n) throw new Error("exit fee eats the whole amount");
  return {
    kind: "exit", tokenId, inputs: inputsFor(sel, tokenId),
    outputs: [{ amount: 0n, to: self(me) }, { amount: 0n, to: self(me) }],
    extAmount: -amount, fee, publicAssetId: tokenId, recipient, relayer, outputCount: 0,
  };
}
