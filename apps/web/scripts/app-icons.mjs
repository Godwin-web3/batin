// App icon, maskable icon, apple-touch icon and iOS splash screens. Testnet app; brand mark from lib/brand-paths.json.
// Usage: node scripts/app-icons.mjs   (writes public/icons and public/splash)
import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const P = JSON.parse(readFileSync(new URL("../lib/brand-paths.json", import.meta.url)));
const PUB = new URL("../public/", import.meta.url).pathname;
mkdirSync(PUB + "icons", { recursive: true }); mkdirSync(PUB + "splash", { recursive: true });
const [vx, vy, vw, vh] = P.mark.viewBox.split(/\s+/).map(Number);
const C = { vault: "#1C1915", bone: "#ECE7DC", ember: "#E06A48" };

// the vault colour, flat: the brand rules keep the mark off gradients and keep the hatch for hidden data
function ground(w, h, rx = 0) {
  return `<rect width="${w}" height="${h}" rx="${rx}" fill="${C.vault}"/>`;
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
