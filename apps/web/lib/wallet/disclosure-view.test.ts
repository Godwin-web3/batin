import { test } from "node:test";
import assert from "node:assert/strict";
import type { Disclosure, NoteCheck } from "@batin/sdk";
import { disclosureStatementRows, disclosureTotals } from "./disclosure-view.ts";

const note = (amount: string) => ({
  leafIndex: 7,
  commitment: "11",
  tokenId: "2",
  amount,
  blinding: "12",
  nullifier: "13",
  block: "14",
});

test("disclosure totals and CSV rows match checks by position, not leaf index", () => {
  const d = { notes: [note("100000000"), note("900000000000")] } as Disclosure;
  const checks: NoteCheck[] = [
    { leafIndex: 7, ok: true, time: "2026-12-23T00:00:00.000Z", spent: false },
    { leafIndex: 7, ok: false, reason: "the opening doesn't match the commitment for this address" },
  ];

  assert.deepEqual(disclosureTotals(d, checks), { "2": 100_000_000n });
  const rows = disclosureStatementRows(d, checks, { "2": "USDC" });
  assert.equal(rows[0].detail, "verified on Sei; unspent");
  assert.match(rows[1].detail, /^not verified:/);
});
