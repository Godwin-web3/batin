// Copies build-time assets into public/: circuit artifacts (content-hashed names), the unmodified
// snarkjs browser build (GPL-3.0, served as a separate file with its licence), and self-hosted fonts.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from "node:fs";
// TEMPORARY (depth27 preview push): depth-27 binaries travel as base64 text
// in packages/circuits/build/depth27-artifacts/ because the push route used
// for this branch cannot carry binary files. Decoded + sha256-verified below.
// Before merging to main, replace with real binaries via a normal git push
// and delete this decoding path. See docs/depth27-antispam.md.
import { createHash } from "node:crypto";
const here = (p) => new URL(p, import.meta.url).pathname;
const PUB = here("../public/");
// Live testnet pools are depth 20: serve legacy-depth20 artifacts as the
// current circuit. packages/circuits/build/ is the depth-27 mainnet
// candidate, published separately for /bench/prove only. Cut over per pool
// when depth-27 pools deploy; never point depth-20 pools at depth-27 files.
const CIRC = here("../../../packages/circuits/legacy-depth20/");
const CANDIDATE = here("../../../packages/circuits/build/");
const sha = (b) => createHash("sha256").update(b).digest("hex");

mkdirSync(PUB + "circuit", { recursive: true });
for (const f of readdirSync(PUB + "circuit")) rmSync(PUB + "circuit/" + f);
// Legacy depth-20 binaries are byte-identical to the artifacts already on
// main under packages/circuits/build/ (sha256 pinned below), so the preview
// branch does not re-push them: if legacy-depth20/ has no binaries, fall
// back to build/ and refuse anything that is not the pinned depth-20 file.
const LEGACY_SHA = {
  wasm: "e6b020ae70bc3a12c5ec70653ef1f08f43b9d441d263fd39203d75d3c8770ee4",
  zkey: "a1a6e0bc0bea479075095c831d6eb08c01f0f7477ca14a2e0df55c1448f74d4a",
};
const legacyFile = (name, fallback) => {
  const primary = CIRC + name;
  const buf = readFileSync(existsSync(primary) ? primary : fallback);
  const kind = name.endsWith(".wasm") ? "wasm" : "zkey";
  if (sha(buf) !== LEGACY_SHA[kind]) throw new Error(`legacy depth-20 ${name} hash mismatch; refusing to serve wrong circuit`);
  return buf;
};
const wasm = legacyFile("main_joinsplit.wasm", CANDIDATE + "main_joinsplit_js/main_joinsplit.wasm");
const zkey = legacyFile("joinsplit_final.zkey", CANDIDATE + "joinsplit_final.zkey");
const vkey = readFileSync(CIRC + "verification_key.json");
const hw = sha(wasm), hz = sha(zkey);
writeFileSync(PUB + `circuit/joinsplit-${hw.slice(0, 12)}.wasm`, wasm);
writeFileSync(PUB + `circuit/joinsplit-${hz.slice(0, 12)}.zkey`, zkey);
writeFileSync(PUB + "circuit/verification_key.json", vkey);
// Depth-27 candidate (bench only, not used by the wallet prover).
const ART = CANDIDATE + "depth27-artifacts/";
const decodeArtifact = (name, directPath) => {
  if (existsSync(ART + "manifest.json")) {
    const m = JSON.parse(readFileSync(ART + "manifest.json", "utf8"))[name];
    const b64 = m.parts.map((f) => readFileSync(ART + f, "utf8")).join("").replace(/\s+/g, "");
    const buf = Buffer.from(b64, "base64");
    if (buf.length !== m.bytes || sha(buf) !== m.sha256) throw new Error(`depth27 ${name} decode/hash mismatch`);
    return buf;
  }
  return readFileSync(directPath);
};
const cwasm = decodeArtifact("depth27.wasm", CANDIDATE + "main_joinsplit_js/main_joinsplit.wasm");
const czkey = decodeArtifact("depth27.zkey", CANDIDATE + "joinsplit_final.zkey");
writeFileSync(PUB + "circuit/depth27.wasm", cwasm);
writeFileSync(PUB + "circuit/depth27.zkey", czkey);
if (existsSync(CANDIDATE + "depth27-bench-witness.json")) {
  copyFileSync(CANDIDATE + "depth27-bench-witness.json", PUB + "circuit/depth27-witness.json");
}
if (existsSync(CIRC + "bench-witness.json")) {
  copyFileSync(CIRC + "bench-witness.json", PUB + "circuit/depth20-witness.json");
}
// Bench manifest: /bench/prove measures depth 20 vs 27 through the real
// proving worker, so it needs the same hash-pinned artifact descriptors the
// wallet prover uses, for both depths.
const benchManifest = {
  depth20: {
    wasm: { url: `/circuit/joinsplit-${hw.slice(0, 12)}.wasm`, sha256: hw, bytes: wasm.length },
    zkey: { url: `/circuit/joinsplit-${hz.slice(0, 12)}.zkey`, sha256: hz, bytes: zkey.length },
    witnessUrl: "/circuit/depth20-witness.json",
  },
  depth27: {
    wasm: { url: "/circuit/depth27.wasm", sha256: sha(cwasm), bytes: cwasm.length },
    zkey: { url: "/circuit/depth27.zkey", sha256: sha(czkey), bytes: czkey.length },
    witnessUrl: "/circuit/depth27-witness.json",
  },
};
writeFileSync(PUB + "circuit/bench-manifest.json", JSON.stringify(benchManifest, null, 2) + "\n");
// Retired first pool (0x5cCd…7E72): keep its proving files at their old URLs so batin-sdk 0.2.0 can still withdraw from it.
const LEGACY = here("../../../packages/circuits/legacy-v1/");
for (const f of readdirSync(LEGACY)) if (/\.(wasm|zkey)$/.test(f)) copyFileSync(LEGACY + f, PUB + "circuit/" + f);
copyFileSync(LEGACY + "verification_key.json", PUB + "circuit/verification_key-v1.json");
const manifest = {
  wasm: { url: `/circuit/joinsplit-${hw.slice(0, 12)}.wasm`, sha256: hw, bytes: wasm.length },
  zkey: { url: `/circuit/joinsplit-${hz.slice(0, 12)}.zkey`, sha256: hz, bytes: zkey.length },
  note: "Hackathon/testnet-only trusted setup. NOT FOR PRODUCTION. See /docs/trusted-setup.",
};
writeFileSync(here("../lib/circuit-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

mkdirSync(PUB + "vendor", { recursive: true });
copyFileSync(here("../node_modules/snarkjs/build/snarkjs.min.js"), PUB + "vendor/snarkjs-0.7.4.min.js");
copyFileSync(here("../node_modules/snarkjs/COPYING"), PUB + "vendor/snarkjs-COPYING.txt");

mkdirSync(PUB + "fonts", { recursive: true });
const FS = here("../node_modules/@fontsource/");
const fonts = [
  ["newsreader/files/newsreader-latin-400-normal.woff2", "newsreader-400.woff2"],
  ["newsreader/files/newsreader-latin-400-italic.woff2", "newsreader-400-italic.woff2"],
  ["newsreader/files/newsreader-latin-500-normal.woff2", "newsreader-500.woff2"],
  ["ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2", "plex-sans-400.woff2"],
  ["ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2", "plex-sans-500.woff2"],
  ["ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2", "plex-sans-600.woff2"],
  ["ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2", "plex-mono-400.woff2"],
  ["ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2", "plex-mono-500.woff2"],
  ["ibm-plex-sans-arabic/files/ibm-plex-sans-arabic-arabic-400-normal.woff2", "plex-sans-arabic-400.woff2"],
];
for (const [src, dst] of fonts) copyFileSync(FS + src, PUB + "fonts/" + dst);
for (const [pkg, name] of [["newsreader", "Newsreader"], ["ibm-plex-sans", "IBM-Plex"]]) {
  const lic = FS + pkg + "/LICENSE";
  if (existsSync(lic)) copyFileSync(lic, PUB + `fonts/${name}-OFL.txt`);
}
console.log("assets ready", manifest.wasm.url, manifest.zkey.url);
