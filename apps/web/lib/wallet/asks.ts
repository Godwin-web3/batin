// Device-local payment requests. Encrypted with the same seed-derived key as the activity log.
// The chain cannot say which request a note paid, so this book is the only record of that.
import { matchAsks, type PaymentAsk, type AmbiguousPayment, type IncomingNoteRef } from "@batin/sdk";
import { readSealed, writeSealed } from "./sealed-store";
import type { ScanResult } from "@batin/sdk";
import { selfCommitments } from "./events";
import type { Activity } from "./activity";

const KEY = "batin.v1.asks";

export async function readAsks(key: Uint8Array): Promise<PaymentAsk[]> {
  const all = await readSealed<PaymentAsk[]>(key, KEY);
  return Array.isArray(all) ? all : [];
}

export async function writeAsks(key: Uint8Array, asks: PaymentAsk[]): Promise<void> {
  await writeSealed(key, KEY, asks.slice(0, 100));
}

export function notesForMatch(state: ScanResult | null): IncomingNoteRef[] {
  if (!state) return [];
  const out: IncomingNoteRef[] = [];
  for (const n of state.notes) {
    if (n.kind !== "note" || n.note.amount <= 0n) continue;
    const tokenId = Number(n.note.tokenId);
    if (tokenId < 1 || tokenId > 4) continue; // known assets only; unknown ids never match a request
    out.push({ commitment: n.commitment.toString(), leafIndex: n.leafIndex, tokenId: tokenId as 1 | 2 | 3 | 4, amount: n.note.amount.toString() });
  }
  return out;
}

export function ownNotes(pool: string, depositor: string | undefined, activity: readonly Activity[]): Set<string> {
  const hashes = new Set<string>();
  for (const a of activity) if (a.hash) hashes.add(a.hash);
  return selfCommitments(pool, depositor, hashes);
}

export function leafHigh(state: ScanResult | null): number | null {
  if (!state) return null;
  let hi = -1;
  for (const n of state.notes) if (n.leafIndex > hi) hi = n.leafIndex;
  return hi;
}

export function applyMatch(asks: PaymentAsk[], state: ScanResult | null, own: ReadonlySet<string>, anchorAt?: number | null, activity: readonly Activity[] = []) {
  const r = matchAsks(asks, notesForMatch(state), own, anchorAt);
  // Pay-from-any-wallet: normal USDC landed on the deposit address and
  // auto-shielded. That note is "own" (this device shielded it), so note
  // matching skips it. Match the deposit activity instead: one open ask,
  // exact amount, deposit after the ask was made, not already used to pay
  // another ask. Ambiguous amounts are never guessed.
  const usedHashes = new Set(r.asks.map((a) => a.paidCommitment).filter(Boolean));
  const deposits = activity.filter((a) => a.kind === "deposit" && a.asset === 2 && a.amount && a.hash && !usedHashes.has(`deposit:${a.hash}`));
  for (const ask of r.asks) {
    if (ask.paidCommitment || ask.asset !== 2 || ask.amount === "0") continue;
    const rivals = r.asks.filter((a) => a !== ask && !a.paidCommitment && a.asset === 2 && a.amount === ask.amount);
    if (rivals.length) continue;
    const hit = deposits.find((d) => d.amount === ask.amount && d.at >= ask.at && !usedHashes.has(`deposit:${d.hash}`));
    if (!hit) continue;
    ask.paidCommitment = `deposit:${hit.hash}`;
    ask.paidChain = hit.chain ?? "sei";
    usedHashes.add(ask.paidCommitment);
    r.newlyPaid.push(ask);
  }
  return r;
}

export type { PaymentAsk, AmbiguousPayment };
