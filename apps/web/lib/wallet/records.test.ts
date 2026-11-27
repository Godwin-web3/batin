import { test } from "node:test";
import assert from "node:assert/strict";
import { statementRows, statementCsv, statementHtml, totals, units } from "./records.ts";

const act = [
  { at: "2026-11-02T09:00:00.000Z", kind: "deposit", asset: 2, amount: "10000000", hash: "0xd" },
  { at: "2026-11-03T10:00:00.000Z", kind: "payment", asset: 2, amount: "2500000", hash: "0xp", to: "batin1abc", note: "request: INV-1 · due 2026-11-30" },
  { at: "2026-12-01T10:00:00.000Z", kind: "payment", asset: 2, amount: "1000000", hash: "0xq" },
  { at: "2026-11-04T10:00:00.000Z", kind: "link", asset: 1, amount: "1500000000000000000", hash: "0xl" },
];
const rec = [{ at: "2026-11-05T12:00:00.000Z", asset: 2, amount: 4_000_000n, tx: "0xr" }];

test("statement rows stay in range and in order", () => {
  const rows = statementRows(act, rec, "2026-11-01", "2026-11-30");
  assert.deepEqual(rows.map((r) => r.type), ["Deposit", "Payment sent", "Link funded", "Payment received"]);
  assert.deepEqual(totals(rows), { USDC: { in: "4", out: "2.5" }, SEI: { in: "0", out: "1.5" } });
  assert.equal(units("1", 2), "0.000001");
});

test("CSV quotes and defuses spreadsheet formulas", () => {
  const csv = statementCsv([{ date: "d", type: "t", asset: "USDC", amount: "1", direction: "in", detail: '=HYPERLINK("x"), "y"', tx: "" }]);
  assert.match(csv, /^date_utc,type,direction,asset,amount,detail,tx\n/);
  assert.ok(csv.includes(`"'=HYPERLINK(""x""), ""y"""`));
});

test("printable page escapes text", () => {
  const html = statementHtml([{ date: "2026-11-02T09:00:00Z", type: "Payment sent", asset: "USDC", amount: "2", direction: "out", detail: "<script>x</script>", tx: "" }], { address: "batin1x", from: "2026-11-01", to: "2026-11-30", made: "now" });
  assert.ok(!html.includes("<script>x</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("−2"));
});
