"use client";
// Fades sections in as they scroll into view. Does nothing without JavaScript or with reduced motion,
// so the page always reads in full.
import { useEffect } from "react";

export function Reveal() {
  useEffect(() => {
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const els = Array.from(document.querySelectorAll<HTMLElement>(".sf-reveal"));
    const root = document.documentElement;
    const vh = innerHeight;
    // anything already on screen stays put
    for (const el of els) if (el.getBoundingClientRect().top < vh) el.dataset.in = "";
    root.dataset.reveal = "";
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { (e.target as HTMLElement).dataset.in = ""; io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.08 });
    for (const el of els) if (!("in" in el.dataset)) io.observe(el);
    return () => { io.disconnect(); delete root.dataset.reveal; };
  }, []);
  return null;
}
