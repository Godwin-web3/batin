// Copies build-time assets into public/: circuit artifacts (content-hashed names), the unmodified
// snarkjs browser build (GPL-3.0, served as a separate file with its licence), and self-hosted fonts.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
const here = (p) => new URL(p, import.meta.url).pathname;
const PUB = here("../public/");
// Live testnet pools are depth 20: serve legacy-depth20 artifacts as the
// current circuit. packages/circuits/build/ is the depth-27 mainnet
// candidate (real binaries, hash-pinned below), published separately for
// /bench/prove only. Cut over per pool when depth-27 pools deploy; never
// point depth-20 pools at depth-27 files. No decode/fallback paths: a
// missing or mismatched artifact fails the build instead of serving the
// wrong circuit.
const CIRC = here("../../../packages/circuits/legacy-depth20/");
const CANDIDATE = here("../../../packages/circuits/build/");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const pinned = (path, expectedSha, label) => {
  const buf = readFileSync(path);
  if (sha(buf) !== expectedSha) throw new Error(`${label} hash mismatch; refusing to serve wrong circuit`);
  return buf;
};
// Preview transport only: snapshot pushes cannot carry binary files, so the
// preview branch may carry hash-pinned base64 parts under depth27-artifacts/
// and may omit legacy-depth20 binaries that are byte-identical to the depth-20
// files already on main under build/. Every fallback is sha256-pinned below;
// a mismatch still fails the build. Remove before merging to main.
const pinnedAny = (paths, expectedSha, label) => {
  for (const path of paths) {
    if (!existsSync(path)) continue;
    const buf = readFileSync(path);
    if (sha(buf) === expectedSha) return buf;
  }
  throw new Error(`${label} missing or hash mismatch; refusing to serve wrong circuit`);
};
const pinnedArtifact = (name, directPath, expectedSha, label) => {
  const art = CANDIDATE + "depth27-artifacts/";
  if (existsSync(art + "manifest.json")) {
    const m = JSON.parse(readFileSync(art + "manifest.json", "utf8"))[name];
    if (m?.sha256 === expectedSha) {
      const b64 = m.parts.map((f) => readFileSync(art + f, "utf8")).join("").replace(/\s+/g, "");
      const buf = Buffer.from(b64, "base64");
      if (buf.length === m.bytes && sha(buf) === expectedSha) return buf;
      throw new Error(`${label} decode/hash mismatch; refusing to serve wrong circuit`);
    }
  }
  return pinned(directPath, expectedSha, label);
};

mkdirSync(PUB + "circuit", { recursive: true });
for (const f of readdirSync(PUB + "circuit")) rmSync(PUB + "circuit/" + f);
const wasm = pinnedAny([CIRC + "main_joinsplit.wasm", CANDIDATE + "main_joinsplit_js/main_joinsplit.wasm"],
  "e6b020ae70bc3a12c5ec70653ef1f08f43b9d441d263fd39203d75d3c8770ee4", "legacy depth-20 wasm");
const zkey = pinnedAny([CIRC + "joinsplit_final.zkey", CANDIDATE + "joinsplit_final.zkey"],
  "a1a6e0bc0bea479075095c831d6eb08c01f0f7477ca14a2e0df55c1448f74d4a", "legacy depth-20 zkey");
const vkey = readFileSync(CIRC + "verification_key.json");
const hw = sha(wasm), hz = sha(zkey);
writeFileSync(PUB + `circuit/joinsplit-${hw.slice(0, 12)}.wasm`, wasm);
writeFileSync(PUB + `circuit/joinsplit-${hz.slice(0, 12)}.zkey`, zkey);
writeFileSync(PUB + "circuit/verification_key.json", vkey);
// Depth-27 artifacts: bench + depth-27 pools (Base Sepolia redeploy).
const cwasm = pinnedArtifact("depth27.wasm", CANDIDATE + "main_joinsplit_js/main_joinsplit.wasm",
  "7c26260c970cf3f33cfdf66965ce172d0741ac68d779d6d24a8af7df1e387618", "depth-27 wasm");
const czkey = pinnedArtifact("depth27.zkey", CANDIDATE + "joinsplit_final.zkey",
  "150be03d53c9420ad632aaf8bf251d7bfc8f9b68bf6e72329d88ea8660a7faab", "depth-27 zkey");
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
// Depth-27 wallet manifest: pools redeployed at depth 27 (Base Sepolia
// 2026-12-21) prove with these artifacts; legacy pools keep the manifest
// above. The prover picks per pool depth — never mix sets.
const manifest27 = {
  wasm: { url: "/circuit/depth27.wasm", sha256: sha(cwasm), bytes: cwasm.length },
  zkey: { url: "/circuit/depth27.zkey", sha256: sha(czkey), bytes: czkey.length },
  note: "Depth-27 shield-dummy-only circuit, single-party testnet setup. NOT FOR PRODUCTION.",
};
writeFileSync(here("../lib/circuit-manifest-depth27.json"), JSON.stringify(manifest27, null, 2) + "\n");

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
