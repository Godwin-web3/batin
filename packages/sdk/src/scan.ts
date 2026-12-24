// Recovery by view-key scan (Spec v2.1 section 8.1, "Scanning"): rebuild the tree from pool events,
// trial-decrypt every ciphertext with viewKey, and accept a note ONLY if recomputing its
// commitment with our own ownerPub (or the link's) gives the on-chain commitment.
//
// Speed: decrypt results are memoised in memory per (chain, pool, viewKey
// hash, owner, cm, ciphertext hash), so repeat syncs only trial-decrypt NEW
// leaves. The viewKey hash in the key is load-bearing (Dave #1): ownerPub is
// PUBLIC, so keying by owner alone let a second wallet in the same process
// (server/relayer/multi-account app) read the first wallet's cached
// plaintexts — link secrets included — with the wrong viewKey, and a cached
// negative hid the victim's notes from their own scan. Negative results are
// therefore only ever served back to the same viewKey. The memo never leaves
// the device and holds no more than the notes the scan itself returns. A view-tag
// scheme (cheap tag per note, decrypt only matches) is the mainnet design in
// docs/scan-speed.md; it needs a ciphertext-format change, so it is not
// retrofitted onto live testnet notes.
import { decryptNote, plaintextToNote, KIND_LINK, type Binding, type Plaintext } from "./noteenc.ts";
import { noteCommitment, nullifier, type Note } from "./poseidon.ts";
import { linkKeys } from "./link.ts";
import { toBE, utf8ToBytes } from "./bytes.ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { AccountKeys } from "./keys.ts";
import { MAX_ARCHIVE_EVENTS, MAX_CIPHERTEXT_BYTES, MAX_POOL_LEAVES } from "./constants.ts";

export interface PoolEvents {
  deposits: { id: bigint; depositor: string; assetId: bigint; amount: bigint; c0: bigint; c1: bigint; enc0: Uint8Array; enc1: Uint8Array; outputCount?: bigint; block?: bigint; instant?: boolean }[];
  /** DepositOutputCount events seen before their DepositPending (chunking); merged by fetch. */
  depositOutputCounts?: Map<bigint, bigint>;
  approved: { id: bigint; firstLeafIndex: bigint; block?: bigint }[];
  refunded: { id: bigint; block?: bigint }[];
  commitments: { cm: bigint; leafIndex: number; enc: Uint8Array; block?: bigint }[];
  nullifiers: bigint[];
  /** Block each nullifier was seen at, when the source knows it (RPC fetch /
   *  archive log). Lets cache merge treat RPC as authoritative on overlap:
   *  a cached nullifier inside the re-read window that RPC does not report
   *  is dropped instead of union-merged forever (audit H7). */
  nullifierBlocks?: Map<bigint, bigint>;
  /** EscrowShield Swept events from the receiver's own escrow(s). Blinding is
   *  public sweep calldata re-emitted in Swept, so a swept note is
   *  reconstructable even if the sweeper supplied garbage ciphertext
   *  (Dave #11): accepted only if the recomputed commitment (with our
   *  ownerPub) equals the leaf, exactly like a decrypted note. */
  escrowSweeps?: { leafIndex: number; assetId: bigint; amount: bigint; blinding: bigint }[];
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
  scanned: number; // actual trial decryptions this call (memo hits excluded)
}

const openMemo = new Map<string, Plaintext | null>();

/** Drop every memoised decryption (plaintexts, link secrets included).
 *  Call on wallet lock/forget: the memo is keyed by view-key hash so it
 *  cannot leak across wallets, but a locked wallet should not keep its
 *  plaintexts resident in a long-lived page/process (audit H7/medium). */
export function clearScanMemo(): void {
  openMemo.clear();
}

/** Bound an untrusted event set before allocating leaf arrays from it. */
export function assertPoolEventsBounded(ev: PoolEvents, opts: { untrustedPage?: boolean } = {}): void {
  const total = ev.deposits.length + ev.approved.length + ev.refunded.length
    + ev.commitments.length + ev.nullifiers.length;
  // Duke B-04: only a single untrusted page/payload is hard-capped. A total
  // history assembled from bounded RPC/archive pages may exceed the cap.
  if (opts.untrustedPage && total > MAX_ARCHIVE_EVENTS)
    throw new Error(`event page too large (${total} > ${MAX_ARCHIVE_EVENTS}): refusing (archive bound)`);
  for (const c of ev.commitments) {
    if (!Number.isInteger(c.leafIndex) || c.leafIndex < 0 || c.leafIndex >= MAX_POOL_LEAVES)
      throw new Error(`leaf index ${c.leafIndex} out of bounds: refusing (archive bound)`);
    if (c.enc.length > MAX_CIPHERTEXT_BYTES)
      throw new Error("ciphertext too large: refusing (archive bound)");
  }
  for (const d of ev.deposits)
    if (d.enc0.length > MAX_CIPHERTEXT_BYTES || d.enc1.length > MAX_CIPHERTEXT_BYTES)
      throw new Error("ciphertext too large: refusing (archive bound)");
}

function* scanGen(
  ev: PoolEvents, keys: AccountKeys, chainId: bigint, pool: string,
  fromLeafIndex: number, toLeafIndex: number,
): Generator<{ done: number; total: number }, ScanResult> {
  assertPoolEventsBounded(ev);
  const leaves: bigint[] = [];
  // Ciphertext candidates per commitment: a duplicate commitment carrying
  // garbage ciphertext must not hide the legitimate note, so keep EVERY
  // candidate and try them all (never last-write-wins by commitment).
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
    addEnc(c.cm, c.enc);
  }
  // Contiguity proven from distinct count before allocating: a sparse
  // poisoned leafIndex cannot force a huge array (B-04/H7).
  for (let i = 0; i < leafByIndex.size; i++) {
    const cm = leafByIndex.get(i);
    if (cm === undefined) throw new Error(`missing leaf ${i}: incomplete event range`);
    leaves.push(cm);
  }
  const spentSet = new Set(ev.nullifiers);
  const sweepByLeaf = new Map((ev.escrowSweeps ?? []).map((x) => [x.leafIndex, x]));
  const notes: OwnedNote[] = [];
  let scanned = 0;
  // Domain-separated hash of the viewKey: the memo is scoped to the exact
  // key that produced each plaintext, never shared across wallets.
  const viewKeyHash = bytesToHex(sha256(utf8ToBytes("batin/scan-memo/v1:" + keys.viewKey)));
  const memoPrefix = `${chainId}:${pool.toLowerCase()}:${viewKeyHash}:${keys.ownerPub}:`;
  const tryOpen = (cm: bigint, enc: Uint8Array | undefined) => {
    if (!enc) return null;
    // Memo key includes the ciphertext: same commitment + different enc is a
    // different trial (garbage duplicate must not poison the legit one).
    // Full SHA-256 of the ciphertext (was a 32-bit hash: collisions could
    // serve one ciphertext's cached result for another and hide a note).
    const mk = memoPrefix + cm + ":" + bytesToHex(sha256(enc));
    const hit = openMemo.get(mk);
    if (hit !== undefined) return hit;
    scanned++;
    const bind: Binding = { chainId, pool, cm };
    const pt = decryptNote(enc, keys.viewKey, bind);
    const ok = pt && noteCommitment(plaintextToNote(pt, keys.ownerPub)) === cm ? pt : null;
    if (openMemo.size >= 50_000) openMemo.clear();
    openMemo.set(mk, ok);
    return ok;
  };
  const lo = Math.max(0, fromLeafIndex);
  const hi = Math.min(leaves.length, toLeafIndex);
  for (let i = lo; i < hi; i++) {
    if (i > lo && (i - lo) % 16 === 0) yield { done: i - lo, total: hi - lo };
    const cm = leaves[i];
    let pt: Plaintext | null = null; for (const enc of encByCm.get(cm) ?? []) { pt = tryOpen(cm, enc); if (pt) break; }
    if (!pt) {
      // Garbage-ciphertext recovery for escrow sweeps (see escrowSweeps).
      const sw = sweepByLeaf.get(i);
      if (sw) {
        const note: Note = { tokenId: sw.assetId, amount: sw.amount, ownerPub: keys.ownerPub, blinding: sw.blinding };
        if (noteCommitment(note) === cm) {
          const nf = nullifier(cm, BigInt(i), keys.spendKey);
          notes.push({ note, spendKey: keys.spendKey, leafIndex: i, commitment: cm, nullifier: nf, spent: spentSet.has(nf), kind: "note" });
        }
      }
      continue;
    }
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

export function scanEvents(ev: PoolEvents, keys: AccountKeys, chainId: bigint, pool: string, fromLeafIndex = 0, toLeafIndex = Infinity): ScanResult {
  const g = scanGen(ev, keys, chainId, pool, fromLeafIndex, toLeafIndex);
  let r = g.next();
  while (!r.done) r = g.next();
  return r.value;
}

/** Chunked scan that yields to the UI thread and reports leaf progress. */
export async function scanEventsAsync(
  ev: PoolEvents, keys: AccountKeys, chainId: bigint, pool: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ScanResult> {
  const g = scanGen(ev, keys, chainId, pool, 0, Infinity);
  let r = g.next();
  while (!r.done) {
    onProgress?.(r.value.done, r.value.total);
    await new Promise((res) => setTimeout(res, 0));
    r = g.next();
  }
  onProgress?.(r.value.leaves.length, r.value.leaves.length);
  return r.value;
}

/** Leaves only, no trial decryption: finding a claim link needs nothing else. */
export function leavesOfEvents(ev: PoolEvents): bigint[] {
  assertPoolEventsBounded(ev);
  const byIndex = new Map<number, bigint>();
  for (const c of ev.commitments) {
    const prior = byIndex.get(c.leafIndex);
    if (prior !== undefined && prior !== c.cm)
      throw new Error(`conflicting leaf ${c.leafIndex}: event source inconsistent`);
    byIndex.set(c.leafIndex, c.cm);
  }
  const leaves: bigint[] = [];
  for (let i = 0; i < byIndex.size; i++) {
    const cm = byIndex.get(i);
    if (cm === undefined) throw new Error(`missing leaf ${i}: incomplete event range`);
    leaves.push(cm);
  }
  return leaves;
}

/** Finds a claim link's leaf by its commitment (the recipient has no view key for it). */
export function findLeaf(leaves: readonly bigint[], cm: bigint): number {
  return leaves.indexOf(cm);
}

/** Split an event set into bounded pages. Callers validate each page as
 *  untrusted and may accumulate a validated total above the page cap. */
export function poolEventPages(ev: PoolEvents, pageSize = MAX_ARCHIVE_EVENTS): PoolEvents[] {
  if (!Number.isInteger(pageSize) || pageSize <= 0) throw new Error("pageSize must be positive");
  const cats = ["deposits", "approved", "refunded", "commitments", "nullifiers"] as const;
  const offsets: Record<(typeof cats)[number], number> = { deposits: 0, approved: 0, refunded: 0, commitments: 0, nullifiers: 0 };
  const pages: PoolEvents[] = [];
  for (;;) {
    const page: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] };
    let room = pageSize;
    for (const k of cats) {
      const take = Math.min(room, ev[k].length - offsets[k]);
      (page[k] as unknown[]).push(...ev[k].slice(offsets[k], offsets[k] + take));
      offsets[k] += take; room -= take;
      if (!room) break;
    }
    const size = page.deposits.length + page.approved.length + page.refunded.length + page.commitments.length + page.nullifiers.length;
    if (size) pages.push(page);
    if (cats.every((k) => offsets[k] >= ev[k].length)) break;
  }
  return pages.length ? pages : [{ deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] }];
}
