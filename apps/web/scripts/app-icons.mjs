// App icon, maskable icon, apple-touch icon and iOS splash screens. Testnet app; brand mark from lib/brand-paths.json.
// Usage: node scripts/app-icons.mjs   (writes public/icons and public/splash)
import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const P = JSON.parse(readFileSync(new URL("../lib/brand-paths.json", import.meta.url)));
const PUB = new URL("../public/", import.meta.url).pathname;
mkdirSync(PUB + "icons", { recursive: true }); mkdirSync(PUB + "splash", { recursive: true });
const [vx, vy, vw, vh] = P.mark.viewBox.split(/\s+/).map(Number);
const C = { top: "#2A241E", bottom: "#141210", bone: "#F2ECE0", ember: "#E06A48", hatch: "rgba(255,255,255,0.045)" };

// the vault: a warm night ground with the hatch used for hidden things, lit faintly from above
function ground(w, h, rx = 0) {
  return `<defs>
    <linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.top}"/><stop offset="1" stop-color="${C.bottom}"/></linearGradient>
    <pattern id="h" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.2" height="10" fill="${C.hatch}"/></pattern>
  </defs><rect width="${w}" height="${h}" rx="${rx}" fill="url(#g)"/><rect width="${w}" height="${h}" rx="${rx}" fill="url(#h)"/>`;
}
function mark(cx, cy, size) {
  const s = size / vw;
  const tx = cx - (vx + vw / 2) * s, ty = cy - (vy + vh / 2) * s;
  return `<g transform="matrix(${s} 0 0 ${s} ${tx} ${ty})"><path d="${P.mark.tray}" fill="${C.bone}"/><path d="${P.mark.nuqta}" fill="${C.ember}"/></g>`;
}
const icon = (size, markFrac) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${ground(size, size)}${mark(size / 2, size / 2, size * markFrac)}</svg>`;
const png = (svg, w) => new Resvg(svg, { fitTo: { mode: "width", value: w } }).render().asPng();

for (const [name, size, frac] of [["icon-192.png", 192, 0.58], ["icon-512.png", 512, 0.58], ["icon-maskable-192.png", 192, 0.46], ["icon-maskable-512.png", 512, 0.46], ["apple-touch-icon.png", 180, 0.56]]) {
  writeFileSync(PUB + "icons/" + name, png(icon(size, frac), size));
}
// iOS splash: mark centred a little above the middle, as the app's first frame
for (const [w, h] of [[1170, 2532], [1179, 2556], [1290, 2796], [750, 1334], [1284, 2778]]) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${ground(w, h)}${mark(w / 2, h * 0.44, w * 0.26)}</svg>`;
  writeFileSync(PUB + `splash/splash-${w}x${h}.png`, png(svg, w));
}
console.log("icons and splash written");
