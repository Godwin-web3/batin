import type { Disclosure, NoteCheck } from "@batin/sdk";
import { units, type StatementRow } from "./records.ts";

/**
 * Disclosure checks are positional: checks[i] belongs to notes[i]. Never key
 * them by leaf index, or a repeated/malformed row could inherit another row's
 * verified result in totals, the list, or CSV.
 */
export function disclosureTotals(d: Disclosure, checks: readonly NoteCheck[]): Record<string, bigint> {
  const totals: Record<string, bigint> = {};
  d.notes.forEach((n, i) => {
    if (checks[i]?.ok && n.tag !== "own deposit or change") {
      totals[n.tokenId] = (totals[n.tokenId] ?? 0n) + BigInt(n.amount);
    }
  });
  return totals;
}

export function disclosureStatementRows(
  d: Disclosure,
  checks: readonly NoteCheck[],
  symbols: Record<string, string>,
): StatementRow[] {
  return d.notes.map((n, i) => {
    const c = checks[i];
    return {
      date: c?.time ?? "",
      type: n.tag === "own deposit or change" ? "Own deposit or change" : "Received",
      asset: symbols[n.tokenId] ?? n.tokenId,
      amount: units(n.amount, Number(n.tokenId)),
      direction: "in",
      detail: c?.ok
        ? (c.spent ? "verified on Sei; since spent" : "verified on Sei; unspent")
        : `not verified: ${c?.reason ?? ""}`,
      tx: "",
    };
  });
}
