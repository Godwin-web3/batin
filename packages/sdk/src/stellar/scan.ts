// Recovery / balance sync by view-key scan over Stellar pool events. Mirrors
// the EVM SDK scan.ts: rebuild the leaf list, trial-decrypt every ciphertext
// with viewKey, accept a note ONLY if recomputing its commitment gives the
// on-chain commitment. Same keys as EVM; only the note-AD binding differs
// (Stellar binding signals, noteenc.ts StellarBinding).
import { toBE } from "../bytes.ts";
import { MAX_ARCHIVE_EVENTS, MAX_CIPHERTEXT_BYTES, MAX_POOL_LEAVES, TREE_DEPTH } from "../constants.ts";
import type { AccountKeys } from "../keys.ts";
import { linkKeys } from "../link.ts";
import { fullTreeRoot } from "../merkle.ts";
import { decryptNoteStellar, plaintextToNote, KIND_LINK } from "../noteenc.ts";
import { noteCommitment, nullifier } from "../poseidon.ts";
import type { OwnedNote, PendingDeposit } from "../scan.ts";
import type { StellarPoolEvents } from "./events.ts";

export interface StellarScanResult {
  leaves: bigint[];
  root: bigint;
  notes: OwnedNote[];
  deposits: PendingDeposit[];
  balances: Record<string, bigint>; // tokenId -> unspent amount (7-dec units, excl. outgoing links)
  scanned: number;
}

export function scanStellarEvents(
  ev: StellarPoolEvents, keys: AccountKeys,
  binding: { chainSignal: bigint; poolSignal: bigint },
): StellarScanResult {
  // Bound untrusted (archive-sourced) events before allocating from them (H7).
  // B-04: validated totals may exceed one archive page; single archive
  // payloads stay capped in stellar-archive parsing.
  for (const c of ev.commitments) {
    if (!Number.isInteger(c.leafIndex) || c.leafIndex < 0 || c.leafIndex >= MAX_POOL_LEAVES)
      throw new Error(`leaf index ${c.leafIndex} out of bounds: refusing (archive bound)`);
    // Oversized ciphertext cannot be a legit note (113 bytes): skip that
    // candidate instead of failing every wallet's sync. Soroban source is
    // absent, so on-chain enforcement is unconfirmed (documented residual).
  }
  const leaves: bigint[] = [];
  // Ciphertext candidates per commitment (mirrors EVM scan.ts): a duplicate
  // commitment carrying garbage ciphertext must not hide the legitimate
  // note, so keep EVERY candidate and try them all — never last-write-wins
  // by commitment (Dave #7/#12).
  const encByCm = new Map<bigint, Uint8Array[]>();
  const addEnc = (cm: bigint, enc: Uint8Array) => {
    if (!enc.length) return;
    const list = encByCm.get(cm) ?? [];
    if (!list.some((e) => e.length === enc.length && e.every((b, i) => b === enc[i]))) list.push(enc);
    encByCm.set(cm, list);
  };
  for (const d of ev.deposits) { addEnc(d.c0, d.enc0); addEnc(d.c1, d.enc1); }
  const leafByIndex = new Map<number, bigint>();
  for (const c of ev.commitments) {
    const prior = leafByIndex.get(c.leafIndex);
    if (prior !== undefined && prior !== c.cm)
      throw new Error(`conflicting leaf ${c.leafIndex}: event source inconsistent`);
    leafByIndex.set(c.leafIndex, c.cm);
    if (c.enc.length <= MAX_CIPHERTEXT_BYTES) addEnc(c.cm, c.enc);
  }
  for (let i = 0; i < leafByIndex.size; i++) {
    const cm = leafByIndex.get(i);
    if (cm === undefined) throw new Error(`missing leaf ${i}: incomplete event range`);
    leaves.push(cm);
  }
  const spentSet = new Set(ev.nullifiers);
  const notes: OwnedNote[] = [];
  let scanned = 0;
  const tryOpen = (cm: bigint, enc: Uint8Array | undefined) => {
    if (!enc || enc.length === 0) return null;
    scanned++;
    const pt = decryptNoteStellar(enc, keys.viewKey,
      { chainSignal: binding.chainSignal, poolSignal: binding.poolSignal, cm });
    if (!pt) return null;
    if (noteCommitment(plaintextToNote(pt, keys.ownerPub)) !== cm) return null;
    return pt;
  };
  for (let i = 0; i < leaves.length; i++) {
    const cm = leaves[i];
    let pt = null; for (const enc of encByCm.get(cm) ?? []) { pt = tryOpen(cm, enc); if (pt) break; }
    if (!pt) continue;
    const isLink = pt.kind === KIND_LINK;
    const linkSecret = isLink ? toBE(pt.secret, 32) : undefined;
    const spendKey = isLink ? linkKeys(linkSecret!).spendKey : keys.spendKey;
    const note = plaintextToNote(pt, keys.ownerPub);
    const nf = nullifier(cm, BigInt(i), spendKey);
    notes.push({
      note, spendKey, leafIndex: i, commitment: cm, nullifier: nf,
      spent: spentSet.has(nf), kind: isLink ? "link" : "note", linkSecret,
    });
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
  return { leaves, root: fullTreeRoot(leaves, TREE_DEPTH), notes, deposits, balances, scanned };
}
