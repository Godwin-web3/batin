import { test } from "node:test";
import assert from "node:assert/strict";
import { capBlock, duePayday, firstUnpayable, editorLines, linesToCsv, parsePayroll, paydayText, resultsCsv, type PayrollRun, type PayrollSchedule } from "./payroll.ts";

const ok = (a: string) => (a.startsWith("batin1") && a.length > 12 ? null : "That isn't a valid batin1 address.");

test("parses a header, a blank address as a claim link, and skips comments", () => {
  const text = `# contractors\nname,address,amount\nAda,batin1exampleaddr,1500\nBo,,800.50\n`;
  const p = parsePayroll(text, 6, ok);
  assert.equal(p.fileError, undefined);
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].name, "Ada");
  assert.equal(p.rows[0].address, "batin1exampleaddr");
  assert.equal(p.rows[0].base, 1_500_000_000n);
  assert.equal(p.rows[1].address, "");
  assert.equal(p.rows[1].name, "Bo");
  assert.equal(p.rows[1].base, 800_500_000n);
  assert.equal(p.rows[1].error, undefined);
});

test("two columns: an address is paid, a name becomes a link", () => {
  const p = parsePayroll("batin1exampleaddr,10\nNia,4\n", 6, ok);
  assert.equal(p.rows[0].address, "batin1exampleaddr");
  assert.equal(p.rows[0].name, "Person 1");
  assert.equal(p.rows[1].address, "");
  assert.equal(p.rows[1].name, "Nia");
});

test("rejects a bad address, a zero amount, and a list over the cap", () => {
  const bad = parsePayroll("name,address,amount\nA,not-an-address,1\nB,,0\n", 6, ok);
  assert.equal(bad.rows[0].error, "That isn't a valid batin1 address.");
  assert.match(bad.rows[1].error ?? "", /above zero/);
  const many = Array.from({ length: 41 }, (_, i) => `P${i},,1`).join("\n");
  const over = parsePayroll(many, 6, ok);
  assert.match(over.fileError ?? "", /at most 40/);
});

test("quoted commas stay in the name", () => {
  const p = parsePayroll('"Ada, Jr.",batin1exampleaddr,"1,500"\n', 6, ok);
  assert.equal(p.rows[0].name, "Ada, Jr.");
  assert.equal(p.rows[0].base, 1_500_000_000n);
});

test("later payments can use change from earlier ones", () => {
  assert.equal(firstUnpayable([5n, 3n, 1n], [4n, 4n]), null);
  assert.equal(firstUnpayable([10n], [6n, 6n]), 1);
  assert.equal(firstUnpayable([2n], [5n]), 0);
});

test("the table round-trips a list and keeps a blank row out of the file", () => {
  const lines = editorLines('name,address,amount\n"Ada, Jr.",batin1exampleaddr,"1,500"\nBo,,10\n');
  assert.equal(lines[0].name, "Ada, Jr.");
  assert.equal(lines[0].amount, "1,500");
  assert.equal(lines[1].address, "");
  const csv = linesToCsv([...lines, { name: "", address: "", amount: "" }]);
  const p = parsePayroll(csv, 6, ok);
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].name, "Ada, Jr.");
  assert.equal(p.rows[0].base, 1_500_000_000n);
  assert.equal(editorLines("").length, 1);
  assert.equal(linesToCsv([{ name: "", address: "", amount: "" }]), "");
});

test("a weekly payday stays due until this phone runs or skips it", () => {
  const monday = new Date(2026, 10, 16);
  const s: PayrollSchedule = { every: "week", weekday: 1, monthDay: 1, onceOn: "", endOn: "", cap: "", settledOn: "" };
  assert.equal(duePayday(s, monday), "2026-11-16");
  assert.match(paydayText(s, monday), /Nothing is sent/);
  const settled: PayrollSchedule = { ...s, settledOn: "2026-11-16" };
  assert.equal(duePayday(settled, new Date(2026, 10, 18)), null);
  assert.match(paydayText(settled, new Date(2026, 10, 18)), /2026-11-23/);
  assert.equal(duePayday(settled, new Date(2026, 10, 23)), "2026-11-23");
});

test("a payday cap blocks a list that is larger than it", () => {
  assert.equal(capBlock("", 10n, 6), null);
  assert.equal(capBlock("2", 1_000_000n, 6), null);
  assert.match(capBlock("1", 2_000_000n, 6) ?? "", /over the cap/);
  assert.match(capBlock("0", 1n, 6) ?? "", /above zero/);
});

test("results file quotes links and keeps the status", () => {
  const run: PayrollRun = {
    id: "1", at: "t", asset: 2,
    lines: [{ line: 1, name: "Bo", address: "", amount: "10", base: "10000000", status: "link", url: "https://batin.example/c#secret,1", hash: "0xabc" }],
  };
  const csv = resultsCsv(run);
  assert.match(csv, /link/);
  assert.match(csv, /"https:\/\/batin\.example\/c#secret,1"/);
});

import { decodePayslip, encodePayslip, payslipFor, payslipMessage, recipientKind } from "./payroll.ts";

test("payroll rows accept $handle and +phone, reject malformed ones", () => {
  const p = parsePayroll("name,address,amount\nAda,$ada,10\nBo,+2348012345678,20\nCy,$x,5\nDi,+123,5\n", 6, ok);
  assert.equal(p.rows[0].kind, "handle"); assert.equal(p.rows[0].error, undefined);
  assert.equal(p.rows[1].kind, "phone"); assert.equal(p.rows[1].error, undefined);
  assert.match(p.rows[2].error ?? "", /handle looks like/);
  assert.match(p.rows[3].error ?? "", /international format/);
  assert.equal(recipientKind(""), "link");
  assert.equal(recipientKind("batin1abc"), "address");
});

test("payslip shows only one employee and tampering breaks it", () => {
  const run: PayrollRun = {
    id: "run-1", at: "2026-12-18T09:00:00.000Z", asset: 2, chain: "base",
    employer: "Acme", period: "December 2026",
    lines: [
      { line: 2, name: "Ada", address: "$ada", kind: "handle", resolvedName: "Ada Lovelace", amount: "1500", base: "1500000000", status: "paid", hash: "0xabc" },
      { line: 3, name: "Bo", address: "", kind: "link", amount: "900", base: "900000000", status: "link", hash: "0xdef", url: "https://batin.online/c#secret" },
    ],
  };
  const slip = payslipFor(run, run.lines[0], "USDC")!;
  assert.equal(slip.employee, "Ada Lovelace");
  assert.equal(slip.amount, "1500");
  const encoded = encodePayslip(slip);
  // Unsigned slips decode but are explicitly unverified: the checksum is
  // public, so anyone can forge one.
  assert.deepEqual(decodePayslip("#" + encoded), { ...slip, verified: false });
  // Signed slips verify through the injected SDK verifier (real Schnorr
  // check is covered in packages/sdk/test/auth.test.ts); an edited amount
  // changes the signed message, so verification fails.
  const signed = { ...slip, employerAddress: "batin1employer", sig: "sig-over-1500" };
  const verify = (_a: string, _d: string, msg: string, sig: string) =>
    sig === "sig-over-1500" && msg === payslipMessage(signed);
  assert.equal(decodePayslip(encodePayslip(signed), verify)?.verified, true);
  const forged = { ...signed, amount: "15000" };
  assert.equal(decodePayslip(encodePayslip(forged), verify)?.verified, false);
  assert.equal(decodePayslip(encodePayslip(signed))?.verified, false);
  assert.ok(!encoded.includes("900") && !JSON.stringify(slip).includes("Bo"));
  const tampered = encoded.slice(0, 4) + (encoded[4] === "A" ? "B" : "A") + encoded.slice(5);
  assert.equal(decodePayslip(tampered), null);
  assert.equal(payslipFor(run, { ...run.lines[0], status: "pending" }, "USDC"), null);
});
