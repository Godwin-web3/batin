"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";

type Entry = { s: string; t: string; g: string; d: string; h: [string, string][]; x: string };
type Hit = { href: string; title: string; where: string; score: number };

const href = (s: string, id?: string) => (s === "index" ? "/docs" : `/docs/${s}`) + (id ? `#${id}` : "");

export function DocsSearch({ id = "docs-q", hotkey = true }: { id?: string; hotkey?: boolean }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState<Entry[] | null>(null);
  const loading = useRef(false);
  const load = () => {
    if (idx || loading.current) return;
    loading.current = true;
    fetch("/docs-index.json").then((r) => r.json()).then(setIdx).catch(() => { loading.current = false; });
  };
  useEffect(() => {
    if (!hotkey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        document.getElementById(id)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, hotkey]);
  const hits = useMemo<Hit[]>(() => {
    const terms = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1);
    if (!idx || !terms.length) return [];
    const out: Hit[] = [];
    for (const e of idx) {
      const t = e.t.toLowerCase(), x = e.x.toLowerCase(), d = e.d.toLowerCase();
      if (!terms.every((w) => t.includes(w) || x.includes(w) || d.includes(w) || e.h.some(([, h]) => h.toLowerCase().includes(w)))) continue;
      let score = 0;
      for (const w of terms) score += (t.includes(w) ? 10 : 0) + (d.includes(w) ? 3 : 0) + Math.min(5, x.split(w).length - 1);
      out.push({ href: href(e.s), title: e.t, where: e.g, score });
      for (const [id, h] of e.h) {
        const hl = h.toLowerCase();
        if (terms.every((w) => hl.includes(w))) out.push({ href: href(e.s, id), title: h, where: e.t, score: score + 4 });
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 10);
  }, [q, idx]);
  return (
    <div className="search" role="search">
      <label htmlFor={id} className="sr-only">Search the docs</label>
      <input id={id} type="search" placeholder="Search docs  ( / )" value={q} onFocus={load} onChange={(e) => { load(); setQ(e.target.value); }} autoComplete="off" />
      {q.trim().length > 1 && (
        <ul className="results" aria-live="polite">
          {!idx && <li><span style={{ display: "block", padding: 12 }}>Loading…</span></li>}
          {idx && !hits.length && <li><span style={{ display: "block", padding: 12, color: "var(--stone)" }}>Nothing matches “{q}”.</span></li>}
          {hits.map((h) => (
            <li key={h.href}><Link href={h.href} onClick={() => setQ("")}>{h.title}<small>{h.where}</small></Link></li>
          ))}
        </ul>
      )}
    </div>
  );
}
