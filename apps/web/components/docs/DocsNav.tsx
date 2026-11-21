"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { DocsSearch } from "./DocsSearch";
import { Drawer } from "../Drawer";

type Groups = { group: string; items: { slug: string; title: string }[] }[];

function Pages({ groups, path, onPick }: { groups: Groups; path: string; onPick?: () => void }) {
  return (
    <div className="groups">
      {groups.map((g) => (
        <div key={g.group}>
          <h2>{g.group}</h2>
          <ul>
            {g.items.map((it) => {
              const href = it.slug === "index" ? "/docs" : `/docs/${it.slug}`;
              return <li key={it.slug}><Link href={href} onClick={onPick} aria-current={path === href ? "page" : undefined}>{it.title}</Link></li>;
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function DocsNav({ groups }: { groups: Groups }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => { setOpen(false); }, [path]);
  const here = groups.flatMap((g) => g.items.map((it) => ({ ...it, group: g.group }))).find((it) => (it.slug === "index" ? "/docs" : `/docs/${it.slug}`) === path);
  return (
    <>
      <div className="docs-bar">
        <button type="button" className="docs-bar-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h10" stroke="currentColor" strokeWidth="1.5" /></svg>
          <span>{here ? <><span className="muted">{here.group} /</span> {here.title}</> : "Docs menu"}</span>
        </button>
      </div>
      <nav className="docs-nav" aria-label="Documentation">
        <div className="docs-nav-in">
          <DocsSearch />
          <Pages groups={groups} path={path} />
        </div>
      </nav>
      <Drawer open={open} onClose={close} label="Documentation">
        <div className="drawer-head">
          <span className="label quiet">Docs</span>
          <button type="button" className="menu-btn" aria-label="Close docs menu" onClick={close}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.5" /></svg>
          </button>
        </div>
        <div className="docs-nav in-drawer">
          <DocsSearch id="docs-q-m" hotkey={false} />
          <Pages groups={groups} path={path} onPick={close} />
        </div>
      </Drawer>
    </>
  );
}
