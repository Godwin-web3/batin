// Copies build-time assets into public/: circuit artifacts (content-hashed names), the unmodified
// snarkjs browser build (GPL-3.0, served as a separate file with its licence), and self-hosted fonts.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
const here = (p) => new URL(p, import.meta.url).pathname;
const PUB = here("../public/");
const CIRC = here("../../../packages/circuits/build/");
const sha = (b) => createHash("sha256").update(b).digest("hex");

mkdirSync(PUB + "circuit", { recursive: true });
for (const f of readdirSync(PUB + "circuit")) rmSync(PUB + "circuit/" + f);
const wasm = readFileSync(CIRC + "main_joinsplit_js/main_joinsplit.wasm");
const zkey = readFileSync(CIRC + "joinsplit_final.zkey");
const vkey = readFileSync(CIRC + "verification_key.json");
const hw = sha(wasm), hz = sha(zkey);
writeFileSync(PUB + `circuit/joinsplit-${hw.slice(0, 12)}.wasm`, wasm);
writeFileSync(PUB + `circuit/joinsplit-${hz.slice(0, 12)}.zkey`, zkey);
writeFileSync(PUB + "circuit/verification_key.json", vkey);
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
