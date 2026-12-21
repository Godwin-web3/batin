// Batin brand asset builder. Draws the mark from geometry, sets the wordmark from Newsreader Medium
// outlines (OFL) with the tittle of the i moved below the baseline as a nuqta, and renders PNG/ICO/OG.
// Usage: node scripts/brand.mjs   (writes ../../brand and public/brand, public/icons, public/og)
import opentype from "opentype.js";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";
import { execFileSync } from "node:child_process";

const ROOT = new URL("../../../brand/", import.meta.url).pathname;
const PUB = new URL("../public/", import.meta.url).pathname;
for (const d of [ROOT + "svg", ROOT + "png", ROOT + "og", PUB + "brand", PUB + "icons", PUB + "og"]) mkdirSync(d, { recursive: true });

export const C = {
  paper: "#F4F1EA", paper2: "#EAE6DC", rule: "#D6D0C3", stone: "#6B665C", ink: "#14130F", rubric: "#A8361C",
  night: "#121110", night2: "#1B1A17", nightRule: "#34312B", nightStone: "#A39D90", bone: "#ECE7DC", ember: "#E06A48",
  // the app's ground since the sky/oxblood redesign: icons, favicons and splash sit on oxblood
  ox: "#3A171A", lit: "#F5E6E2", coral: "#F0835F",
};
const f3 = (n) => +n.toFixed(3);
const loadFont = (p) => { const b = readFileSync(p); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const FS = "node_modules/@fontsource/";
const fonts = {
  serif: loadFont(FS + "newsreader/files/newsreader-latin-500-normal.woff"),
  serif4: loadFont(FS + "newsreader/files/newsreader-latin-400-normal.woff"),
  sans: loadFont(FS + "ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff"),
  sans5: loadFont(FS + "ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff"),
  mono: loadFont(FS + "ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff"),
};

// ------------------------------------------------------------------ mark
// The bowl of the letter ba (the first letter of batin) and its single dot, which sits BELOW the line.
// The line is the surface the chain shows (zahir); the dot is what sits beneath it (batin).
// Grid: 64 units. Stroke 5.6. Corner radius 8 (centreline). Pen-cut terminals slanted 2.2 units.
export function mark({ L = 9, Rx = 55, base = 38, R = 8, w = 5.6, lTop = 26, rTop = 19, slant = 2.2, nq = 4.4, gap = 6.5 } = {}) {
  const h = w / 2, ro = R + h, ri = R - h, cy = base - R;
  const tray = [
    `M${f3(L - h)} ${f3(lTop - slant)}`, `V${f3(cy)}`, `A${f3(ro)} ${f3(ro)} 0 0 0 ${f3(L + R)} ${f3(base + h)}`, `H${f3(Rx - R)}`,
    `A${f3(ro)} ${f3(ro)} 0 0 0 ${f3(Rx + h)} ${f3(cy)}`, `V${f3(rTop)}`, `L${f3(Rx - h)} ${f3(rTop + slant)}`, `V${f3(cy)}`,
    `A${f3(ri)} ${f3(ri)} 0 0 1 ${f3(Rx - R)} ${f3(base - h)}`, `H${f3(L + R)}`, `A${f3(ri)} ${f3(ri)} 0 0 1 ${f3(L + h)} ${f3(cy)}`, `V${f3(lTop)}`, "Z",
  ].join("");
  const cx = (L + Rx) / 2, ny = base + h + gap + nq * 1.08;
  const nuqta = rhombus(cx, ny, nq);
  return { tray, nuqta, bbox: [L - h, rTop, Rx + h, ny + nq * 1.08] };
}
function rhombus(cx, cy, r) {
  return `M${f3(cx)} ${f3(cy - r * 1.08)}L${f3(cx + r)} ${f3(cy)}L${f3(cx)} ${f3(cy + r * 1.08)}L${f3(cx - r)} ${f3(cy)}Z`;
}

// ------------------------------------------------------------------ text to outlines
function splitContours(cmds) {
  const out = []; let cur = [];
  for (const c of cmds) { if (c.type === "M" && cur.length) { out.push(cur); cur = []; } cur.push(c); }
  if (cur.length) out.push(cur);
  return out;
}
const num = (n) => { const s = (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, ""); return s === "-0" ? "0" : s; };
const toD = (cmds) => cmds.map((c) => c.type === "Z" ? "Z" : c.type === "Q" ? `Q${num(c.x1)} ${num(c.y1)} ${num(c.x)} ${num(c.y)}` : c.type === "C" ? `C${num(c.x1)} ${num(c.y1)} ${num(c.x2)} ${num(c.y2)} ${num(c.x)} ${num(c.y)}` : `${c.type}${num(c.x)} ${num(c.y)}`).join("");
/** Lays out text as one path. Returns { d, width }. */
export function textPath(font, text, x, y, size, { track = 0 } = {}) {
  let d = ""; let cx = x; let prev = null;
  for (const ch of text) {
    const g = font.charToGlyph(ch);
    if (prev) cx += ((font.getKerningValue(prev, g) || 0) * size) / font.unitsPerEm;
    const adv = g.advanceWidth || (ch === " " ? font.charToGlyph("n").advanceWidth * 0.5 : 0);
    if (ch !== " ") { const gd = toD(g.getPath(cx, y, size).commands); d += gd; }
    cx += (adv * size) / font.unitsPerEm + track;
    prev = g;
  }
  return { d, width: cx - x - track };
}

// ------------------------------------------------------------------ wordmark
// Newsreader Medium at 200 units, tracking -3, kerning on. The i loses its tittle; a nuqta the width of
// 1.7 stems sits 0.075 em below the baseline, centred on the stem.
export function wordmark() {
  const font = fonts.serif, size = 200, base = 200, track = -3;
  let x = 0, d = "", prev = null, stem = null;
  for (const ch of "batin") {
    const g = font.charToGlyph(ch);
    if (prev) x += (font.getKerningValue(prev, g) * size) / font.unitsPerEm;
    let cmds = g.getPath(x, base, size).commands;
    if (ch === "i") {
      const cs = splitContours(cmds);
      const top = (c) => Math.min(...c.filter((k) => k.y !== undefined).map((k) => k.y));
      cs.sort((a, b) => top(a) - top(b));
      cmds = cs.slice(1).flat();
      // stem = narrowest vertical run: use the x-extent of the lower half of the glyph
      const xs = cmds.filter((k) => k.x !== undefined && k.y > base - 90 && k.y < base - 20).map((k) => k.x);
      stem = [Math.min(...xs), Math.max(...xs)];
    }
    d += toD(cmds);
    x += (g.advanceWidth * size) / font.unitsPerEm + track;
    prev = g;
  }
  const sw = stem[1] - stem[0];
  const r = (sw * 1.7) / 2, cx = (stem[0] + stem[1]) / 2, cy = base + 15 + r * 1.08;
  const bb = new opentype.Path(); // compute bbox of letters
  const xh = (font.tables.os2.sxHeight * size) / font.unitsPerEm;
  const asc = 151; // measured top of b ascender at this size (rounded)
  return { letters: d, nuqta: rhombus(cx, cy, r), width: x - track, base, nuqtaR: r, xHeight: xh, top: base - asc, bottom: cy + r * 1.08 };
}

// ------------------------------------------------------------------ writers
const write = (rel, s) => { writeFileSync(ROOT + rel, s); };
const png = (svg, w) => new Resvg(svg, { fitTo: { mode: "width", value: w }, background: "rgba(0,0,0,0)" }).render().asPng();

const M = mark();
const W = wordmark();
const pad = 0;

// small-size drawing for favicons: heavier stroke, bigger dot, so both survive 16 px
const MF = mark({ w: 9, nq: 7.2, gap: 5, R: 9 });

function markSVG({ fg = C.ink, ac = C.rubric, bg = null, size = 64, inset = 0, rx = 0, g = M } = {}) {
  const [x0, y0, x1, y1] = g.bbox;
  const bw = x1 - x0, bh = y1 - y0;
  // fit bbox into (64 - 2*inset) square, centred
  const s = (64 - 2 * inset) / Math.max(bw, bh);
  const tx = 32 - ((x0 + x1) / 2) * s, ty = 32 - ((y0 + y1) / 2) * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}"${bg ? "" : ' fill="none"'}>${bg ? `<rect width="64" height="64" rx="${rx}" fill="${bg}"/>` : ""}<g transform="matrix(${f3(s)} 0 0 ${f3(s)} ${f3(tx)} ${f3(ty)})"><path d="${g.tray}" fill="${fg}"/><path d="${g.nuqta}" fill="${ac}"/></g></svg>`;
}
function wordmarkSVG({ fg = C.ink, ac = C.rubric, bg = null } = {}) {
  const x0 = -4, y0 = W.top - 4, w = W.width + 8, h = W.bottom - W.top + 8;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f3(x0)} ${f3(y0)} ${f3(w)} ${f3(h)}" width="${Math.round(w)}" height="${Math.round(h)}">${bg ? `<rect x="${f3(x0)}" y="${f3(y0)}" width="${f3(w)}" height="${f3(h)}" fill="${bg}"/>` : ""}<path d="${W.letters}" fill="${fg}"/><path d="${W.nuqta}" fill="${ac}"/></svg>`;
}
function lockupSVG({ fg = C.ink, ac = C.rubric, bg = null } = {}) {
  // mark height = cap-ish; mark tray baseline aligns with wordmark baseline; gap = 2 nuqta widths
  const [x0, y0, x1, y1] = M.bbox;
  const s = (W.xHeight * 1.0) / (38 + 2.8 - y0); // tray (top..bar bottom) = 1.35 x-height
  const markW = (x1 - x0) * s;
  const gap = W.nuqtaR * 2 * 1.6;
  const tx = -x0 * s, ty = W.base - (38 + 2.8) * s;
  const total = markW + gap + W.width;
  const top = Math.min(W.top, ty + y0 * s) - 6, bottom = Math.max(W.bottom, ty + y1 * s) + 6;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 ${f3(top)} ${f3(total + 12)} ${f3(bottom - top)}" width="${Math.round(total + 12)}" height="${Math.round(bottom - top)}">${bg ? `<rect x="-6" y="${f3(top)}" width="${f3(total + 12)}" height="${f3(bottom - top)}" fill="${bg}"/>` : ""}<g transform="matrix(${f3(s)} 0 0 ${f3(s)} ${f3(tx)} ${f3(ty)})"><path d="${M.tray}" fill="${fg}"/><path d="${M.nuqta}" fill="${ac}"/></g><g transform="translate(${f3(markW + gap)} 0)"><path d="${W.letters}" fill="${fg}"/><path d="${W.nuqta}" fill="${ac}"/></g></svg>`;
}

const svgs = {
  "batin-mark.svg": markSVG(),
  "batin-mark-on-night.svg": markSVG({ fg: C.bone, ac: C.ember }),
  "batin-mark-mono-ink.svg": markSVG({ fg: C.ink, ac: C.ink }),
  "batin-mark-mono-paper.svg": markSVG({ fg: C.paper, ac: C.paper }),
  "batin-wordmark.svg": wordmarkSVG(),
  "batin-wordmark-on-night.svg": wordmarkSVG({ fg: C.bone, ac: C.ember }),
  "batin-wordmark-mono-ink.svg": wordmarkSVG({ fg: C.ink, ac: C.ink }),
  "batin-wordmark-mono-paper.svg": wordmarkSVG({ fg: C.paper, ac: C.paper }),
  "batin-lockup.svg": lockupSVG(),
  "batin-lockup-on-night.svg": lockupSVG({ fg: C.bone, ac: C.ember }),
  "batin-app-icon.svg": markSVG({ bg: C.ox, fg: C.lit, ac: C.coral, inset: 12, size: 512 }),
  "batin-app-icon-maskable.svg": markSVG({ bg: C.ox, fg: C.lit, ac: C.coral, inset: 18, size: 512 }),
  "batin-favicon.svg": markSVG({ bg: C.ox, fg: C.lit, ac: C.coral, inset: 5, size: 32, rx: 7, g: MF }),
};
for (const [n, s] of Object.entries(svgs)) { write("svg/" + n, s); writeFileSync(PUB + "brand/" + n, s); }

const pngs = [
  ["batin-mark-1024.png", svgs["batin-mark.svg"], 1024], ["batin-mark-on-night-1024.png", markSVG({ bg: C.night, fg: C.bone, ac: C.ember, inset: 10 }), 1024],
  ["batin-wordmark-2000.png", svgs["batin-wordmark.svg"], 2000], ["batin-wordmark-on-night-2000.png", svgs["batin-wordmark-on-night.svg"], 2000],
  ["batin-lockup-2400.png", svgs["batin-lockup.svg"], 2400], ["batin-lockup-on-night-2400.png", svgs["batin-lockup-on-night.svg"], 2400],
];
for (const [n, s, w] of pngs) { const b = png(s, w); write("png/" + n, b); writeFileSync(PUB + "brand/" + n, b); }

const icons = [
  ["icon-192.png", svgs["batin-app-icon.svg"], 192], ["icon-512.png", svgs["batin-app-icon.svg"], 512],
  ["icon-maskable-512.png", svgs["batin-app-icon-maskable.svg"], 512], ["icon-maskable-192.png", svgs["batin-app-icon-maskable.svg"], 192],
  ["apple-touch-icon.png", markSVG({ bg: C.ox, fg: C.lit, ac: C.coral, inset: 13 }), 180],
  ["favicon-32.png", svgs["batin-favicon.svg"], 32], ["favicon-16.png", svgs["batin-favicon.svg"], 16], ["favicon-48.png", svgs["batin-favicon.svg"], 48],
];
for (const [n, s, w] of icons) { const b = png(s, w); writeFileSync(PUB + "icons/" + n, b); write("png/" + n, b); }
writeFileSync(PUB + "icons/favicon.svg", svgs["batin-favicon.svg"]);
execFileSync("python3", ["-c", `from PIL import Image; im=Image.open('${PUB}icons/favicon-48.png'); im.save('${PUB}favicon.ico', sizes=[(16,16),(32,32),(48,48)])`]);
copyFileSync(PUB + "favicon.ico", ROOT + "png/favicon.ico");

// iOS splash: the mark at 30% of the width, a little above the middle, on oxblood
mkdirSync(PUB + "splash", { recursive: true });
for (const [w, h] of [[1170, 2532], [1179, 2556], [1284, 2778], [1290, 2796], [750, 1334]]) {
  const [x0, y0, x1, y1] = M.bbox, s = (w * 0.3) / (x1 - x0), tx = w / 2 - ((x0 + x1) / 2) * s, ty = h * 0.46 - ((y0 + y1) / 2) * s;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${C.ox}"/><g transform="matrix(${f3(s)} 0 0 ${f3(s)} ${f3(tx)} ${f3(ty)})"><path d="${M.tray}" fill="${C.lit}"/><path d="${M.nuqta}" fill="${C.coral}"/></g></svg>`;
  writeFileSync(PUB + `splash/splash-${w}x${h}.png`, png(svg, w));
}

// ------------------------------------------------------------------ OG images (1200 x 630), text outlined
function og({ kicker, title, lines = [], dark = true }) {
  const bg = dark ? C.night : C.paper, fg = dark ? C.bone : C.ink, mut = dark ? C.nightStone : C.stone, ac = dark ? C.ember : C.rubric, rule = dark ? C.nightRule : C.rule;
  const k = textPath(fonts.mono, kicker.toUpperCase(), 80, 120, 22, { track: 2.2 });
  const t = title.map((l, i) => textPath(fonts.serif4, l, 76, 250 + i * 92, 84, { track: -1.2 }).d).join("");
  const sub = lines.map((l, i) => textPath(fonts.sans, l, 80, 250 + title.length * 92 + 20 + i * 40, 28).d).join("");
  // the surface line and a nuqta beneath it, bottom band
  const lineY = 540;
  const lock = lockupInline(80, 586, 34, fg, ac);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630"><rect width="1200" height="630" fill="${bg}"/><path d="${k.d}" fill="${ac}"/><path d="${t}" fill="${fg}"/><path d="${sub}" fill="${mut}"/><rect x="80" y="${lineY}" width="1040" height="1.5" fill="${rule}"/>${lock}<path d="${textPath(fonts.mono, "TESTNET · SIX CHAINS · NOT AUDITED", 1120 - textPath(fonts.mono, "TESTNET · SIX CHAINS · NOT AUDITED", 0, 0, 18, { track: 1.6 }).width, 588, 18, { track: 1.6 }).d}" fill="${mut}"/></svg>`;
}
function lockupInline(x, baseline, h, fg, ac) {
  // wordmark scaled so its x-height = h * 0.5
  const s = (h * 0.62) / W.xHeight;
  return `<g transform="matrix(${f3(s)} 0 0 ${f3(s)} ${x} ${f3(baseline - W.base * s)})"><path d="${W.letters}" fill="${fg}"/><path d="${W.nuqta}" fill="${ac}"/></g>`;
}
const ogs = {
  "og-default.png": og({ kicker: "Batin · private payments", title: ["Send normal.", "Receive private."], lines: ["Anyone pays your shield address. It lands private. Claim anywhere."] }),
  "og-docs.png": og({ kicker: "Batin documentation", title: ["What is private,", "what is public."], lines: ["Concepts, threat model, protocol spec, SDK and contracts."] }),
  "og-app.png": og({ kicker: "Batin app · testnet", title: ["Your private balance,", "in your browser."], lines: ["Passkey unlock. Proofs made on your phone."] }),
  "og-claim.png": og({ kicker: "Batin · payment link", title: ["Someone sent you", "a private payment."], lines: ["Open the link on your phone to claim it. Testnet funds only."] }),
  "og-brand.png": og({ kicker: "Batin brand", title: ["The line, and", "the point beneath it."], lines: ["Marks, colour, type and voice."], dark: false }),
};
for (const [n, s] of Object.entries(ogs)) { const b = png(s, 1200); writeFileSync(PUB + "og/" + n, b); write("og/" + n, b); }
console.log("brand assets written", Object.keys(svgs).length, "svg,", pngs.length + icons.length, "png,", Object.keys(ogs).length, "og");

// ------------------------------------------------------------------ paths for inline React components
{
  const [x0, y0, x1, y1] = M.bbox;
  const wm = { viewBox: `${f3(-2)} ${f3(W.top - 2)} ${f3(W.width + 4)} ${f3(W.bottom - W.top + 4)}`, letters: W.letters, nuqta: W.nuqta };
  const mk = { viewBox: `${f3(x0 - 1)} ${f3(y0 - 1)} ${f3(x1 - x0 + 2)} ${f3(y1 - y0 + 2)}`, tray: M.tray, nuqta: M.nuqta };
  writeFileSync(new URL("../lib/brand-paths.json", import.meta.url), JSON.stringify({ wordmark: wm, mark: mk }) + "\n");
}

// ------------------------------------------------------------------ downloadable kit
{
  const { execFileSync } = await import("node:child_process");
  const root = new URL("../../../brand/", import.meta.url).pathname;
  const out = new URL("../public/brand/batin-brand-kit.zip", import.meta.url).pathname;
  execFileSync("python3", ["-c", `
import zipfile, os, sys
root, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for d, _, fs in sorted(os.walk(root)):
        for f in sorted(fs):
            p = os.path.join(d, f)
            zi = zipfile.ZipInfo("batin-brand-kit/" + os.path.relpath(p, root), (2026, 11, 18, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(zi, open(p, "rb").read())
`, root, out]);
  console.log("kit zip written");
}
