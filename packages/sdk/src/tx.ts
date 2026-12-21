// Building Batin transactions: coin selection, output encryption + mandatory self-check
// (Spec 8.2), witness construction and proof formatting. Proving is injected (Prover) so the
// SDK doesn't bundle snarkjs (GPL-3.0); @batin/e2e and @batin/relayer supply a snarkjs prover.
import { buildJoinSplit, dummyInput, randomField, type JoinSplitWitness, type SpendableNote } from "./joinsplit.ts";
import { noteCommitment, type Note } from "./poseidon.ts";
import { encryptNote, selfCheck, KIND_NOTE, KIND_LINK, type Plaintext } from "./noteenc.ts";
import { linkKeys, linkNote, type Link } from "./link.ts";
import { fromBE, hex0x } from "./bytes.ts";
import { ASSET_NONE } from "./constants.ts";
import type { AccountKeys, Address } from "./keys.ts";
import type { OwnedNote } from "./scan.ts";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/** snarkjs-shaped Groth16 prover: (circuit input) -> { proof, publicSignals }. */
export type Prover = (input: Record<string, unknown>) => Promise<{ proof: any; publicSignals: string[] }>;

export interface OutputSpec {
  amount: bigint;
  to: { kind: "address"; address: Address; blinding?: bigint } | { kind: "link"; link: Link };
}

export interface TxPlan {
  kind: "shield" | "transfer" | "unshield";
  tokenId: bigint;
  inputs: [SpendableNote, SpendableNote];
  outputs: [OutputSpec, OutputSpec];
  extAmount: bigint;
  fee: bigint;
  publicAssetId: bigint;
  recipient: string;
  relayer: string;
}

export interface BuiltTx {
  plan: TxPlan;
  witness: JoinSplitWitness;
  ciphertexts: [Uint8Array, Uint8Array];
  root: bigint;
}

export interface ProvedTx {
  kind: TxPlan["kind"];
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
export function buildTx(plan: TxPlan, me: AccountKeys, leaves: readonly bigint[], chainId: bigint, pool: string, depth?: number): BuiltTx {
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
    depth, leaves, tokenId: plan.tokenId, inputs: plan.inputs, outputs: [notes[0], notes[1]],
    extAmount: plan.extAmount, fee: plan.fee, publicAssetId: plan.publicAssetId, chainId, pool,
    extData: { recipient: plan.recipient, relayer: plan.relayer, encryptedOutput0: cts[0], encryptedOutput1: cts[1] },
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
  if (ps.length !== 11 || ps.some((x, i) => x !== b.witness.publicSignals[i])) throw new Error("prover public signals mismatch");
  const B = (x: string) => BigInt(x);
  return {
    kind: b.plan.kind,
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

export function planShield(me: AccountKeys, tokenId: bigint, amount: bigint): TxPlan {
  return planShieldTo(me, tokenId, amount, { ownerPub: me.ownerPub, viewPub: me.viewPub });
}

/**
 * Shield public funds straight into someone else's Batin address. The depositor pays the
 * public amount (extAmount) and proves the join-split; the real output note belongs to `to`
 * and only they can scan/spend it. The zero padding output stays with `me`, so the
 * transaction shape matches a self-shield. Used by the cross-chain solver to shield CCTP-minted
 * USDC on Base for a receiver who never signs there (CctpShieldWrapper carries this proof in
 * the CCTP hook data).
 */
export function planShieldTo(me: AccountKeys, tokenId: bigint, amount: bigint, to: Address, blinding?: bigint): TxPlan {
  if (amount <= 0n) throw new Error("shield amount must be positive");
  return {
    kind: "shield", tokenId, inputs: [dummyInput(tokenId), dummyInput(tokenId)],
    outputs: [{ amount, to: { kind: "address", address: to, blinding } }, { amount: 0n, to: self(me) }],
    extAmount: amount, fee: 0n, publicAssetId: tokenId, recipient: ZERO_ADDRESS, relayer: ZERO_ADDRESS,
  };
}

/** Private payment to an address or to a fresh claim link. `relayer` = sponsor address or zero. */
export function planPay(me: AccountKeys, notes: readonly OwnedNote[], tokenId: bigint, amount: bigint, to: OutputSpec["to"], relayer = ZERO_ADDRESS): TxPlan {
  const sel = selectNotes(notes, tokenId, amount);
  return {
    kind: "transfer", tokenId, inputs: inputsFor(sel, tokenId),
    outputs: [{ amount, to }, { amount: total(sel) - amount, to: self(me) }],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, recipient: ZERO_ADDRESS, relayer,
  };
}

/** Claim (recipient) or reclaim (sender): spends the link note into a note for `me`. */
export function planClaim(me: AccountKeys, link: Link, leafIndex: number, relayer = ZERO_ADDRESS): TxPlan {
  const k = linkKeys(link.linkSecret);
  return {
    kind: "transfer", tokenId: link.tokenId,
    inputs: [{ note: linkNote(link), spendKey: k.spendKey, leafIndex }, dummyInput(link.tokenId)],
    outputs: [{ amount: link.amount, to: self(me) }, { amount: 0n, to: self(me) }],
    extAmount: 0n, fee: 0n, publicAssetId: ASSET_NONE, recipient: ZERO_ADDRESS, relayer,
  };
}

/** Unshield `amount` to `recipient`; `fee` goes to `relayer` (must be msg.sender if non-zero). */
export function planUnshield(me: AccountKeys, notes: readonly OwnedNote[], tokenId: bigint, amount: bigint, recipient: string, fee = 0n, relayer = ZERO_ADDRESS): TxPlan {
  if (fee > 0n && relayer === ZERO_ADDRESS) throw new Error("a fee needs a relayer");
  const sel = selectNotes(notes, tokenId, amount + fee);
  return {
    kind: "unshield", tokenId, inputs: inputsFor(sel, tokenId),
    outputs: [{ amount: total(sel) - amount - fee, to: self(me) }, { amount: 0n, to: self(me) }],
    extAmount: -amount, fee, publicAssetId: tokenId, recipient, relayer,
  };
}
