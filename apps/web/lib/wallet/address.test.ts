// Address-validation regression tests. Duke case first: an EVM-format
// address must never be accepted for a Stellar destination (Gloam lost
// 1,575 USDC that way), and vice versa.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evmAddressProblem, stellarAddressProblem, parseDestination,
} from "./address.ts";

const EVM = "0xd53802c416195560bdba2b63FfB91F657cDEC6ff"; // checksummed
const EVM_LOWER = EVM.toLowerCase();
const STELLAR = "GCMKUVPFJE27KHK7YFB2KSXYUPLL2YAMQLBMDOGEPGLQL2UMHXUU2Z24";

test("Duke case: EVM address rejected for Stellar, plain words", () => {
  const p = stellarAddressProblem(EVM);
  assert.ok(p && /EVM address/.test(p) && /lose it/.test(p), p ?? "");
  assert.ok((parseDestination(EVM, "stellar") as any).problem);
});

test("Stellar address rejected for every EVM chain", () => {
  for (const c of ["sei", "base", "elysium", "bnb", "celo"] as const) {
    const p = evmAddressProblem(STELLAR, c);
    assert.ok(p && /Stellar address/.test(p), `${c}: ${p}`);
  }
});

test("valid addresses pass", () => {
  assert.equal(evmAddressProblem(EVM, "sei"), null);
  assert.equal(evmAddressProblem(EVM_LOWER, "base"), null);
  assert.equal(stellarAddressProblem(STELLAR), null);
});

test("EVM checksum typo blocked", () => {
  const bad = "0xd53802c416195560bdba2b63FfB91F657cDEC6fF"; // last char case flipped
  const p = evmAddressProblem(bad, "sei");
  assert.ok(p && /checksum/.test(p), p ?? "");
});

test("Stellar checksum typo blocked", () => {
  const bad = STELLAR.slice(0, 55) + (STELLAR[55] === "A" ? "B" : "A");
  const p = stellarAddressProblem(bad);
  assert.ok(p && /checksum/.test(p), p ?? "");
});

test("truncated and extra-char addresses blocked", () => {
  assert.ok(/too short/.test(evmAddressProblem(EVM.slice(0, 41), "sei")!));
  assert.ok(/too long/.test(evmAddressProblem(EVM + "a", "sei")!));
  assert.ok(/too short/.test(stellarAddressProblem(STELLAR.slice(0, 55))!));
  assert.ok(/too long/.test(stellarAddressProblem(STELLAR + "A")!));
});

test("zero address, batin1, contract C-address blocked", () => {
  assert.ok(/zero address/.test(evmAddressProblem("0x" + "0".repeat(40), "base")!));
  assert.ok(/Batin private/.test(evmAddressProblem("batin1abc", "sei")!));
  assert.ok(/Batin private/.test(stellarAddressProblem("batin1abc")!));
  assert.ok(/contract address/.test(
    stellarAddressProblem("CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5")!));
});

test("paste/QR parse: ethereum URI unwrapped, junk rejected", () => {
  assert.deepEqual(parseDestination(`ethereum:${EVM}@84532`, "base"), { address: EVM });
  assert.ok((parseDestination(`${EVM} extra`, "sei") as any).problem);
  assert.ok((parseDestination(`stellar:${EVM}`, "stellar") as any).problem);
  assert.deepEqual(parseDestination(`  ${STELLAR}  `, "stellar"), { address: STELLAR });
});
