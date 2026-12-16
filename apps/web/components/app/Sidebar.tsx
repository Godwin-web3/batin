"use client";
// Wallet navigation. Desktop: a sidebar that collapses to icons and remembers it. Phone: the same list in a
// drawer opened from the menu button on the balance screen. The balance screen itself stays as it was.
import { createContext, useCallback, useContext, useState } from "react";
import Link from "next/link";
import { Wordmark, Mark } from "@/components/Brand";
import { Drawer } from "@/components/Drawer";
import { useWallet } from "./WalletProvider";
import { IconHome, IconIn, IconSend, IconReceive, IconOut, IconTeam, IconList, IconGear, IconBook, IconLock, IconPanel, IconClose, IconLink } from "./icons";
import type { View } from "./Screens";

const ITEMS: { v: View; label: string; Icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement }[] = [
  { v: "home", label: "Balance", Icon: IconHome },
  { v: "add", label: "Add money", Icon: IconIn },
  { v: "send", label: "Send", Icon: IconSend },
  { v: "receive", label: "Receive and request", Icon: IconReceive },
  { v: "withdraw", label: "Withdraw", Icon: IconOut },
  { v: "cash", label: "QR cash", Icon: IconLink },
  { v: "payroll", label: "Pay a team (Sei)", Icon: IconTeam },
  { v: "pos", label: "Point of sale", Icon: IconReceive },
  { v: "merchant", label: "Merchant dashboard", Icon: IconList },
  { v: "handle", label: "Pay by $handle", Icon: IconLink },
  { v: "phone", label: "Pay by phone", Icon: IconReceive },
  { v: "activity", label: "Activity", Icon: IconList },
  { v: "settings", label: "Backup and settings", Icon: IconGear },
];
const KEY = "batin.ui.side";

const MenuCtx = createContext<(() => void) | null>(null);
/** The phone menu opener, for the screen header. Null outside the signed-in shell. */
export const useMenu = () => useContext(MenuCtx);

function NavList({ view, pick, mini }: { view: View; pick: (v: View) => void; mini?: boolean }) {
  const w = useWallet();
  return (
    <>
      <ul className="side-list">
        {ITEMS.map(({ v, label, Icon }) => (
          <li key={v}>
            <button type="button" className="side-item" aria-current={view === v ? "page" : undefined} title={mini ? label : undefined} onClick={() => pick(v)}>
              <Icon className="ic" /><span className="lbl">{label}</span>
            </button>
          </li>
        ))}
      </ul>
      <ul className="side-list side-foot">
        <li><Link href="/docs" className="side-item" title={mini ? "Docs" : undefined}><IconBook className="ic" /><span className="lbl">Docs</span></Link></li>
        <li><button type="button" className="side-item" title={mini ? "Lock" : undefined} onClick={() => w.lock()}><IconLock className="ic" /><span className="lbl">Lock</span></button></li>
      </ul>
    </>
  );
}

export function WalletFrame({ view, go, reset, children }: { view: View; go: (v: View) => void; reset: () => void; children: React.ReactNode }) {
  // this shell only renders in the browser (the wallet bundle loads after hydration), so read storage directly
  const [mini, setMini] = useState(() => { try { return localStorage.getItem(KEY) === "mini"; } catch { return false; } });
  const [open, setOpen] = useState(false);
  const toggle = () => setMini((m) => { const n = !m; try { localStorage.setItem(KEY, n ? "mini" : "open"); } catch {} return n; });
  const close = useCallback(() => setOpen(false), []);
  const openMenu = useCallback(() => setOpen(true), []);
  const pick = (v: View) => { setOpen(false); if (v === view) return; go(v); };
  return (
    <MenuCtx.Provider value={openMenu}>
      <div className="app shell" data-side={mini ? "mini" : "open"}>
        <aside className={mini ? "side mini" : "side"} aria-label="Wallet navigation">
          <div className="side-head">
            {mini ? <Mark className="side-mark" title="Batin" /> : <Wordmark className="side-wm" />}
            <button type="button" className="iconbtn side-toggle" aria-label={mini ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!mini} onClick={toggle}><IconPanel /></button>
          </div>
          <nav aria-label="Wallet"><NavList view={view} pick={pick} mini={mini} /></nav>
          {mini ? null : <p className="side-net"><span className="nq r" aria-hidden="true" /> Sei · Base · Stellar · Elysium · BNB testnets</p>}
        </aside>
        <main id="main">{children}</main>
        <nav className="tabbar" aria-label="Wallet">
          {([["home", "Balance", IconHome], ["add", "Add", IconIn], ["send", "Send", IconSend], ["activity", "Activity", IconList], ["cash", "QR cash", IconLink]] as const).map(([v, label, Icon]) => (
            <button key={v} type="button" aria-current={view === v ? "page" : undefined} onClick={() => pick(v)}>
              <Icon className="ic" /><span>{label}</span>
            </button>
          ))}
        </nav>
        <Drawer open={open} onClose={close} label="Wallet menu">
          <div className="drawer-head">
            <Wordmark className="side-wm" />
            <button type="button" className="iconbtn" aria-label="Close menu" onClick={close}><IconClose /></button>
          </div>
          <nav aria-label="Wallet"><NavList view={view} pick={pick} /></nav>
          <p className="side-net"><span className="nq r" aria-hidden="true" /> Sei · Base · Stellar · Elysium · BNB testnets. Not audited.</p>
        </Drawer>
      </div>
    </MenuCtx.Provider>
  );
}
