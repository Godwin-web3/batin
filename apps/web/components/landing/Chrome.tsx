"use client";
// Header that takes the colour of the ground beneath it, and the page's floating scroll thumb.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Wordmark } from "@/components/Brand";
import { SiteMenu } from "@/components/SiteMenu";
import { NAV } from "@/components/nav-links";

export function Chrome() {
  const [ground, setGround] = useState("light"), [top, setTop] = useState(true), thumb = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const marks = [...document.querySelectorAll<HTMLElement>(".sf [data-ground]")];
    let raf = 0;
    const run = () => {
      raf = 0; let g = "light";
      for (const m of marks) if (m.getBoundingClientRect().top <= 36) g = m.dataset.ground!;
      setGround(g); setTop(scrollY < 8);
    };
    const kick = () => { raf ||= requestAnimationFrame(run); };
    run(); addEventListener("scroll", kick, { passive: true }); addEventListener("resize", kick);
    return () => { cancelAnimationFrame(raf); removeEventListener("scroll", kick); removeEventListener("resize", kick); };
  }, []);
  useEffect(() => {
    if (matchMedia("(pointer: coarse)").matches) return;
    const root = document.documentElement, el = thumb.current!; root.classList.add("sf-bar");
    let raf = 0, grab: { y: number; s: number } | null = null;
    const size = () => Math.max(40, innerHeight ** 2 / root.scrollHeight), room = () => root.scrollHeight - innerHeight;
    const run = () => { raf = 0; const h = size(); el.hidden = room() < 2; el.style.height = `${h}px`; el.style.transform = `translateY(${(scrollY / Math.max(1, room())) * (innerHeight - h - 6) + 3}px)`; };
    const kick = () => { raf ||= requestAnimationFrame(run); };
    const down = (e: PointerEvent) => { grab = { y: e.clientY, s: scrollY }; el.setPointerCapture(e.pointerId); e.preventDefault(); };
    const move = (e: PointerEvent) => { if (grab) scrollTo(0, grab.s + ((e.clientY - grab.y) / (innerHeight - size() - 6)) * room()); };
    const up = () => { grab = null; };
    const ro = new ResizeObserver(kick); ro.observe(document.body);
    addEventListener("scroll", kick, { passive: true }); addEventListener("resize", kick);
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); run();
    return () => { root.classList.remove("sf-bar"); ro.disconnect(); cancelAnimationFrame(raf); removeEventListener("scroll", kick); removeEventListener("resize", kick); el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); };
  }, []);
  return (
    <>
      <header className="sf-nav" data-on={ground} data-top={top}>
        <Link href="/" className="sf-mark-link" aria-label="Batin home"><Wordmark /></Link>
        <nav aria-label="Main">{NAV.map((l) => <Link key={l.href} href={l.href}>{l.label}</Link>)}</nav>
        <span className="sf-state">Testnet, not audited</span>
        <Link href="/app" className="sf-open">Open app<svg viewBox="0 0 11 11" aria-hidden="true"><path d="M1.5 9.5l8-8M3 1.5h6.5V8" /></svg></Link>
        <SiteMenu />
      </header>
      <div className="sf-thumb" ref={thumb} aria-hidden="true" hidden />
    </>
  );
}
