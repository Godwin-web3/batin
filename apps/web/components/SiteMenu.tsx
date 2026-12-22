"use client";
import Link from "next/link";
import { useCallback, useState } from "react";
import { Drawer } from "./Drawer";
import { NAV } from "./nav-links";

export function SiteMenu() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" className="menu-btn" aria-label="Open menu" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
      <Drawer open={open} onClose={close} label="Menu" side="right">
        <div className="drawer-head">
          <span className="label quiet">Menu</span>
          <button type="button" className="menu-btn" aria-label="Close menu" onClick={close}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.5" /></svg>
          </button>
        </div>
        <nav aria-label="Main" className="drawer-nav">
          {NAV.map((l) => <Link key={l.href} href={l.href} onClick={close}>{l.label}</Link>)}
        </nav>
        <Link href="/app" className="btn block" onClick={close}>Open app</Link>
        <p className="tiny-note">Sei · Base · Stellar · Elysium · BNB · Celo · Robinhood testnets. Not audited.</p>
      </Drawer>
    </>
  );
}
