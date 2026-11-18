// Writes the Gate 5 vectors: note encryption (Spec 8.3), keys + wrapping (Spec 9), links (Spec 10.1).
// Everything is deterministic (fixed seeds, e, salts, IVs), so re-running must be a no-op.
import { writeFileSync } from "node:fs";
import {
  deriveTag, FIELD, ASSET_SEI, ASSET_USDC, noteCommitment, ownerPub,
  encryptNote, KIND_NOTE, KIND_LINK, packPoint, B8, mul, add, IDENTITY, SUBORDER,
  deriveKeys, encodeAddress, passWrap, prfWrap, PRF_SALT, SCRYPT_PARAMS,
  linkKeys, linkNote, formatLink, toBE, bytesToHex, hex0x, concat, type Plaintext, type Point,
} from "../src/index.ts";
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

const OUT = (f: string) => new URL(`../../../test-vectors/${f}`, import.meta.url).pathname;
const POOL = "0x5ccd205eed235d74f31a3c350ece94af11e07e72";
const CHAIN = 1328n;
const bytes32 = (label: string) => sha256(utf8ToBytes(`gate5-vector/${label}`));
const scalar = (label: string) => deriveTag(`gate5-vector/${label}`) % SUBORDER;
const H = (b: Uint8Array) => hex0x(b);
const dec = (x: bigint) => x.toString();

// ------------------------------------------------------------------ note encryption
const recipient = deriveKeys(bytes32("recipient-seed"));
const other = deriveKeys(bytes32("other-seed"));
const positives: any[] = [];
const cases: { name: string; pt: Plaintext; ownerPub: bigint }[] = [
  { name: "sei-near-2^96", pt: { kind: KIND_NOTE, tokenId: ASSET_SEI, amount: (1n << 96n) - 1n, secret: deriveTag("gate5-vector/blinding-sei") }, ownerPub: recipient.ownerPub },
  { name: "usdc", pt: { kind: KIND_NOTE, tokenId: ASSET_USDC, amount: 1_234_567n, secret: deriveTag("gate5-vector/blinding-usdc") }, ownerPub: recipient.ownerPub },
  { name: "dummy-zero", pt: { kind: KIND_NOTE, tokenId: ASSET_USDC, amount: 0n, secret: deriveTag("gate5-vector/blinding-dummy") }, ownerPub: recipient.ownerPub },
];
const linkSecret = bytes32("link-secret");
const lk = linkKeys(linkSecret);
cases.push({ name: "link-note-to-sender", pt: { kind: KIND_LINK, tokenId: ASSET_USDC, amount: 1_000_000n, secret: BigInt("0x" + bytesToHex(linkSecret)) }, ownerPub: lk.ownerPub });

for (const c of cases) {
  const note = c.pt.kind === KIND_LINK
    ? { tokenId: c.pt.tokenId, amount: c.pt.amount, ownerPub: lk.ownerPub, blinding: lk.blinding }
    : { tokenId: c.pt.tokenId, amount: c.pt.amount, ownerPub: c.ownerPub, blinding: c.pt.secret };
  const cm = noteCommitment(note);
  const e = scalar(`e/${c.name}`);
  const enc = encryptNote(c.pt, recipient.viewPub, { chainId: CHAIN, pool: POOL, cm }, e);
  positives.push({
    name: c.name, viewKey: dec(recipient.viewKey), viewPub: H(packPoint(recipient.viewPub)), ownerPub: dec(c.ownerPub),
    e: dec(e), plaintext: { kind: c.pt.kind, tokenId: dec(c.pt.tokenId), amount: dec(c.pt.amount), secret: dec(c.pt.secret) },
    chainId: dec(CHAIN), pool: POOL, cm: dec(cm),
    E: H(packPoint(enc.E)), key: H(enc.key), nonce: H(enc.nonce), ad: H(enc.ad), output: H(enc.output),
  });
}
const base = positives[1];
const out = Uint8Array.from(Buffer.from(base.output.slice(2), "hex"));
const flip = (i: number) => { const b = Uint8Array.from(out); b[i] ^= 0x01; return H(b); };
const withE = (P: Point) => H(concat(Uint8Array.of(1), packPoint(P), out.subarray(33)));
const Ebase: Point = mul(B8, BigInt(base.e));
const LOW2: Point = [0n, FIELD - 1n]; // order-2 point (0, -1)
const negatives = [
  { name: "tag byte flipped", output: flip(112) },
  { name: "ciphertext byte flipped", output: flip(40) },
  { name: "ad: other pool", output: base.output, pool: "0x0000000000000000000000000000000000000001" },
  { name: "ad: other chain id", output: base.output, chainId: "1329" },
  { name: "ad: other commitment", output: base.output, cm: positives[0].cm },
  { name: "wrong view key", output: base.output, viewKey: dec(other.viewKey) },
  { name: "E not in prime subgroup", output: withE(add(Ebase, LOW2)) },
  { name: "E is the identity", output: withE(IDENTITY) },
  { name: "truncated (112 bytes)", output: H(out.subarray(0, 112)) },
  { name: "version byte 0x02", output: H(concat(Uint8Array.of(2), out.subarray(1))) },
].map((n) => ({ chainId: base.chainId, pool: base.pool, cm: base.cm, viewKey: base.viewKey, expect: "reject", ...n }));

writeFileSync(OUT("note-encryption.json"), JSON.stringify({
  description: "Batin note encryption (Spec v2.1 section 8): BabyJubJub ECDH -> HKDF-SHA256 -> ChaCha20-Poly1305, 113-byte output. Scalars/field elements are decimal strings; byte strings are 0x-hex. Points are packed (circomlib/EIP-2494 format).",
  constants: { salt: "sei-private-pay/v1/note-enc", adLabel: "spp-note-v1", subgroupOrder: dec(SUBORDER) },
  positive: positives,
  negative: negatives,
  selfCheckMismatch: { note: "ciphertext built for positive[1].cm but submitted with positive[0].cm must fail the self-check", builtFor: base.cm, submittedWith: positives[0].cm },
}, null, 2) + "\n");

// ------------------------------------------------------------------ keys + wrapping
const seed = bytes32("account-seed");
const k = deriveKeys(seed);
const passphrase = "correct horse battery staple";
const pw = await passWrap(seed, passphrase, { salt: bytes32("scrypt-salt").slice(0, 16), iv: bytes32("pass-iv").slice(0, 12) });
const prfOutput = bytes32("prf-output");
const credentialId = bytes32("credential-id").slice(0, 16);
const prfw = await prfWrap(seed, prfOutput, credentialId, bytes32("prf-iv").slice(0, 12));
writeFileSync(OUT("keys.json"), JSON.stringify({
  description: "Batin account keys and seed wrapping (Spec v2.1 section 9). base64url for wrapped blobs.",
  seed: H(seed),
  spendKey: dec(k.spendKey), viewKey: dec(k.viewKey), ownerPub: dec(k.ownerPub), viewPub: H(packPoint(k.viewPub)),
  address: encodeAddress({ ownerPub: k.ownerPub, viewPub: k.viewPub }),
  prfSalt: H(PRF_SALT),
  prfWrap: { prfOutput: H(prfOutput), credentialId: H(credentialId), ...prfw },
  passWrap: { passphrase, scrypt: SCRYPT_PARAMS, ...pw },
}, null, 2) + "\n");

// ------------------------------------------------------------------ links
const link = { chainId: CHAIN, pool: POOL, tokenId: ASSET_USDC, amount: 1_000_000n, linkSecret };
writeFileSync(OUT("links.json"), JSON.stringify({
  description: "Batin claim link (Spec v2.1 section 10.1). The secret lives only in the URL fragment.",
  linkSecret: H(linkSecret), chainId: dec(CHAIN), pool: POOL, tokenId: dec(link.tokenId), amount: dec(link.amount),
  url: formatLink(link),
  paymentSpendKey: dec(lk.spendKey), blinding: dec(lk.blinding), ownerPub: dec(ownerPub(lk.spendKey)),
  commitment: dec(noteCommitment(linkNote(link))),
}, null, 2) + "\n");
console.log("wrote note-encryption.json, keys.json, links.json");
