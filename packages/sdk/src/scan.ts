// Recovery by view-key scan (Spec v2.1 section 8.1, "Scanning"): rebuild the tree from pool events,
// trial-decrypt every ciphertext with viewKey, and accept a note ONLY if recomputing its
// commitment with our own ownerPub (or the link's) gives the on-chain commitment.
import { decryptNote, plaintextToNote, KIND_LINK, type Binding } from "./noteenc.ts";
import { noteCommitment, nullifier, type Note } from "./poseidon.ts";
import { linkKeys } from "./link.ts";
import { toBE } from "./bytes.ts";
import type { AccountKeys } from "./keys.ts";

export interface PoolEvents {
  deposits: { id: bigint; depositor: string; assetId: bigint; amount: bigint; c0: bigint; c1: bigint; enc0: Uint8Array; enc1: Uint8Array }[];
  approved: { id: bigint; firstLeafIndex: bigint }[];
  refunded: { id: bigint }[];
  commitments: { cm: bigint; leafIndex: number; enc: Uint8Array; block?: bigint }[];
  nullifiers: bigint[];
}

export interface OwnedNote {
  note: Note;
  spendKey: bigint;
  leafIndex: number;
  commitment: bigint;
  nullifier: bigint;
  spent: boolean;
  kind: "note" | "link"; // "link": an outgoing claim link we created (reclaimable while unspent)
  linkSecret?: Uint8Array;
}

export interface PendingDeposit {
  id: bigint;
  depositor: string;
  assetId: bigint;
  amount: bigint;
  state: "pending" | "approved" | "refunded";
  mine: boolean; // decrypts to our key
}

export interface ScanResult {
  leaves: bigint[];
  notes: OwnedNote[];
  deposits: PendingDeposit[];
  balances: Record<string, bigint>; // tokenId -> unspent amount (excluding outgoing links)
  scanned: number;
}

export function scanEvents(ev: PoolEvents, keys: AccountKeys, chainId: bigint, pool: string, fromLeafIndex = 0, toLeafIndex = Infinity): ScanResult {
  const leaves: bigint[] = [];
  const encByCm = new Map<bigint, Uint8Array>();
  for (const d of ev.deposits) {
    encByCm.set(d.c0, d.enc0);
    encByCm.set(d.c1, d.enc1);
  }
  for (const c of ev.commitments) {
    leaves[c.leafIndex] = c.cm;
    if (c.enc.length) encByCm.set(c.cm, c.enc);
  }
  for (let i = 0; i < leaves.length; i++) if (leaves[i] === undefined) throw new Error(`missing leaf ${i}: incomplete event range`);
  const spentSet = new Set(ev.nullifiers);
  const notes: OwnedNote[] = [];
  let scanned = 0;
  const tryOpen = (cm: bigint, enc: Uint8Array | undefined) => {
    if (!enc) return null;
    scanned++;
    const bind: Binding = { chainId, pool, cm };
    const pt = decryptNote(enc, keys.viewKey, bind);
    if (!pt) return null;
    const note = plaintextToNote(pt, keys.ownerPub);
    if (noteCommitment(note) !== cm) return null; // decrypts but isn't ours / is malformed: ignore
    return pt;
  };
  for (let i = Math.max(0, fromLeafIndex); i < Math.min(leaves.length, toLeafIndex); i++) {
    const cm = leaves[i];
    const pt = tryOpen(cm, encByCm.get(cm));
    if (!pt) continue;
    const isLink = pt.kind === KIND_LINK;
    const linkSecret = isLink ? toBE(pt.secret, 32) : undefined;
    const spendKey = isLink ? linkKeys(linkSecret!).spendKey : keys.spendKey;
    const note = plaintextToNote(pt, keys.ownerPub);
    const nf = nullifier(cm, BigInt(i), spendKey);
    notes.push({ note, spendKey, leafIndex: i, commitment: cm, nullifier: nf, spent: spentSet.has(nf), kind: isLink ? "link" : "note", linkSecret });
  }
  const approvedIds = new Set(ev.approved.map((a) => a.id));
  const refundedIds = new Set(ev.refunded.map((a) => a.id));
  const deposits: PendingDeposit[] = ev.deposits.map((d) => ({
    id: d.id, depositor: d.depositor, assetId: d.assetId, amount: d.amount,
    state: approvedIds.has(d.id) ? "approved" : refundedIds.has(d.id) ? "refunded" : "pending",
    mine: tryOpen(d.c0, d.enc0) !== null || tryOpen(d.c1, d.enc1) !== null,
  }));
  const balances: Record<string, bigint> = {};
  for (const n of notes) {
    if (n.spent || n.kind !== "note") continue;
    const k = n.note.tokenId.toString();
    balances[k] = (balances[k] ?? 0n) + n.note.amount;
  }
  return { leaves, notes, deposits, balances, scanned };
}

/** Finds a claim link's leaf by its commitment (the recipient has no view key for it). */
export function findLeaf(leaves: readonly bigint[], cm: bigint): number {
  return leaves.indexOf(cm);
}
