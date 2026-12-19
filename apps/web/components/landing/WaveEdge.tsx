"use client";
// The moving edge between two grounds. Whatever comes before shows through above the line.
// With `src` the lower ground is carved stone `ratio` deep, and its first strip is drawn here. Without JavaScript it is a straight line.
import { useEffect, useRef } from "react";
import { Surface, fit, pic, rock, whileVisible } from "./wave";

export function WaveEdge({ to, src }: { to: string; src?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, s = new Surface();
    let v = fit(cv), now = 0, py: number | null = null;
    const draw = (t: number) => {
      now = t; s.prune(t);
      const { c, w, h } = v;
      c.clearRect(0, 0, w, h); c.beginPath(); c.moveTo(0, h);
      for (let x = 0; x <= w + 10; x += 10) c.lineTo(x, h / 2 + s.at(x, t));
      c.lineTo(w, h); c.closePath();
      if (src) rock(c, src, to, w, cv.parentElement!.parentElement!.querySelector(".sf-rock")!.clientHeight, 1); else { c.fillStyle = to; c.fill(); }
    };
    const size = () => { v = fit(cv); draw(now); };
    const move = (e: PointerEvent) => {
      const y = e.offsetY - v.h / 2;
      if (py !== null && py * y < 0) s.poke(e.offsetX, now, y - py);
      py = y;
    };
    const leave = () => { py = null; };
    draw(0); if (src) pic(src, () => draw(now));
    cv.parentElement!.parentElement!.dataset.live = "";
    window.addEventListener("resize", size);
    if (reduce) return () => window.removeEventListener("resize", size);
    cv.addEventListener("pointermove", move); cv.addEventListener("pointerleave", leave);
    const stop = whileVisible(cv, draw);
    return () => { stop(); window.removeEventListener("resize", size); cv.removeEventListener("pointermove", move); cv.removeEventListener("pointerleave", leave); };
  }, [to, src]);
  return <div className="sf-edge" aria-hidden="true"><canvas ref={ref} /></div>;
}
