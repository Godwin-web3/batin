"use client";
// Payments arrive above the line where anyone can read them, cross it, and settle as sealed notes.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { GEMS, Surface, clamp, easeInOut, fit, lerp, pic, smooth, whileVisible } from "./wave";

type Pay = { amt: string; from: string; at: string };
type Note = { amt: string; hash: string; slot: number; open: number; alpha: number; born: number; leaving: boolean };
type Slip = { pay: Pay; t0: number; rows: [string, string, string]; hash: string; slot: number; rippled: boolean };

const PAYS: Pay[] = [
  { amt: "25.00", from: "0x7A3f…c21E", at: "14:02" }, { amt: "8.50", from: "0x19bC…04D7", at: "14:09" },
  { amt: "120.00", from: "0xE04a…9F13", at: "15:31" }, { amt: "40.00", from: "0x5d2B…77a0", at: "16:20" },
  { amt: "12.00", from: "0x83Ff…2eB6", at: "17:48" }, { amt: "60.00", from: "0xB1c9…50Ad", at: "18:05" },
];
// One payment, in seconds: sink, rest so it can be read sealed, fold into a note, travel to its place.
const SINK = 3.6, REST = 0.75, FOLD = 0.8, TRAVEL = 0.95, EVERY = 6.6;
const GEM = "/art/landing/gems.webp";
const HOLD = SINK + REST, FOLDED = HOLD + FOLD, DONE = FOLDED + TRAVEL;

let salt = 7;
const hex = (n: number) => { let s = ""; while (s.length < n) { salt = (salt * 16807) % 2147483647; s += (salt % 16).toString(16); } return s; };
const short = () => `${hex(4)}…${hex(4)}`;

export function Hero() {
  const root = useRef<HTMLElement>(null), band = useRef<HTMLCanvasElement>(null), lane = useRef<HTMLCanvasElement>(null);
  const lit = useRef<HTMLSpanElement>(null), pool = useRef<HTMLDivElement>(null);
  const [mine, setMine] = useState(false), [paused, setPaused] = useState(false), [total, setTotal] = useState("177.00"), [reduced, setReduced] = useState(false);
  const live = useRef({ mine: false, paused: false, redraw: () => {} });

  useEffect(() => { live.current.mine = mine; live.current.paused = paused; live.current.redraw(); }, [mine, paused]);

  useEffect(() => {
    const el = root.current!, reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setReduced(reduce);
    const css = getComputedStyle(el), v = (n: string) => css.getPropertyValue(n).trim();
    const C = { slip: v("--slip"), ink: v("--ink"), ink2: v("--ink-2"), lit: v("--lit"), lit2: v("--lit-2"), seal: v("--seal"), dot: v("--dot"), deep: v("--dn-a"), display: v("--display"), sans: v("--sans"), mono: v("--mono") };
    const s = new Surface();
    let t = 0, clock = 0, prev = 0, n = 0, nextAt = 0;
    let B = fit(band.current!), L = fit(lane.current!), laneX = 0, sy = 0, small = false, slots: [number, number][] = [], notes: Note[] = [], slips: Slip[] = [], py: number | null = null;

    const measure = () => {
      B = fit(band.current!); L = fit(lane.current!);
      const r = el.getBoundingClientRect(), lr = lane.current!.getBoundingClientRect(), br = band.current!.getBoundingClientRect(), pr = pool.current!.getBoundingClientRect();
      laneX = lr.left - r.left; sy = br.top - r.top + br.height / 2; small = innerWidth <= 860;
      // rows of three, the second row nudged across
      const rows = small ? 1 : 2, x0 = pr.left - lr.left + (small ? 11 : 12), y0 = pr.top - lr.top + 14, y1 = pr.bottom - lr.top - 14;
      slots = [];
      for (let j = 0; j < rows; j++) for (let i = 0; i < 3; i++) slots.push([x0 + (i * pr.width) / 3 + (j ? 16 : 0), rows > 1 ? lerp(y0, y1, j) : y1]);
      const m = L.c; m.font = `100px ${C.display}`;
      const q = m.measureText("H"), a = q.fontBoundingBoxAscent / 100, d = q.fontBoundingBoxDescent / 100;
      el.style.setProperty("--bl", String((1 - a - d) / 2 + a));
      notes = notes.filter((o) => o.slot < slots.length);
    };
    const surf = (x: number) => {
      // water gives a little under the slip's foot
      let y = s.at(x, t);
      for (const p of slips) {
        const q = (clock - p.t0) / SINK; if (q <= 0 || q >= 1) continue;
        const g = geom(p), foot = g.y + g.h / 2 - sy, dip = 7 * smooth(-4, 22, foot) * (1 - smooth(40, g.h + 10, foot)), d = x - (laneX + g.x);
        y += dip * Math.exp(-(d * d) / (g.w * g.w * 0.3));
      }
      return y;
    };
    const geom = (p: Slip) => {
      const f = small ? 0.84 : 1, w = 240 * f, h = 124 * f, x = small ? L.w / 2 : L.w / 2 - 4;
      // start fully below the fixed header (88px desktop, 68px phones) so the slip
      // never crosses the testnet warning or the Open app link, then fade in
      const q = clamp((clock - p.t0) / SINK), top = (small ? 76 : 96) + h / 2 + 8, rest = sy + h / 2 + (small ? 12 : 26);
      return { f, w, h, x, y: lerp(top, rest, 1 - Math.pow(1 - q, 1.75)), q };
    };
    // cut: 0 a slip with a pointed foot, 1 a full rhombus
    const outline = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, cut: number) => {
      const X = w / 2, Y = h / 2, foot = Math.min(13, h * 0.11), k = X * cut, m = Y * cut;
      c.beginPath();
      c.moveTo(x - X + k, y - Y); c.lineTo(x + X - k, y - Y); c.lineTo(x + X, y - Y + m);
      c.lineTo(x + X, y + lerp(Y - foot, 0, cut)); c.lineTo(x, y + Y); c.lineTo(x - X, y + lerp(Y - foot, 0, cut)); c.lineTo(x - X, y - Y + m);
      c.closePath();
    };
    const gem = (c: CanvasRenderingContext2D, x: number, y: number, alpha: number, turn: number) => {
      const i = pic(GEM), n = small ? 28 : 34; if (!alpha) return;
      const k = c.globalAlpha; c.globalAlpha = alpha;
      if (i) c.drawImage(i, (Math.round(turn * GEMS) % GEMS) * 144, 0, 144, 144, x - n / 2, y - n / 2, n, n);
      else { outline(c, x, y, 21, 27, 1); c.fillStyle = C.dot; c.fill(); }
      c.globalAlpha = k;
    };
    const text = (c: CanvasRenderingContext2D, str: string, x: number, y: number, font: string, fill: string, right = false) => { c.font = font; c.fillStyle = fill; c.textAlign = right ? "right" : "left"; c.fillText(str, x, y); c.textAlign = "left"; };

    const face = (c: CanvasRenderingContext2D, p: Slip, g: ReturnType<typeof geom>, line: number | null) => {
      const l = g.x - g.w / 2 + 18 * g.f, r = g.x + g.w / 2 - 18 * g.f, top = g.y - g.h / 2, f = g.f;
      const rows = [44, 74, 95].map((o) => top + o * f);
      c.textBaseline = "alphabetic";
      if (line === null) {
        text(c, p.pay.amt, l, rows[0], `${36 * f}px ${C.display}`, C.ink);
        const aw = c.measureText(p.pay.amt).width;
        text(c, "USDC", l + aw + 8, rows[0], `${14 * f}px ${C.sans}`, C.ink2);
        text(c, p.pay.at, r, rows[0], `${14 * f}px ${C.sans}`, C.ink2, true);
        text(c, "From", l, rows[1], `${14 * f}px ${C.sans}`, C.ink2);
        text(c, p.pay.from, r, rows[1], `${12.5 * f}px ${C.mono}`, C.ink, true);
        text(c, "To", l, rows[2], `${14 * f}px ${C.sans}`, C.ink2);
        text(c, "your shield address", r, rows[2], `${14 * f}px ${C.sans}`, C.ink, true);
      } else {
        // each row turns to hash only once it is fully under
        rows.forEach((y, i) => {
          const a = smooth(0, 16, y - (i ? 11 : 26) * f - line); if (!a) return;
          const k = c.globalAlpha; c.globalAlpha = k * a;
          text(c, p.rows[i], l, y, `${(i ? 12.5 : 24) * f}px ${C.mono}`, C.lit2);
          c.globalAlpha = k;
        });
      }
    };
    const clipAt = (c: CanvasRenderingContext2D, up: boolean) => {
      c.beginPath(); c.moveTo(0, up ? 0 : L.h);
      for (let x = 0; x <= L.w + 8; x += 8) c.lineTo(x, sy + surf(laneX + x));
      c.lineTo(L.w, up ? 0 : L.h); c.closePath(); c.clip();
    };
    const sum = () => setTotal(notes.filter((o) => !o.leaving).reduce((a, o) => a + Number(o.amt), 0).toFixed(2));
    const takeSlot = () => {
      const used = new Set([...notes.filter((o) => !o.leaving).map((o) => o.slot), ...slips.map((p) => p.slot)]);
      for (const i of small ? [1, 2, 0] : [4, 1, 5, 2, 3, 0]) if (i < slots.length && !used.has(i)) return i;
      const old = notes.find((o) => !o.leaving); if (old) { old.leaving = true; return old.slot; } return 0;
    };
    const spawn = (age = 0) => { slips.push({ pay: PAYS[n++ % PAYS.length], t0: clock - age, rows: [hex(7), hex(small ? 21 : 26), hex(small ? 21 : 26)], hash: short(), slot: -1, rippled: false }); nextAt = clock - age + EVERY; };

    const draw = (time: number) => {
      const dt = time - prev; prev = time; t = time;
      if (live.current.paused && dt) return;
      clock += reduce ? 0 : dt; s.prune(t);
      if (!reduce && clock >= nextAt) spawn();

      // the line
      { const { c, w, h } = B; c.clearRect(0, 0, w, h); c.beginPath(); c.moveTo(0, h);
        const poly: string[] = []; const lr = lit.current, fs = lr ? parseFloat(getComputedStyle(lr).fontSize) : 0;
        for (let x = 0; x <= w + 10; x += 10) { const y = surf(x); c.lineTo(x, h / 2 + y); if (lr) poly.push(`${x - lr.offsetLeft}px ${sy + y - lr.offsetTop}px`); }
        c.lineTo(w, h); c.closePath(); c.fillStyle = C.deep; c.fill(); el.dataset.live = "";
        if (lr && !small) lr.style.clipPath = `polygon(${poly.join(",")},${w}px ${fs * 1.6}px,-20px ${fs * 1.6}px)`; }

      const { c, w: LW, h: LH } = L; c.clearRect(0, 0, LW, LH);
      for (const p of slips) {
        const age = clock - p.t0, g = geom(p), line = sy + surf(laneX + g.x);
        if (!p.rippled && !reduce && g.y + g.h / 2 > line) { p.rippled = true; s.add(laneX + g.x, t, 7); }
        if (age < HOLD) {
          c.globalAlpha = smooth(0, 0.5, age);
          if (g.y - g.h / 2 < line + 12) { c.save(); clipAt(c, true); outline(c, g.x, g.y, g.w, g.h, 0); c.fillStyle = C.slip; c.fill(); face(c, p, g, null); c.restore(); }
          c.save(); clipAt(c, false); outline(c, g.x, g.y, g.w, g.h, 0); c.fillStyle = C.seal; c.fill(); face(c, p, g, line); c.restore();
          c.globalAlpha = 1;
        } else {
          if (p.slot < 0) p.slot = takeSlot();
          const q = clamp((age - HOLD) / FOLD), cut = easeInOut(clamp(q / 0.55)), shrink = easeInOut(clamp((q - 0.3) / 0.7)), go = easeInOut(clamp((age - FOLDED) / TRAVEL)), [sx, y1] = slots[p.slot] ?? slots[0];
          const x = lerp(g.x, sx, go), y = lerp(g.y, y1, go), w = lerp(g.w, small ? 17 : 21, shrink), h = lerp(g.h, small ? 22 : 27, shrink);
          outline(c, x, y, w, h, cut); c.fillStyle = C.seal; c.fill();
          c.globalAlpha = smooth(0.45, 0.95, q); c.fillStyle = C.dot; c.fill(); c.globalAlpha = 1;
          gem(c, x, y, smooth(0.8, 1, q), go * 2);
          if (q < 0.3) { c.save(); outline(c, x, y, w, h, cut); c.clip(); c.globalAlpha = 1 - q / 0.3; face(c, p, g, -1e4); c.restore(); }
        }
      }
      const landed = slips.filter((p) => clock - p.t0 >= DONE);
      if (landed.length) { slips = slips.filter((p) => !landed.includes(p)); for (const p of landed) notes.push({ amt: p.pay.amt, hash: p.hash, slot: p.slot, open: live.current.mine ? 1 : 0, alpha: 1, born: clock, leaving: false }); sum(); }
      notes = notes.filter((o) => o.alpha > 0);
      for (const o of notes) {
        if (o.leaving) o.alpha = clamp(o.alpha - dt * 1.8);
        const want = live.current.mine ? 1 : 0, [x, y] = slots[o.slot], size = small ? 0.86 : 1;
        o.open = reduce || live.current.paused ? want : clamp(o.open + Math.sign(want - o.open) * Math.min(Math.abs(want - o.open), dt * 3.4));
        const label = o.alpha * (o.born < 0 ? 1 : smooth(0, 0.35, clock - o.born));
        c.globalAlpha = o.alpha; gem(c, x, y, o.alpha, 0); c.textBaseline = "middle";
        c.globalAlpha = label * clamp(1 - o.open * 2); text(c, o.hash, x + 22, y + 0.5, `${13 * size}px ${C.mono}`, C.lit2);
        c.globalAlpha = label * clamp(o.open * 2 - 1); text(c, o.amt, x + 22, y, `${24 * size}px ${C.display}`, C.lit);
        c.globalAlpha = 1;
      }
    };

    let stop = () => {}, dead = false;
    const size = () => { measure(); draw(prev); };
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top - sy;
      if (py !== null && py * y < 0 && !live.current.paused) s.poke(x, t, y - py);
      py = y;
    };
    Promise.all([document.fonts.load(`40px ${C.display}`), document.fonts.load(`14px ${C.sans}`)]).catch(() => {}).then(() => {
      if (dead) return;
      measure();
      const seed = small ? [0, 1] : [0, 2, 3];
      notes = seed.map((slot, i) => ({ amt: ["60.00", "12.00", "40.00"][i], hash: short(), slot, open: 0, alpha: 1, born: -1, leaving: false }));
      spawn(reduce ? SINK * 0.34 : SINK * 0.12); sum(); draw(0);
      live.current.redraw = () => { if (reduce || live.current.paused) draw(prev); };
      addEventListener("resize", size);
      const late = () => { if (!dead) draw(prev); };
      pic(GEM, late);
      if (!reduce) { el.addEventListener("pointermove", move); stop = whileVisible(el, (x) => draw(x)); }
    });
    return () => { dead = true; stop(); removeEventListener("resize", size); el.removeEventListener("pointermove", move); };
  }, []);

  return (
    <section className="sf-hero" ref={root} aria-labelledby="hero-h" data-ground="light">
      <h1 id="hero-h"><span className="sf-l sf-l1">Paid in the open.</span> <span className="sf-l sf-l2">Kept out of sight.</span></h1>
      <div className="sf-deep" aria-hidden="true" data-ground="dark" />
      <canvas className="sf-band" ref={band} aria-hidden="true" />
      <span className="sf-l sf-l1 sf-dip" ref={lit} aria-hidden="true">Paid in the open.</span>
      <canvas className="sf-lane" ref={lane} aria-hidden="true" />
      <div className="sf-say">
        <p>Receive USDC privately from any wallet. Send a payment link anyone can claim, on the chain they choose. No seed phrase: your passkey is the wallet.</p>
        <div className="sf-hero-acts">
          <Link href="/app" className="sf-cta">Try the testnet app</Link>
          <Link href="#how" className="sf-hero-how">How it works</Link>
        </div>
        <p className="sf-fine">Live today on six testnets. Testnet only, not audited. MockUSDC on Elysium and BNB.</p>
      </div>
      <div className="sf-view" role="group" aria-label="Demo: choose whose view to show">
        <div className="sf-pool" ref={pool} aria-hidden="true" />
        <p className="sf-bal">{mine ? <>{total} <small>USDC</small></> : "Amounts not published"}</p>
        <div className="sf-ctl">
          <button type="button" aria-pressed={!mine} onClick={() => setMine(false)}><i />The chain sees</button>
          <button type="button" aria-pressed={mine} onClick={() => setMine(true)}><i />You see</button>
          {!reduced && <button type="button" className="sf-pause" onClick={() => setPaused(!paused)}>{paused ? "Play" : "Pause"}</button>}
        </div>
        <p className="sf-fine">A demo. These payments are made up.</p>
      </div>
    </section>
  );
}
