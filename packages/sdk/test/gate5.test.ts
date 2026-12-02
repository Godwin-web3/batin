// Gate 5: note encryption, keys/wrapping, links, scanning, tx building.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeCrypto from "node:crypto";
import { buildBabyjub } from "circomlibjs"; // GPL-3.0: test-only cross-check, never shipped
import {
  FIELD, ASSET_USDC, ASSET_SEI, noteCommitment, nullifier, deriveTag,
  encryptNote, decryptNote, selfCheck, SelfCheckError, KIND_NOTE, KIND_LINK, associatedData,
  packPoint, unpackPoint, B8, mul, add, IDENTITY, SUBORDER, randomScalar,
  deriveKeys, generateSeed, encodeAddress, decodeAddress, passWrap, passUnwrap, prfWrap, prfUnwrap, makeBackup, restoreBackup, PRF_SALT,
  linkKeys, linkNote, linkCommitment, newLink, formatLink, parseLink,
  formatRequest, parseRequest, requestFor, matchAsks, REQUEST_LABEL_MAX,
  scanEvents, buildTx, planShield, planPay, planClaim, planUnshield, selectNotes, provedTxToJSON, provedTxFromJSON,
  from0x, hex0x, toBE, toLE, b64url, fromB64url, bytesToHex,
  type PoolEvents, type Point,
} from "../src/index.ts";

const V = (f: string) => JSON.parse(readFileSync(new URL(`../../../test-vectors/${f}`, import.meta.url), "utf8"));
const enc = V("note-encryption.json");
const keysV = V("keys.json");
const linksV = V("links.json");

// ------------------------------------------------------------------ BabyJubJub
test("packPoint matches circomlibjs for 20 random multiples of B8", async () => {
  const bj = await buildBabyjub();
  for (let i = 0; i < 20; i++) {
    const k = randomScalar();
    const ours = packPoint(mul(B8, k));
    const theirs = bj.packPoint(bj.mulPointEscalar(bj.Base8, k));
    assert.equal(bytesToHex(ours), bytesToHex(theirs));
    const P = unpackPoint(ours)!;
    assert.deepEqual(P, mul(B8, k));
  }
});

test("unpackPoint rejects y >= r, identity, low-order, non-subgroup, non-canonical sign, bad length", () => {
  const P = mul(B8, 12345n);
  assert.equal(unpackPoint(toLE(FIELD, 32)), null, "y = r");
  assert.equal(unpackPoint(packPoint(IDENTITY)), null, "identity");
  assert.equal(unpackPoint(packPoint([0n, FIELD - 1n])), null, "order-2 point");
  assert.equal(unpackPoint(packPoint(add(P, [0n, FIELD - 1n]))), null, "P + low-order");
  const zeroSign = toLE(1n, 32);
  zeroSign[31] |= 0x80; // x = 0 with sign bit set
  assert.equal(unpackPoint(zeroSign), null, "non-canonical sign");
  assert.equal(unpackPoint(new Uint8Array(31)), null, "short");
  assert.ok(unpackPoint(packPoint(P)));
  let nonResidue = 0;
  for (let y = 2n; y < 40n; y++) if (unpackPoint(toLE(y, 32)) === null) nonResidue++;
  assert.ok(nonResidue > 0);
});

// ------------------------------------------------------------------ note encryption vectors
const bindOf = (v: any) => ({ chainId: BigInt(v.chainId), pool: v.pool, cm: BigInt(v.cm) });

test("positive vectors: re-encrypt byte-identical, decrypt, and pass the self-check", () => {
  assert.equal(enc.positive.length, 4);
  for (const v of enc.positive) {
    const pt = { kind: v.plaintext.kind, tokenId: BigInt(v.plaintext.tokenId), amount: BigInt(v.plaintext.amount), secret: BigInt(v.plaintext.secret) };
    const Vp = unpackPoint(from0x(v.viewPub))!;
    const e = encryptNote(pt, Vp, bindOf(v), BigInt(v.e));
    assert.equal(hex0x(e.output), v.output, v.name);
    assert.equal(e.output.length, 113);
    assert.equal(hex0x(e.key), v.key);
    assert.equal(hex0x(e.nonce), v.nonce);
    assert.equal(hex0x(e.ad), v.ad);
    assert.equal(hex0x(packPoint(e.E)), v.E);
    const d = decryptNote(from0x(v.output), BigInt(v.viewKey), bindOf(v));
    assert.deepEqual(d, pt);
    selfCheck(e, Vp, BigInt(v.ownerPub), bindOf(v), pt, BigInt(v.viewKey));
  }
});

test("independent cross-check: node:crypto HKDF + ChaCha20-Poly1305 open every positive vector", () => {
  for (const v of enc.positive) {
    const out = from0x(v.output);
    const E = unpackPoint(out.subarray(1, 33))!;
    const S = mul(E, BigInt(v.viewKey));
    const okm = new Uint8Array(nodeCrypto.hkdfSync("sha256", packPoint(S), Buffer.from("sei-private-pay/v1/note-enc"), Buffer.concat([out.subarray(1, 33), from0x(v.viewPub)]), 44));
    assert.equal(hex0x(okm.subarray(0, 32)), v.key);
    const d = nodeCrypto.createDecipheriv("chacha20-poly1305", okm.subarray(0, 32), okm.subarray(32, 44), { authTagLength: 16 });
    d.setAAD(from0x(v.ad), { plaintextLength: 64 });
    d.setAuthTag(out.subarray(97));
    const pt = Buffer.concat([d.update(out.subarray(33, 97)), d.final()]);
    assert.equal(pt.length, 64);
    assert.equal(pt[0], v.plaintext.kind);
    assert.equal(BigInt("0x" + pt.subarray(2, 14).toString("hex")), BigInt(v.plaintext.amount));
  }
});

test("negative vectors all fail closed (10 cases)", () => {
  assert.equal(enc.negative.length, 10);
  for (const n of enc.negative) {
    assert.equal(decryptNote(from0x(n.output), BigInt(n.viewKey), bindOf(n)), null, n.name);
  }
});

test("self-check fails for a ciphertext built for one commitment and submitted with another", () => {
  const v = enc.positive[1];
  const pt = { kind: KIND_NOTE, tokenId: BigInt(v.plaintext.tokenId), amount: BigInt(v.plaintext.amount), secret: BigInt(v.plaintext.secret) };
  const Vp = unpackPoint(from0x(v.viewPub))!;
  const e = encryptNote(pt, Vp, bindOf(v), BigInt(v.e));
  assert.throws(() => selfCheck(e, Vp, BigInt(v.ownerPub), { ...bindOf(v), cm: BigInt(enc.selfCheckMismatch.submittedWith) }, pt), SelfCheckError);
  // wrong ephemeral scalar kept in memory
  assert.throws(() => selfCheck({ ...e, e: e.e + 1n }, Vp, BigInt(v.ownerPub), bindOf(v), pt), SelfCheckError);
  // tampered output
  const bad = Uint8Array.from(e.output);
  bad[50] ^= 1;
  assert.throws(() => selfCheck({ ...e, output: bad }, Vp, BigInt(v.ownerPub), bindOf(v), pt), SelfCheckError);
  // wrong intended owner
  assert.throws(() => selfCheck(e, Vp, BigInt(v.ownerPub) + 1n, bindOf(v), pt), SelfCheckError);
});

test("ad layout: label || chainId(32) || pool(20) || cm(32)", () => {
  const ad = associatedData({ chainId: 1328n, pool: "0x" + "ab".repeat(20), cm: 7n });
  assert.equal(ad.length, 11 + 32 + 20 + 32);
});

// ------------------------------------------------------------------ keys
test("key derivation vector and address round trip", () => {
  const k = deriveKeys(from0x(keysV.seed));
  assert.equal(k.spendKey.toString(), keysV.spendKey);
  assert.equal(k.viewKey.toString(), keysV.viewKey);
  assert.equal(k.ownerPub.toString(), keysV.ownerPub);
  assert.equal(hex0x(packPoint(k.viewPub)), keysV.viewPub);
  assert.equal(encodeAddress(k), keysV.address);
  const a = decodeAddress(keysV.address);
  assert.equal(a.ownerPub, k.ownerPub);
  assert.deepEqual(a.viewPub, k.viewPub);
  const chars = keysV.address.split("");
  chars[20] = chars[20] === "A" ? "B" : "A";
  assert.throws(() => decodeAddress(chars.join("")));
  assert.equal(hex0x(PRF_SALT), keysV.prfSalt);
  assert.ok(k.viewKey > 0n && k.viewKey < SUBORDER);
});

test("PRF wrap vector, passphrase wrap vector (scrypt N=2^17), and fail-closed unwraps", async () => {
  const seed = from0x(keysV.seed);
  const w = keysV.prfWrap;
  const again = await prfWrap(seed, from0x(w.prfOutput), from0x(w.credentialId), fromB64url(w.iv));
  assert.equal(again.ct, w.ct);
  assert.deepEqual(await prfUnwrap(w, from0x(w.prfOutput), from0x(w.credentialId)), seed);
  await assert.rejects(prfUnwrap(w, from0x(w.prfOutput), new Uint8Array(16)));
  const p = keysV.passWrap;
  assert.equal(p.N, 2 ** 17);
  assert.deepEqual(await passUnwrap(p, p.passphrase), seed);
  await assert.rejects(passUnwrap(p, p.passphrase + "x"));
  await assert.rejects(passUnwrap({ ...p, N: 2 ** 22 }, p.passphrase));
  await assert.rejects(passUnwrap({ ...p, N: 2 ** 17 + 1 }, p.passphrase));
  await assert.rejects(passUnwrap({ ...p, salt: "AA" }, p.passphrase));
  // cross-check the AES-GCM layer with node:crypto
  const key = nodeCrypto.scryptSync(p.passphrase, fromB64url(p.salt), 32, { N: p.N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  const ct = fromB64url(p.ct);
  const d = nodeCrypto.createDecipheriv("aes-256-gcm", key, fromB64url(p.iv));
  d.setAAD(Buffer.from("spp-seed-v1pass"));
  d.setAuthTag(ct.subarray(ct.length - 16));
  assert.deepEqual(new Uint8Array(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()])), seed);
});

test("backup file: passphrase and passkey restore, wrong secrets rejected", async () => {
  const seed = generateSeed();
  const prf = { credentialId: generateSeed().slice(0, 16), prfOutput: generateSeed() };
  const file = await makeBackup(seed, "a long enough passphrase", prf, 2 ** 14);
  const json = JSON.parse(JSON.stringify(file));
  assert.deepEqual(await restoreBackup(json, { passphrase: "a long enough passphrase" }), seed);
  assert.deepEqual(await restoreBackup(json, { prfOutput: prf.prfOutput }), seed);
  await assert.rejects(restoreBackup(json, { passphrase: "wrong passphrase!!" }));
  await assert.rejects(restoreBackup(json, { prfOutput: generateSeed() }));
  await assert.rejects(makeBackup(seed, "short"));
});

// ------------------------------------------------------------------ links
test("link vector: format, parse, derived keys and commitment", () => {
  const l = parseLink(linksV.url);
  assert.equal(hex0x(l.linkSecret), linksV.linkSecret);
  assert.equal(l.amount.toString(), linksV.amount);
  assert.equal(formatLink(l, "https://batin.vercel.app"), linksV.url);
  const k = linkKeys(l.linkSecret);
  assert.equal(k.spendKey.toString(), linksV.paymentSpendKey);
  assert.equal(k.blinding.toString(), linksV.blinding);
  assert.equal(linkCommitment(l).toString(), linksV.commitment);
  assert.equal(linksV.url.split(".").pop().length, 60);
  assert.throws(() => parseLink(linksV.url.replace("#v1.", "#v2.")));
  assert.throws(() => parseLink(linksV.url.slice(0, -1)));
  const fresh = newLink(1328n, "0x" + "11".repeat(20), ASSET_SEI, 5n);
  assert.deepEqual(parseLink(formatLink(fresh)), fresh);
});

test("payment request: round trip, open amount, label, and it is not a claim link", () => {
  const who = deriveKeys(from0x(keysV.seed));
  const pool = "0x" + "ab".repeat(20);
  const asked = requestFor(encodeAddress(who), 1328n, pool, { tokenId: ASSET_USDC, amount: 1_500_000n, label: "  dinner\u0000  " });
  assert.equal(asked.label, "dinner");
  const url = formatRequest(asked, "https://pay.example");
  assert.ok(url.startsWith("https://pay.example/r#v1.1328."));
  assert.equal(url.includes("?"), false);
  const back = parseRequest(url);
  assert.equal(back.amount, 1_500_000n);
  assert.equal(back.tokenId, ASSET_USDC);
  assert.equal(back.label, "dinner");
  assert.equal(back.pool, pool);
  assert.equal(encodeAddress(back.address), encodeAddress(who));
  assert.deepEqual(parseRequest(formatRequest(back)), back);

  const open = parseRequest(formatRequest(requestFor(who, 1328n, pool)));
  assert.equal(open.amount, 0n);
  assert.equal(open.tokenId, 0n);
  assert.equal(open.label, "");

  const noted = requestFor(who, 1328n, pool, { label: "باطن" });
  assert.equal(parseRequest(formatRequest(noted)).label, "باطن");

  assert.throws(() => requestFor(who, 1328n, pool, { amount: 1n }));
  assert.throws(() => requestFor(who, 1328n, pool, { tokenId: 9n, amount: 1n }));
  assert.throws(() => requestFor(who, 1328n, pool, { label: "x".repeat(REQUEST_LABEL_MAX + 1) }));
  assert.throws(() => parseLink(url));
  assert.throws(() => parseRequest(linksV.url));
  const payload = fromB64url(url.slice(url.lastIndexOf(".") + 1));
  payload[50] ^= 0xff;
  const tampered = url.slice(0, url.lastIndexOf(".") + 1) + b64url(payload);
  assert.throws(() => parseRequest(tampered));
});

test("payment request: a new note pays one ask, and a shared amount is not guessed", () => {
  const ask = (id: string, amount: string, after = 10): Parameters<typeof matchAsks>[0][number] => ({
    id, at: "t", asset: 2, amount, label: id, afterLeaf: after, anchored: true,
  });
  const note = (commitment: string, leafIndex: number, amount: string) => ({ commitment, leafIndex, tokenId: 2 as const, amount });

  const one = matchAsks([ask("dinner", "5000000")], [note("a", 4, "5000000"), note("b", 12, "5000000")], new Set());
  assert.equal(one.newlyPaid.length, 1);
  assert.equal(one.newlyPaid[0].paidCommitment, "b");
  assert.equal(one.ambiguous.length, 0);
  const again = matchAsks(one.asks, [note("a", 4, "5000000"), note("b", 12, "5000000")], new Set());
  assert.equal(again.newlyPaid.length, 0);

  const clash = matchAsks([ask("dinner", "5000000"), ask("rent", "5000000")], [note("b", 12, "5000000")], new Set());
  assert.equal(clash.newlyPaid.length, 0);
  assert.equal(clash.asks.every((a) => !a.paidCommitment), true);
  assert.deepEqual(clash.ambiguous, [{ asset: 2, amount: "5000000", requests: 2, notes: 1 }]);

  const own = matchAsks([ask("dinner", "5000000")], [note("b", 12, "5000000")], new Set(["b"]));
  assert.equal(own.newlyPaid.length, 0);

  const open = matchAsks([{ ...ask("x", "0"), asset: 0, amount: "0" }], [note("b", 12, "5000000")], new Set());
  assert.equal(open.newlyPaid.length, 0);

  const fresh = matchAsks([{ ...ask("dinner", "5000000"), anchored: false, afterLeaf: -1 }], [note("a", 4, "5000000")], new Set());
  assert.equal(fresh.newlyPaid.length, 0);
  assert.equal(fresh.asks[0].anchored, true);
  assert.equal(fresh.asks[0].afterLeaf, 4);

  // Created while a sync is already reading: history stays at the old floor, a note above it pays.
  const raced = matchAsks(
    [{ ...ask("dinner", "5000000"), anchored: false, afterLeaf: -1 }],
    [note("a", 4, "5000000"), note("b", 12, "5000000")],
    new Set(),
    4,
  );
  assert.equal(raced.newlyPaid.length, 1);
  assert.equal(raced.newlyPaid[0].paidCommitment, "b");
  assert.equal(raced.asks[0].anchored, true);
  assert.equal(raced.asks[0].afterLeaf, 4);
});

test("base64url round trips", () => {
  for (let n = 0; n < 50; n++) {
    const b = generateSeed().slice(0, n % 33);
    assert.deepEqual(fromB64url(b64url(b)), b);
  }
});

// ------------------------------------------------------------------ scanning + tx building
const CHAIN = 1328n;
const POOL = "0x5ccd205eed235d74f31a3c350ece94af11e07e72";

/** Simulates the pool: applies a built tx's outputs as the contract would emit them. */
function emptyEvents(): PoolEvents {
  return { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] };
}

test("scan: shield -> approve -> pay via link -> claim, with foreign and placeholder ciphertexts ignored", () => {
  const alice = deriveKeys(generateSeed());
  const bob = deriveKeys(generateSeed());
  const mallory = deriveKeys(generateSeed());
  const ev = emptyEvents();
  const leaves = () => ev.commitments.map((c) => c.cm);

  // a placeholder (Gate 4 style) note from someone else
  ev.commitments.push({ cm: 111n, leafIndex: 0, enc: new Uint8Array(113).fill(7) }, { cm: 112n, leafIndex: 1, enc: new Uint8Array(0) });

  const sh = buildTx(planShield(alice, ASSET_USDC, 2_000_000n), alice, leaves(), CHAIN, POOL);
  ev.deposits.push({ id: 0n, depositor: "0xA", assetId: ASSET_USDC, amount: 2_000_000n, c0: sh.witness.commitments[0], c1: sh.witness.commitments[1], enc0: sh.ciphertexts[0], enc1: sh.ciphertexts[1] });
  let s = scanEvents(ev, alice, CHAIN, POOL);
  assert.equal(s.deposits[0].state, "pending");
  assert.equal(s.deposits[0].mine, true);
  assert.equal(s.balances["2"], undefined, "pending deposits are not balance");
  ev.approved.push({ id: 0n, firstLeafIndex: 2n });
  ev.commitments.push({ cm: sh.witness.commitments[0], leafIndex: 2, enc: new Uint8Array(0) }, { cm: sh.witness.commitments[1], leafIndex: 3, enc: new Uint8Array(0) });
  s = scanEvents(ev, alice, CHAIN, POOL);
  assert.equal(s.balances["2"], 2_000_000n);
  assert.equal(s.notes.length, 2); // value note + zero dummy
  assert.equal(scanEvents(ev, mallory, CHAIN, POOL).notes.length, 0);

  // pay 1.5 USDC via link
  const link = newLink(CHAIN, POOL, ASSET_USDC, 1_500_000n);
  const pay = buildTx(planPay(alice, s.notes, ASSET_USDC, 1_500_000n, { kind: "link", link }), alice, leaves(), CHAIN, POOL);
  ev.nullifiers.push(...pay.witness.nullifiers);
  ev.commitments.push({ cm: pay.witness.commitments[0], leafIndex: 4, enc: pay.ciphertexts[0] }, { cm: pay.witness.commitments[1], leafIndex: 5, enc: pay.ciphertexts[1] });
  s = scanEvents(ev, alice, CHAIN, POOL);
  assert.equal(s.balances["2"], 500_000n);
  const out = s.notes.find((n) => n.kind === "link")!;
  assert.ok(out, "sender sees its outgoing link after recovery");
  assert.equal(out.spent, false);
  assert.deepEqual(out.linkSecret, link.linkSecret);

  // bob claims (link note at leaf 4)
  assert.equal(s.leaves.indexOf(linkCommitment(link)), 4);
  const cl = buildTx(planClaim(bob, link, 4), bob, leaves(), CHAIN, POOL);
  ev.nullifiers.push(...cl.witness.nullifiers);
  ev.commitments.push({ cm: cl.witness.commitments[0], leafIndex: 6, enc: cl.ciphertexts[0] }, { cm: cl.witness.commitments[1], leafIndex: 7, enc: cl.ciphertexts[1] });
  const b = scanEvents(ev, bob, CHAIN, POOL);
  assert.equal(b.balances["2"], 1_500_000n);
  const a = scanEvents(ev, alice, CHAIN, POOL);
  assert.equal(a.notes.find((n) => n.kind === "link")!.spent, true, "sender sees the link as claimed");
  assert.equal(cl.witness.nullifiers[0], nullifier(linkCommitment(link), 4n, linkKeys(link.linkSecret).spendKey));

  // unshield from bob with a fee
  const un = buildTx(planUnshield(bob, b.notes, ASSET_USDC, 1_000_000n, "0x" + "22".repeat(20), 100_000n, "0x" + "33".repeat(20)), bob, leaves(), CHAIN, POOL);
  assert.equal(un.witness.publicSignals[6], 100_000n);
  assert.equal(un.witness.publicSignals[5], FIELD - 1_000_000n);
});

test("coin selection and planner guards", () => {
  const me = deriveKeys(generateSeed());
  const mk = (amount: bigint, i: number) => ({ note: { tokenId: ASSET_USDC, amount, ownerPub: me.ownerPub, blinding: BigInt(i) }, spendKey: me.spendKey, leafIndex: i, commitment: 0n, nullifier: BigInt(i), spent: false, kind: "note" as const });
  const notes = [mk(5n, 0), mk(3n, 1), mk(10n, 2)];
  assert.equal(selectNotes(notes, ASSET_USDC, 4n)[0].note.amount, 5n);
  assert.equal(selectNotes(notes, ASSET_USDC, 14n).length, 2);
  assert.throws(() => selectNotes(notes, ASSET_USDC, 16n));
  assert.throws(() => selectNotes(notes, ASSET_SEI, 1n));
  assert.throws(() => planUnshield(me, notes, ASSET_USDC, 1n, "0x" + "22".repeat(20), 1n));
});

test("ProvedTx JSON wire format round trips", () => {
  const t: any = {
    kind: "transfer", proof: { a: [1n, 2n], b: [[3n, 4n], [5n, 6n]], c: [7n, 8n] }, publicSignals: Array.from({ length: 12 }, (_, i) => BigInt(i)),
    nullifiers: [9n, 10n], commitments: [11n, 12n], extAmount: -5n, fee: 1n, publicAssetId: 2n,
    ext: { recipient: "0x1", relayer: "0x2", encryptedOutput0Hex: "0x00", encryptedOutput1Hex: "0x01" }, proveMs: 3,
  };
  assert.deepEqual(provedTxFromJSON(JSON.parse(JSON.stringify(provedTxToJSON(t)))), t);
});
