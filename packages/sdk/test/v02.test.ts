import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveKeys, generateSeed, encodeAddress } from "../src/keys.ts";
import { invoiceLabel, parseInvoiceLabel, invoiceKeys, daysOverdue } from "../src/invoice.ts";
import { requestFor, formatRequest, parseRequest } from "../src/request.ts";
import { buildDisclosure, encodeDisclosure, decodeDisclosure, openingMatches, inRange, verifyDisclosure } from "../src/disclosure.ts";
import { noteCommitment } from "../src/poseidon.ts";
import { paymentRequired, pickRequirements, encodePayment, decodePayment, checkPayment } from "../src/x402.ts";
import { newLink, formatLink } from "../src/link.ts";
import { DEPLOYMENT } from "../src/chain.ts";
import { PoolEventCache } from "../src/cache.ts";
import type { OwnedNote } from "../src/scan.ts";

test("invoice labels round-trip inside a v1 request", () => {
  const label = invoiceLabel({ ref: "INV-0042", due: "2026-12-01" });
  assert.equal(label, "INV-0042 · due 2026-12-01");
  assert.deepEqual(parseInvoiceLabel(label), { ref: "INV-0042", due: "2026-12-01" });
  assert.deepEqual(parseInvoiceLabel("INV-7"), { ref: "INV-7" });
  assert.equal(parseInvoiceLabel("lunch with Ada!"), null);
  assert.throws(() => invoiceLabel({ ref: "INV 1" }));
  assert.throws(() => invoiceLabel({ ref: "INV-1", due: "2026-02-30" }));
  const k = deriveKeys(generateSeed());
  const r = requestFor({ ownerPub: k.ownerPub, viewPub: k.viewPub }, 1328n, DEPLOYMENT.pool, { tokenId: 2n, amount: 5_000_000n, label });
  assert.equal(parseRequest(formatRequest(r)).label, label);
  assert.equal(daysOverdue("2026-12-01", "2026-12-04"), 3);
  assert.ok(daysOverdue("2026-12-01", "2026-11-30") <= 0);
});

test("invoice addresses are stable per reference and distinct from the main one", () => {
  const seed = generateSeed();
  const a = invoiceKeys(seed, "INV-1"), b = invoiceKeys(seed, "INV-1"), c = invoiceKeys(seed, "INV-2");
  assert.equal(a.ownerPub, b.ownerPub);
  assert.notEqual(a.ownerPub, c.ownerPub);
  assert.notEqual(a.ownerPub, deriveKeys(seed).ownerPub);
});

test("a disclosure verifies its openings and keeps only the date range", async () => {
  const k = deriveKeys(generateSeed());
  const mk = (i: number, amount: bigint): OwnedNote => {
    const note = { tokenId: 2n, amount, ownerPub: k.ownerPub, blinding: BigInt(1000 + i) };
    return { note, spendKey: k.spendKey, leafIndex: i, commitment: noteCommitment(note), nullifier: BigInt(9000 + i), spent: false, kind: "note" };
  };
  const notes = [mk(0, 1n), mk(1, 2n), mk(2, 3n), { ...mk(3, 4n), kind: "link" as const }];
  const times: Record<string, number> = { "10": Date.parse("2026-11-01T10:00:00Z"), "11": Date.parse("2026-11-15T23:59:00Z"), "12": Date.parse("2026-12-01T00:00:00Z"), "13": Date.parse("2026-11-10T00:00:00Z") };
  const d = await buildDisclosure({ keys: k, notes, from: "2026-11-01", to: "2026-11-30", blockOf: (cm) => BigInt(10 + notes.findIndex((n) => n.commitment === cm)), timeOf: async (b) => times[String(b)] });
  assert.deepEqual(d.notes.map((n) => n.leafIndex), [0, 1]);
  assert.equal(d.address, encodeAddress({ ownerPub: k.ownerPub, viewPub: k.viewPub }));
  const back = decodeDisclosure(encodeDisclosure(d));
  assert.deepEqual(back, d);
  assert.ok(back.notes.every((n) => openingMatches(back, n)));
  assert.equal(openingMatches(back, { ...back.notes[0], amount: "999" }), false);
  assert.equal(JSON.stringify(d).includes(k.spendKey.toString()), false);
  assert.equal(JSON.stringify(d).includes(k.viewKey.toString()), false);
  assert.ok(inRange(Date.parse("2026-11-30T23:59:59Z"), "2026-11-01", "2026-11-30"));
  assert.ok(!inRange(Date.parse("2026-12-01T00:00:00Z"), "2026-11-01", "2026-11-30"));
});

test("a disclosure rejects repeated notes instead of multiplying the verified total", async () => {
  const k = deriveKeys(generateSeed());
  const note = { tokenId: 2n, amount: 100_000_000n, ownerPub: k.ownerPub, blinding: 1000n };
  const genuine = {
    leafIndex: 7, commitment: noteCommitment(note).toString(), tokenId: "2",
    amount: note.amount.toString(), blinding: note.blinding.toString(),
    nullifier: "9007", block: "10",
  };
  const base = {
    v: 1 as const, type: "batin-disclosure" as const, chainId: String(DEPLOYMENT.chainId),
    pool: DEPLOYMENT.pool, address: encodeAddress({ ownerPub: k.ownerPub, viewPub: k.viewPub }),
    from: "2026-11-01", to: "2026-11-30", createdAt: "2026-12-01T00:00:00.000Z",
  };
  const duplicates = [
    [genuine, genuine],
    [genuine, { ...genuine, amount: "900000000000" }],
    [genuine, { ...genuine, leafIndex: 8, commitment: "123", nullifier: "09007" }],
    [genuine, { ...genuine, leafIndex: 8, nullifier: "9008", commitment: `0${genuine.commitment}` }],
    [genuine, { ...genuine, commitment: "123", nullifier: "9008" }],
  ];
  let chainReads = 0;
  const client: any = {
    getLogs: async () => { chainReads++; return []; },
    getBlock: async () => { chainReads++; return { timestamp: 0n }; },
    readContract: async () => { chainReads++; return false; },
  };
  for (const notes of duplicates) {
    const d = { ...base, notes };
    assert.throws(() => decodeDisclosure(JSON.stringify(d)), /duplicate disclosure/);
    await assert.rejects(() => verifyDisclosure(d, client), /duplicate disclosure/);
  }
  assert.equal(chainReads, 0);
});

test("x402: requirements, header and seller checks", () => {
  const req = paymentRequired({ tokenId: 2n, amount: 10_000n, resource: "https://x/api/quote" });
  const r = pickRequirements(req)!;
  assert.equal(r.maxAmountRequired, "10000");
  assert.equal(pickRequirements({ accepts: [{ scheme: "exact", network: "base" }] }), null);
  const link = newLink(DEPLOYMENT.chainId, DEPLOYMENT.pool, 2n, 10_000n);
  const p = decodePayment(encodePayment(formatLink(link)));
  assert.equal(checkPayment(p, { tokenId: 2n, amount: 10_000n }).ok, true);
  assert.deepEqual(checkPayment(p, { tokenId: 2n, amount: 10_001n }), { ok: false, reason: "amount below the price" });
  assert.deepEqual(checkPayment(p, { tokenId: 1n, amount: 1n }), { ok: false, reason: "wrong asset" });
  assert.throws(() => decodePayment("bm9wZQ=="));
});

test("event cache: JSON and archive formats round-trip", () => {
  const archive: any = { v: 1, pool: DEPLOYMENT.pool.toLowerCase(), to: 500, logs: [
    { k: "10:0", b: 10, i: 0, e: "NewCommitment", a: { commitment: "5", leafIndex: "0", encryptedOutput: "0x0102" }, tx: "0x" + "a".repeat(64) },
    { k: "10:0", b: 10, i: 0, e: "NewCommitment", a: { commitment: "5", leafIndex: "0", encryptedOutput: "0x0102" }, tx: "0x" + "a".repeat(64) },
    { k: "11:1", b: 11, i: 1, e: "NewNullifier", a: { nullifier: "77" }, tx: "0x" + "b".repeat(64) },
  ] };
  const c = PoolEventCache.fromArchive(archive);
  assert.equal(c.events.commitments.length, 1);
  assert.equal(c.events.commitments[0].block, 10n);
  assert.equal(c.to, 500n);
  const back = PoolEventCache.fromJSON(c.toJSON());
  assert.deepEqual(back.events.commitments[0].enc, Uint8Array.of(1, 2));
  assert.deepEqual(back.events.nullifiers, [77n]);
  assert.equal(back.to, 500n);
});
