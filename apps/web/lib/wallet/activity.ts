// A short, encrypted log, kept on this device and synced ciphertext-only across devices
// (lib/wallet/activity-sync.ts) so a restored wallet keeps its links/QR/deposits feed. of what this device submitted (tx hashes, amounts). The chain
// scan is the source of truth for balances; this log only adds labels the chain can't (e.g. "paid X").
import { readSealed, writeSealed } from "./sealed-store";

export interface Activity {
  at: string;
  kind: "deposit" | "approval" | "payment" | "link" | "claim" | "withdraw" | "refund" | "combine" | "reclaim" | "received";
  asset?: 1 | 2 | 3 | 4;
  amount?: string; // base units
  hash?: string;
  to?: string;
  note?: string;
  /** Which pool the hash is on. Absent means Sei (every entry before Base). */
  chain?: "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood";
  /** Bearer claim URL for links whose note can't be rescanned (Stellar). Encrypted at rest with the log. */
  link?: string;
}
const KEY = "batin.v1.activity";

export async function readActivity(key: Uint8Array): Promise<Activity[]> {
  const all = await readSealed<Activity[]>(key, KEY);
  return Array.isArray(all) ? all : [];
}
/** Replace the device log (after a cross-device merge). Encrypted at rest, same key. */
export async function writeActivity(key: Uint8Array, all: Activity[]): Promise<Activity[]> {
  const capped = all.slice(0, 200);
  await writeSealed(key, KEY, capped);
  return capped;
}
export async function appendActivity(key: Uint8Array, a: Activity): Promise<Activity[]> {
  return writeActivity(key, [a, ...(await readActivity(key))]);
}

/** Backfill feed entries for chain deposits this device never logged
 *  (auto-shield finished while the tab was away, shield-address sweep
 *  credited while offline, restored wallet). Deduped by deposit marker,
 *  and an unmarked same-chain/same-amount deposit entry already in the
 *  feed counts as that deposit's record (manual deposits log no id). */
export function backfillDepositEntries(
  existing: Activity[],
  chain: NonNullable<Activity["chain"]>,
  deposits: { id: bigint; assetId: bigint; amount: bigint; mine: boolean; state: string }[],
  now = new Date().toISOString(),
): Activity[] {
  const marked = new Set(existing.map((a) => a.note).filter((n) => n?.startsWith("deposit:")));
  const unmarked = new Map<string, number>();
  for (const a of existing) {
    if (a.kind !== "deposit" || a.note?.startsWith("deposit:")) continue;
    const k = `${a.chain ?? "sei"}:${a.amount ?? ""}`;
    unmarked.set(k, (unmarked.get(k) ?? 0) + 1);
  }
  const out: Activity[] = [];
  for (const d of deposits) {
    if (!d.mine || d.state === "refunded") continue;
    const marker = `deposit:${chain}:${d.id.toString()}`;
    if (marked.has(marker)) continue;
    const k = `${chain}:${d.amount.toString()}`;
    const spare = unmarked.get(k) ?? 0;
    if (spare > 0) { unmarked.set(k, spare - 1); continue; }
    out.push({
      at: now, kind: "deposit", asset: Number(d.assetId) as 1 | 2 | 3 | 4,
      amount: d.amount.toString(), chain, note: marker,
    });
  }
  return out;
}
