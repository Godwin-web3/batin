// Pure rules for unconfirmed payments (lib/wallet/inflight). No imports, so tests can load it.

export interface Inflight {
  id: string;
  at: string;
  kind: "payment" | "link" | "withdraw";
  chain: "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood";
  asset?: 1 | 2 | 3 | 4;
  amount: string; // base units
  to?: string;
  /** sending: this page is still waiting on it. unknown: it stopped or the page closed before an answer. */
  phase: "sending" | "unknown";
}

/** Pure: a page that closed mid-send never heard back, so its rows are unknown. */
export function settleOnLoad(rows: Inflight[]): Inflight[] {
  return Array.isArray(rows) ? rows.filter(isRow).map((r) => (r.phase === "sending" ? { ...r, phase: "unknown" } : r)) : [];
}

/** Pure: an unresolved row for the same payment (same kind, chain, asset, amount and recipient). */
export function sameUnresolved(rows: Inflight[], p: Pick<Inflight, "kind" | "chain" | "asset" | "amount" | "to">): Inflight | null {
  const to = (p.to ?? "").trim().toLowerCase();
  return rows.find((r) =>
    r.kind === p.kind && r.chain === p.chain && (r.asset ?? 2) === (p.asset ?? 2) && r.amount === p.amount
    && (r.to ?? "").trim().toLowerCase() === to,
  ) ?? null;
}

function isRow(r: unknown): r is Inflight {
  const x = r as Inflight;
  return !!x && typeof x.id === "string" && typeof x.amount === "string" && typeof x.kind === "string" && typeof x.chain === "string";
}

/** Steps that only work on this phone or read the chain. Nothing leaves the wallet during them. */
export const LOCAL_STEPS = new Set(["sync", "wsync", "prove", "wprove", "find", "check"]);

/**
 * Pure: what a stopped run means for the money, from how far its steps got.
 *   nothing: only local steps ran, so nothing left the wallet.
 *   maybe:   a step that talks to a chain or relayer started but didn't finish.
 *   sent:    such a step finished, so it went out, but the run stopped before it was confirmed.
 * Any step this list doesn't know counts as one that can move money.
 */
export function stopOutcome(steps: { id: string; state: string }[]): "nothing" | "maybe" | "sent" {
  const moving = steps.filter((s) => !LOCAL_STEPS.has(s.id));
  if (moving.some((s) => s.state === "done")) return "sent";
  if (moving.some((s) => s.state === "active" || s.state === "error")) return "maybe";
  return "nothing";
}
