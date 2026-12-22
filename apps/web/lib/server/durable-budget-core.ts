// Durable sponsor budgets (audit medium): per-instance caps reset on
// cold start, so a sponsor could be drained by cycling instances.
// This pure core decides reservations over a persisted window doc;
// durable-budget.ts CAS-writes it via solver-state. Reservations are
// taken BEFORE the sponsored send and released only when the send
// definitely never happened.
export interface BudgetWindow { windowStart: number; count: number; wei: string }
export interface BudgetDoc { windows: Record<string, BudgetWindow> }
export const emptyBudgetDoc = (): BudgetDoc => ({ windows: {} });

export interface BudgetRequest {
  key: string;
  maxCount: number;
  windowMs: number;
  /** Optional native-token ceiling for the window (wei string). */
  maxWei?: string;
  holdWei?: string;
}

function windowFor(doc: BudgetDoc, req: BudgetRequest, now: number): BudgetWindow {
  const windowStart = Math.floor(now / req.windowMs) * req.windowMs;
  const cur = doc.windows[req.key];
  if (!cur || cur.windowStart !== windowStart) {
    return { windowStart, count: 0, wei: "0" };
  }
  return cur;
}

/** All-or-none reservation. Returns the next doc, or null if any cap
 *  would be exceeded. Pure: caller persists the returned doc. */
export function reserveBudget(
  doc: BudgetDoc, requests: BudgetRequest[], now = Date.now(),
): BudgetDoc | null {
  const next: BudgetDoc = { windows: { ...doc.windows } };
  for (const req of requests) {
    const w = windowFor(next, req, now);
    const hold = BigInt(req.holdWei ?? "0");
    if (w.count + 1 > req.maxCount) return null;
    if (req.maxWei !== undefined && BigInt(w.wei) + hold > BigInt(req.maxWei)) return null;
    next.windows[req.key] = {
      windowStart: w.windowStart, count: w.count + 1,
      wei: (BigInt(w.wei) + hold).toString(),
    };
  }
  // Prune windows older than a day so the doc cannot bloat.
  for (const [k, w] of Object.entries(next.windows)) {
    if (now - w.windowStart > 86_400_000) delete next.windows[k];
  }
  return next;
}

/** Give a reservation back (send definitely never happened). */
export function releaseBudget(
  doc: BudgetDoc, requests: BudgetRequest[], now = Date.now(),
): BudgetDoc {
  const next: BudgetDoc = { windows: { ...doc.windows } };
  for (const req of requests) {
    const w = windowFor(next, req, now);
    const hold = BigInt(req.holdWei ?? "0");
    const wei = BigInt(w.wei) - hold;
    next.windows[req.key] = {
      windowStart: w.windowStart,
      count: Math.max(0, w.count - 1),
      wei: (wei > 0n ? wei : 0n).toString(),
    };
  }
  return next;
}
