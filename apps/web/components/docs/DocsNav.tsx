"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { DocsSearch } from "./DocsSearch";

export function DocsNav({ groups }: { groups: { group: string; items: { slug: string; title: string }[] }[] }) {
  const path = usePathname();
  const det = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 980px)");
    const set = () => { if (det.current) det.current.open = mq.matches; };
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);
  useEffect(() => { if (det.current && !window.matchMedia("(min-width: 980px)").matches) det.current.open = false; }, [path]);
  return (
    <nav className="docs-nav" aria-label="Documentation">
      <DocsSearch />
      <details ref={det}>
        <summary>All pages</summary>
        <div className="groups">
          {groups.map((g) => (
            <div key={g.group}>
              <h2>{g.group}</h2>
              <ul>
                {g.items.map((it) => {
                  const href = it.slug === "index" ? "/docs" : `/docs/${it.slug}`;
                  return <li key={it.slug}><Link href={href} aria-current={path === href ? "page" : undefined}>{it.title}</Link></li>;
                })}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </nav>
  );
}
