import { test } from "node:test";
import assert from "node:assert/strict";
import { readAmount } from "./amount-text.ts";
import { parsePayroll, capBlock } from "./payroll.ts";

const units = (s: string, d = 6) => {
  const r = readAmount(s, d, "USDC");
  return r.ok ? r.units : r.error;
};

test("plain amounts read as typed", () => {
  assert.equal(units("12"), 12_000_000n);
  assert.equal(units("12.5"), 12_500_000n);
  assert.equal(units(".5"), 500_000n);
  assert.equal(units("12."), 12_000_000n);
  assert.equal(units("  7.25  "), 7_250_000n);
  assert.equal(units("0.000001"), 1n);
});

test("commas only work as thousands groups", () => {
  assert.equal(units("1,250"), 1_250_000_000n);
  assert.equal(units("12,500.75"), 12_500_750_000n);
  assert.equal(units("1,000,000"), 1_000_000_000_000n);
});

test("a decimal comma is refused, never read as a bigger number", () => {
  assert.match(units("1,25") as string, /dot for decimals/);
  assert.match(units("0,5") as string, /dot for decimals/);
  assert.match(units("12,5") as string, /dot for decimals/);
  assert.match(units("1,2500") as string, /dot for decimals/);
  assert.match(units("1,250,00") as string, /dot for decimals/);
  assert.match(units(",5") as string, /dot for decimals/);
  assert.match(units("1,") as string, /dot for decimals/);
});

test("more than one dot is refused", () => {
  assert.match(units("1.2.3") as string, /one dot/);
  assert.match(units("1..5") as string, /one dot/);
  assert.match(units("1.250.000") as string, /one dot/);
});

test("spaces inside, letters, symbols and minus signs are refused", () => {
  assert.match(units("1 250") as string, /numbers only/);
  assert.match(units("12 .5") as string, /numbers only/);
  assert.match(units("$12") as string, /numbers only/);
  assert.match(units("12usdc") as string, /numbers only/);
  assert.match(units("1e5") as string, /numbers only/);
  assert.match(units("abc") as string, /numbers only/);
  assert.match(units("-1") as string, /negative/);
  assert.match(units("−1") as string, /negative/);
});

test("more decimals than USDC has are refused", () => {
  assert.match(units("1.0000001") as string, /6 decimal places at most/);
  assert.match(units("1.00000001", 7) as string, /7 decimal places at most/);
  assert.match(units("1.5", 0) as string, /whole numbers/);
});

test("empty and zero are refused", () => {
  assert.match(units("") as string, /Enter an amount/);
  assert.match(units("  ") as string, /Enter an amount/);
  assert.match(units(".") as string, /Enter an amount/);
  assert.match(units("0") as string, /above zero/);
  assert.match(units("0.000") as string, /above zero/);
});

test("payroll refuses a decimal comma with the reason on the row", () => {
  const ok = () => null;
  const p = parsePayroll("Ada,batin1exampleaddr,\"1,25\"\nBo,batin1exampleaddr,\"$1,500.00\"\nCy,batin1exampleaddr,1 500\n", 6, ok);
  assert.equal(p.rows[0].base, 0n);
  assert.match(p.rows[0].error ?? "", /dot for decimals/);
  assert.equal(p.rows[1].error, undefined);
  assert.equal(p.rows[1].base, 1_500_000_000n);
  assert.match(p.rows[2].error ?? "", /numbers only/);
});

test("a payday cap with a decimal comma blocks pay", () => {
  assert.match(capBlock("1,5", 1n, 6) ?? "", /cap needs an amount/);
  assert.equal(capBlock("1,500", 1_000_000n, 6), null);
});
