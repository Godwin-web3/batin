// The surface line. A slow swell plus ripples that travel outwards and die away.
// Everything is a function of time, so it moves the same at any frame rate.
export type Ripple = { x: number; t: number; a: number };

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

const LIFE = 4.5;

export class Surface {
  ripples: Ripple[] = [];
  private lastPoke = -1;

  add(x: number, t: number, a: number) {
    this.ripples.push({ x, t, a });
    if (this.ripples.length > 8) this.ripples.shift();
  }

  /** A pointer crossing the line. Rate limited so a wiggle doesn't boil the water. */
  poke(x: number, t: number, speed: number) {
    if (t - this.lastPoke < 0.18) return;
    this.lastPoke = t;
    this.add(x, t, clamp(speed * 0.35, -5, 5));
  }

  prune(t: number) { this.ripples = this.ripples.filter((r) => t - r.t < LIFE); }

  at(x: number, t: number) {
    let y = Math.sin(x * 0.0052 + t * 0.5) * 2 + Math.sin(x * 0.0091 - t * 0.34) * 1.2;
    for (const r of this.ripples) {
      const age = t - r.t;
      if (age < 0) continue;
      const front = Math.abs(x - r.x) - 150 * age;
      const width = 80 + 70 * age;
      y += r.a * smooth(0, 0.35, age) * Math.exp(-age * 1.15) * Math.cos(front * 0.024) * Math.exp(-(front * front) / (width * width));
    }
    return y;
  }
}

/** Runs `draw(seconds)` every frame while `el` is on screen and the tab is visible. */
export function whileVisible(el: Element, draw: (t: number) => void) {
  let raf = 0, seen = false, t = 0, last = 0;
  const tick = (now: number) => {
    t += Math.min(0.05, (now - last) / 1000); last = now;
    draw(t);
    raf = requestAnimationFrame(tick);
  };
  const start = () => { if (!raf && seen) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) start(); else stop(); });
  io.observe(el);
  return () => { stop(); io.disconnect(); };
}

const pics = new Map<string, HTMLImageElement>();
/** A decoded image, or null until it arrives. `ready` runs once when it does. */
export function pic(src: string, ready?: () => void) {
  let i = pics.get(src);
  if (!i) { i = new Image(); i.src = src; pics.set(src, i); }
  if (i.complete && i.naturalWidth) return i;
  if (ready) i.addEventListener("load", ready, { once: true });
  return null;
}

/** Fills the current path with `src`, placed as `background: <x> top / cover` would in a w by h box. */
export function rock(c: CanvasRenderingContext2D, src: string, flat: string, w: number, h: number, x = 0.5) {
  c.fillStyle = flat; c.fill();
  const i = pic(src); if (!i) return;
  const k = Math.max(w / i.naturalWidth, h / i.naturalHeight);
  c.save(); c.clip(); c.drawImage(i, (w - i.naturalWidth * k) * x, 0, i.naturalWidth * k, i.naturalHeight * k); c.restore();
}

export const GEMS = 24;

export function fit(cv: HTMLCanvasElement) {
  const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(w * d); cv.height = Math.round(h * d);
  const c = cv.getContext("2d")!;
  c.setTransform(d, 0, 0, d, 0, 0);
  return { c, w, h };
}
