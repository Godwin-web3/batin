"use client";
// One payment followed along the line. Reads as a plain list without JavaScript, on phones, and with reduced motion.
import { useEffect, useRef, useState } from "react";
import { GEMS, clamp, lerp } from "./wave";
import { Kick } from "./Kick";

const STEPS = [
  { t: "Receive", p: "Share a payment request, or your backup address while EVM shield addresses are paused. Old shield addresses can be drained, so never reuse one.", shows: "who sent it, the asset, the exact amount and the time.", hides: "which note is now yours." },
  { t: "Hold", p: "Your balance is a set of sealed notes. Only your key can read them.", shows: "a growing list of hashes.", hides: "your total." },
  { t: "Pay", p: "Your phone proves the payment adds up without saying what it was.", shows: "that a private payment happened, and when.", hides: "the sender, the recipient or the amount." },
  { t: "Claim", p: "Whoever opens your link picks where it lands. Until then you can take it back.", shows: "another private payment. If the money changes chain, an amount too.", hides: "that it began as your link." },
  { t: "Withdraw", p: "Send it to any public address when you want it back in the open.", shows: "the recipient, the asset, the exact amount, the fee and the time.", hides: "which payment it came from." },
];
const AT = [0.1, 0.275, 0.45, 0.625, 0.9];
// depth along the way: negative is above the line
const KEYS: [number, number][] = [[0, -0.62], [0.1, 0], [0.275, 0.74], [0.45, 1], [0.625, 0.86], [0.9, 0], [1, -0.62]];
const depth = (u: number) => {
  let i = 0; while (i < KEYS.length - 2 && u > KEYS[i + 1][0]) i++;
  const p = (k: number) => KEYS[clamp(k, 0, KEYS.length - 1)], [x0, y0] = p(i), [x1, y1] = p(i + 1), t = clamp((u - x0) / (x1 - x0)), w = x1 - x0;
  const slope = (k: number) => { const a = p(k - 1), b = p(k + 1); return (b[1] - a[1]) / (b[0] - a[0]); };
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * w * slope(i) + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * w * slope(i + 1);
};
const LINE = 40, REACH = 60; // percent of the track's height
const PATH = Array.from({ length: 101 }, (_, i) => `${i ? "L" : "M"}${i * 10} ${(LINE + depth(i / 100) * REACH * 0.92).toFixed(2)}`).join("");

export function Follow() {
  const root = useRef<HTMLElement>(null), mark = useRef<HTMLSpanElement>(null), done = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false), [on, setOn] = useState(0);

  useEffect(() => {
    const q = matchMedia("(min-width: 1000px) and (min-height: 620px) and (prefers-reduced-motion: no-preference)");
    const set = () => setPinned(q.matches); set();
    q.addEventListener("change", set); return () => q.removeEventListener("change", set);
  }, []);

  useEffect(() => {
    if (!pinned) return;
    const el = root.current!; let raf = 0, cur = -1;
    const aim = () => { const r = el.getBoundingClientRect(); return clamp(-r.top / (r.height - innerHeight)); };
    const run = () => {
      const target = lerp(0.05, 0.95, aim());
      cur = cur < 0 ? target : cur + (target - cur) * 0.16;
      if (Math.abs(target - cur) < 0.0004) cur = target;
      const y = LINE + depth(cur) * REACH * 0.92;
      mark.current!.style.left = `${cur * 100}%`; mark.current!.style.top = `${y}%`;
      mark.current!.style.setProperty("--turn", String(Math.round(cur * 5 * GEMS) % GEMS));
      done.current!.style.clipPath = `inset(-40px ${100 - cur * 100}% -40px 0)`;
      setOn(AT.reduce((best, a, i) => (Math.abs(a - cur) < Math.abs(AT[best] - cur) ? i : best), 0));
      raf = cur === target ? 0 : requestAnimationFrame(run);
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(run); };
    kick(); addEventListener("scroll", kick, { passive: true }); addEventListener("resize", kick);
    return () => { cancelAnimationFrame(raf); removeEventListener("scroll", kick); removeEventListener("resize", kick); };
  }, [pinned]);

  const go = (i: number) => {
    const el = root.current!, r = el.getBoundingClientRect(), p = (AT[i] - 0.05) / 0.9;
    scrollTo({ top: scrollY + r.top + p * (r.height - innerHeight), behavior: "smooth" });
  };

  return (
    <section className="sf-follow" id="how" ref={root} data-pinned={pinned} data-ground="dark" aria-labelledby="how-h">
      <div className="sf-stage">
        {pinned ? null : <Kick>How it works</Kick>}
        <h2 id="how-h">Follow one payment.</h2>
        <div className="sf-track">
          <div className="sf-rule" />
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d={PATH} /></svg>
          <div className="sf-done" ref={done} aria-hidden="true"><svg viewBox="0 0 1000 100" preserveAspectRatio="none"><path d={PATH} /></svg></div>
          <span className="sf-mark" ref={mark} aria-hidden="true" />
          {pinned && STEPS.map((s, i) => (
            <button type="button" key={s.t} style={{ left: `${AT[i] * 100}%` }} data-last={i === 4} aria-current={on === i ? "step" : undefined} onClick={() => go(i)}>{s.t}</button>
          ))}
        </div>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.t} data-on={on === i}>
              <span className="sf-n" aria-hidden="true">{i + 1} of {STEPS.length}</span>
              <h3>{s.t}</h3>
              <p className="sf-does">{s.p}</p>
              <p className="sf-shows"><span>The chain shows</span> {s.shows}</p>
              <p className="sf-hides"><span>It doesn&apos;t show</span> {s.hides}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
