// Device-local payment requests. Encrypted with the same seed-derived key as the activity log.
// The chain cannot say which request a note paid, so this book is the only record of that.
import { b64url, fromB64url, randomBytes, matchAsks, type PaymentAsk, type AmbiguousPayment, type IncomingNoteRef } from "@batin/sdk";
import type { ScanResult } from "@batin/sdk";
import { selfCommitments } from "./events";
import type { Activity } from "./activity";

const KEY = "batin.v1.asks";

async function aes(key: Uint8Array) {
  return crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function readAsks(key: Uint8Array): Promise<PaymentAsk[]> {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const { iv, ct } = JSON.parse(raw);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) as BufferSource }, await aes(key), fromB64url(ct) as BufferSource);
    const all = JSON.parse(new TextDecoder().decode(pt));
    return Array.isArray(all) ? all : [];
  } catch { return []; }
}

export async function writeAsks(key: Uint8Array, asks: PaymentAsk[]): Promise<void> {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource }, await aes(key), new TextEncoder().encode(JSON.stringify(asks.slice(0, 100))),
  ));
  localStorage.setItem(KEY, JSON.stringify({ iv: b64url(iv), ct: b64url(ct) }));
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
