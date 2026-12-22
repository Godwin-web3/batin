// Builds witnesses for the Gate 3 join-split circuit (packages/circuits/circuits/joinsplit.circom)
// and the extDataHash binding, exactly as Spec v2.1 sections 5-6 define them.
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { FIELD, AMOUNT_BITS, MAINNET_TREE_DEPTH } from "./constants.ts";
import { noteCommitment, nullifier, ownerPub, assertField, assertAmount, type Note } from "./poseidon.ts";
import { buildLayers, computeZeros } from "./merkle.ts";

/** Default witness depth: the mainnet-candidate circuit, JoinSplit(27).
 *  Pass depth: LEGACY_TREE_DEPTH (20) explicitly for deployed testnet pools. */
export const LEVELS = MAINNET_TREE_DEPTH;

/** Uniform field element: 48 random bytes mod r (bias < 2^-128). */
export function randomField(): bigint {
  const b = new Uint8Array(48);
  crypto.getRandomValues(b);
  return BigInt("0x" + bytesToHex(b)) % FIELD;
}

/** Spec v2.1 section 6: extAmount as a field element. */
export function encodeExtAmount(x: bigint): bigint {
  const lim = 1n << AMOUNT_BITS;
  if (x <= -lim || x >= lim) throw new RangeError("extAmount out of range (-2^96, 2^96)");
  return x >= 0n ? x : FIELD + x;
}

function word(x: bigint): Uint8Array {
  return hexToBytes(x.toString(16).padStart(64, "0"));
}
function addr(a: string): bigint {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new TypeError(`bad address ${a}`);
  return BigInt(a);
}
function tail(b: Uint8Array): Uint8Array[] {
  const padded = new Uint8Array(Math.ceil(b.length / 32) * 32);
  padded.set(b);
  return [word(BigInt(b.length)), padded];
}

export interface ExtData {
  recipient: string; // 0x address, or zero address
  relayer: string;
  encryptedOutput0: Uint8Array;
  encryptedOutput1: Uint8Array;
}

/** uint256(keccak256(abi.encode(address recipient, address relayer, bytes enc0, bytes enc1))) mod r */
export function extDataHash(e: ExtData): bigint {
  const t0 = tail(e.encryptedOutput0);
  const t1 = tail(e.encryptedOutput1);
  const off0 = 4n * 32n;
  const off1 = off0 + 32n + BigInt(t0[1].length);
  const parts = [word(addr(e.recipient)), word(addr(e.relayer)), word(off0), word(off1), ...t0, ...t1];
  const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (buf.set(p, o), (o += p.length));
  return BigInt("0x" + bytesToHex(keccak_256(buf))) % FIELD;
}

export interface SpendableNote {
  note: Note;
  spendKey: bigint;
  leafIndex: number;
}

/** A zero-amount dummy input: fresh random key, never needs to be in the tree. */
export function dummyInput(tokenId: bigint): SpendableNote {
  const spendKey = randomField();
  return {
    spendKey,
    leafIndex: 0,
    note: { tokenId, amount: 0n, ownerPub: ownerPub(spendKey), blinding: randomField() },
  };
}

export interface JoinSplitParams {
  /** Merkle depth of the target pool. Default MAINNET_TREE_DEPTH (27);
   *  deployed testnet pools are LEGACY_TREE_DEPTH (20). Must match the
   *  pool contract's levels and the proving artifacts used. */
  depth?: number;
  /** Leaves the pool inserts for this tx: 0, 1 or 2 (12-input circuit pools).
   *  Outputs past the count must be zero-amount (circuit-enforced); inserted
   *  outputs may be zero padding. Count 0 is the emergency exit (both outputs
   *  zero, withdraw only, no leaves inserted). Omit ONLY for legacy 11-input
   *  pools (deployed depth-20 testnet pools), which always insert both. */
  outputCount?: 0 | 1 | 2;
  leaves: readonly bigint[]; // full current tree contents
  /** Root to prove against instead of the root of `leaves`. Only sound for
   *  dummy-input shields (inputs are zero-amount, so the circuit does not
   *  constrain their paths to the root): the caller reads currentRoot()
   *  from the pool and the pool itself rejects an unknown root on-chain, so
   *  a lying RPC can only make the shield revert, never redirect it. This
   *  lets a payer build a merchant shield locally without syncing the tree
   *  or trusting solver calldata (audit HIGH 6). Refused with real inputs. */
  rootOverride?: bigint;
  tokenId: bigint;
  inputs: [SpendableNote, SpendableNote];
  outputs: [Note, Note];
  extAmount: bigint;
  fee: bigint;
  publicAssetId: bigint;
  chainId: bigint;
  pool: string;
  extData: ExtData;
}

export const PUBLIC_INPUT_NAMES = [
  "root", "inputNullifier[0]", "inputNullifier[1]", "outputCommitment[0]", "outputCommitment[1]",
  "extAmount", "fee", "publicAssetId", "chainId", "pool", "extDataHash", "outputCount",
] as const;
/** Legacy 11-input circuit (deployed depth-20 pools): no outputCount signal. */
export const LEGACY_PUBLIC_INPUT_NAMES = PUBLIC_INPUT_NAMES.slice(0, 11);

export interface JoinSplitWitness {
  input: Record<string, unknown>; // circuit input JSON (decimal strings)
  publicSignals: bigint[]; // expected, in PUBLIC_INPUT_NAMES order
  nullifiers: [bigint, bigint];
  commitments: [bigint, bigint];
}

export function buildJoinSplit(p: JoinSplitParams): JoinSplitWitness {
  const depth = p.depth ?? LEVELS;
  if (p.rootOverride !== undefined && p.inputs.some((i) => i.note.amount !== 0n)) {
    throw new Error("rootOverride is only for dummy-input shields");
  }

  if (!Number.isInteger(depth) || depth < 1 || depth > 32) throw new RangeError("bad depth");
  // Anti-spam (circuit-enforced for depth-27 pools): a private transfer/claim
  // (publicAssetId = 0) must spend real value. Dummy-only spends would insert
  // two leaves for free. Shield (extAmount > 0, public asset) keeps dummy
  // inputs; unshield already needs real inputs by conservation.
  if (p.publicAssetId === 0n && p.inputs[0].note.amount + p.inputs[1].note.amount === 0n) {
    throw new Error("private transfer must spend a real note (dummy-only spend banned)");
  }
  // Shield is dummy-only (circuit-enforced): extAmount > 0 must not also
  // burn a real note. Shield callers (pool backing/pull, escrow sweep,
  // CCTP refund) account only for extAmount, so a mixed shield would put
  // the burned note's value in an unchecked output or lose it on refund.
  // Deposit and spend are two transactions. Unshield/exit (extAmount < 0)
  // and private transfer (extAmount = 0) keep real inputs.
  if (p.extAmount > 0n && p.inputs[0].note.amount + p.inputs[1].note.amount !== 0n) {
    throw new Error("shield must use dummy inputs only (extAmount > 0 with a real input note banned)");
  }
  if (p.outputCount !== undefined) {
    if (p.outputCount !== 0 && p.outputCount !== 1 && p.outputCount !== 2) {
      throw new RangeError("outputCount must be 0, 1 or 2");
    }
    // Mirror the circuit: a skipped output carrying value would be unspendable
    // (its leaf never enters the tree), so refuse to build it at all.
    for (let i = p.outputCount; i < 2; i++) {
      const out = p.outputs[i as 0 | 1];
      if (out.amount !== 0n) {
        throw new Error(`output ${i} is past outputCount ${p.outputCount} but has amount ${out.amount}`);
      }
    }
    if (p.outputCount === 0 && (p.publicAssetId === 0n || p.extAmount >= 0n)) {
      throw new Error("outputCount 0 is the emergency exit: public asset and extAmount < 0 required");
    }
  }
  const zeros = computeZeros(depth);
  const layers = buildLayers(p.leaves, depth);
  const root = p.rootOverride ?? (layers[depth].length ? layers[depth][0] : zeros[depth]);
  const path = (idx: number, real: boolean): bigint[] => {
    const els: bigint[] = [];
    for (let l = 0; l < depth; l++) {
      const sib = (idx >> l) ^ 1;
      els.push(real && sib < layers[l].length ? layers[l][sib] : zeros[l]);
    }
    return els;
  };
  for (const n of [...p.inputs.map((i) => i.note), ...p.outputs]) assertAmount(n.amount);
  assertAmount(p.fee, "fee");
  assertField(p.publicAssetId, "publicAssetId");

  const nfs = p.inputs.map((i) => nullifier(noteCommitment(i.note), BigInt(i.leafIndex), i.spendKey)) as [bigint, bigint];
  const cms = p.outputs.map(noteCommitment) as [bigint, bigint];
  const paths = p.inputs.map((i) => path(i.leafIndex, i.note.amount !== 0n));
  const s = (x: bigint | number) => x.toString();
  const edh = extDataHash(p.extData);
  const poolF = addr(p.pool);
  const ext = encodeExtAmount(p.extAmount);

  const input: Record<string, unknown> = {
    root: s(root),
    inputNullifier: nfs.map(s),
    outputCommitment: cms.map(s),
    extAmount: s(ext),
    fee: s(p.fee),
    publicAssetId: s(p.publicAssetId),
    chainId: s(p.chainId),
    pool: s(poolF),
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
  const publicSignals = [root, nfs[0], nfs[1], cms[0], cms[1], ext, p.fee, p.publicAssetId, p.chainId, poolF, edh];
  if (p.outputCount !== undefined) {
    input.outputCount = s(p.outputCount);
    publicSignals.push(BigInt(p.outputCount));
  }
  return {
    input,
    publicSignals,
    nullifiers: nfs,
    commitments: cms,
  };
}

