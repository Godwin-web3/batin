// Statements for the wallet's owner: what this phone did (its activity log) and the notes that
// arrived, in a date range, as CSV or as a printable page (Save as PDF from the share sheet).
export interface StatementRow { date: string; type: string; asset: string; amount: string; direction: "in" | "out" | "own"; detail: string; tx: string }

const DEC: Record<number, number> = { 1: 18, 2: 6 };
const SYM: Record<number, string> = { 1: "SEI", 2: "USDC" };
export function units(v: string | bigint, asset: number): string {
  const d = DEC[asset] ?? 0;
  const s = BigInt(v).toString().padStart(d + 1, "0");
  const f = s.slice(-d).replace(/0+$/, "");
  return d ? s.slice(0, -d) + (f ? "." + f : "") : s;
}
export const inDay = (iso: string, from: string, to: string) => iso.slice(0, 10) >= from && iso.slice(0, 10) <= to;

const OUT = new Set(["payment", "link", "withdraw"]);
const OWN = new Set(["deposit", "approval", "refund", "combine", "reclaim"]);
const LABEL: Record<string, string> = {
  deposit: "Deposit", approval: "Deposit approved", payment: "Payment sent", link: "Link funded", claim: "Link claimed", withdraw: "Withdrawal",
  refund: "Refund", combine: "Notes combined", reclaim: "Link taken back", received: "Payment received",
};

export function statementRows(
  activity: { at: string; kind: string; asset?: number; amount?: string; hash?: string; to?: string; note?: string }[],
  received: { at: string; asset: number; amount: bigint; tx?: string }[],
  from: string, to: string,
): StatementRow[] {
  const rows: StatementRow[] = [];
  for (const a of activity) {
    if (!inDay(a.at, from, to) || a.kind === "received") continue;
    rows.push({
      date: a.at, type: LABEL[a.kind] ?? a.kind, asset: a.asset ? SYM[a.asset] : "", amount: a.amount && a.asset ? units(a.amount, a.asset) : "",
      direction: OUT.has(a.kind) ? "out" : OWN.has(a.kind) ? "own" : "in", detail: [a.to, a.note].filter(Boolean).join(" · "), tx: a.hash ?? "",
    });
  }
  for (const r of received) {
    if (!inDay(r.at, from, to)) continue;
    rows.push({ date: r.at, type: "Payment received", asset: SYM[r.asset] ?? "", amount: units(r.amount, r.asset), direction: "in", detail: "", tx: r.tx ?? "" });
  }
  return rows.sort((x, y) => x.date.localeCompare(y.date));
}

const cell = (v: string) => (/[",\n\r]/.test(v) || /^[=+\-@\t]/.test(v) ? `"${(/^[=+\-@\t]/.test(v) ? "'" : "") + v.replace(/"/g, '""')}"` : v);
export function statementCsv(rows: StatementRow[]): string {
  const head = ["date_utc", "type", "direction", "asset", "amount", "detail", "tx"];
  return [head.join(","), ...rows.map((r) => [r.date, r.type, r.direction, r.asset, r.amount, r.detail, r.tx].map(cell).join(","))].join("\n") + "\n";
}

export function totals(rows: StatementRow[]): Record<string, { in: string; out: string }> {
  const t: Record<string, { in: bigint; out: bigint }> = {};
  for (const r of rows) {
    if (!r.asset || !r.amount || r.direction === "own") continue;
    const d = r.asset === "SEI" ? 18 : 6;
    const [w, f = ""] = r.amount.split(".");
    const v = BigInt(w) * 10n ** BigInt(d) + BigInt((f + "0".repeat(d)).slice(0, d) || "0");
    (t[r.asset] ??= { in: 0n, out: 0n })[r.direction] += v;
  }
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, { in: units(v.in, k === "SEI" ? 1 : 2), out: units(v.out, k === "SEI" ? 1 : 2) }]));
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
/** A self-contained printable page. Opened in a new tab; the phone's print sheet saves it as PDF. */
export function statementHtml(rows: StatementRow[], meta: { address: string; from: string; to: string; made: string }): string {
  const t = totals(rows);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Batin statement ${esc(meta.from)} to ${esc(meta.to)}</title>
<style>body{font:14px/1.45 system-ui,sans-serif;color:#1d1b18;margin:24px;max-width:900px}h1{font:600 20px/1.2 Georgia,serif;margin:0 0 4px}p{margin:4px 0;color:#5e5a52}table{width:100%;border-collapse:collapse;margin-top:16px;font-size:12.5px}th,td{text-align:left;padding:6px 4px;border-bottom:1px solid #ddd8cc;vertical-align:top}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}code{font-size:11px;word-break:break-all}.tot{margin-top:12px}@media print{body{margin:0}}</style></head><body>
<h1>Batin statement</h1><p>${esc(meta.from)} to ${esc(meta.to)} (UTC) · made ${esc(meta.made)}</p><p>Address <code>${esc(meta.address)}</code></p>
<p>Sei Atlantic-2 testnet. From this device's own records and the notes it can read. Testnet funds have no value.</p>
<p class="tot">${Object.entries(t).map(([a, v]) => `${esc(a)}: in ${esc(v.in)}, out ${esc(v.out)}`).join(" · ") || "No payments in this range."}</p>
<table><thead><tr><th>Date (UTC)</th><th>Type</th><th>Asset</th><th class="n">Amount</th><th>Detail</th></tr></thead><tbody>
${rows.map((r) => `<tr><td>${esc(r.date.slice(0, 16).replace("T", " "))}</td><td>${esc(r.type)}</td><td>${esc(r.asset)}</td><td class="n">${r.direction === "out" ? "−" : ""}${esc(r.amount)}</td><td>${esc(r.detail)}${r.tx ? `<br><code>${esc(r.tx)}</code>` : ""}</td></tr>`).join("\n")}
</tbody></table><script>setTimeout(function(){window.print()},400)</script></body></html>`;
}
