"use client";
// Wallet navigation. Desktop: a sidebar that collapses to icons and remembers it. Phone: the same list in a
// drawer opened from the menu button on the balance screen. The balance screen itself stays as it was.
import { useCallback, useState } from "react";
import { MenuCtx, HatCtx, useMenu } from "./menuctx";
import Link from "next/link";
import { Lockup, Mark } from "@/components/Brand";
import { Drawer } from "@/components/Drawer";
import { useWallet } from "./WalletProvider";
import { IconHome, IconSend, IconReceive, IconList, IconBook, IconLock, IconPanel, IconClose, IconTeam, IconLink, IconScan, IconGear } from "./icons";
import type { View, Mode } from "./Screens";

const ITEMS: { v: View; label: string; Icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement }[] = [
  { v: "home", label: "Home", Icon: IconHome },
  { v: "pay", label: "Pay", Icon: IconSend },
  { v: "receive", label: "Receive", Icon: IconReceive },
  { v: "activity", label: "Activity", Icon: IconList },
];
const BUSINESS: { v: View; label: string; Icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement }[] = [
  { v: "pos", label: "Till", Icon: IconScan },
  { v: "merchant", label: "Sales", Icon: IconList },
  { v: "checkout", label: "Checkout", Icon: IconLink },
  { v: "payroll", label: "Payroll", Icon: IconTeam },
];
const KEY = "batin.ui.side";
/** Top-level screens: these show the Personal | Business switch. */
const TOP = new Set<View>(["home", "pay", "receive", "activity", "pos", "merchant", "checkout", "payroll"]);
/** Sub-screens light up the tab they belong to. */
export const tabOf = (view: View, mode: Mode = "personal"): View =>
  mode === "business" ? view
  : view === "send" || view === "withdraw" || view === "split" ? "pay"
  : view === "request" ? "receive"
  : view === "pos" || view === "checkout" || view === "merchant" || view === "payroll" || view === "cash" || view === "settings" || view === "handle" || view === "phone" ? "more"
  : view === "add" || view === "chain" ? "home"
  : view;

export { useMenu };

function NavList({ view, pick, mini, mode, onPersonal, onBusiness, extrasOnly }: { view: View; pick: (v: View) => void; mini?: boolean; mode: Mode; onPersonal: () => void; onBusiness: () => void; extrasOnly?: boolean }) {
  const w = useWallet();
  const items = mode === "business" ? BUSINESS : ITEMS;
  return (
    <>
      <div className="hat side-hat" role="group" aria-label="Which wallet">
        <button type="button" aria-pressed={mode === "personal"} title={mini ? "Personal" : undefined} onClick={() => { if (mode !== "personal") onPersonal(); }}><IconHome className="ic" /><span className="lbl">Personal</span></button>
        <button type="button" aria-pressed={mode === "business"} title={mini ? "Business" : undefined} onClick={() => { if (mode !== "business") onBusiness(); }}><IconTeam className="ic" /><span className="lbl">Business</span></button>
      </div>
      {extrasOnly ? null : <ul className="side-list">
        {items.map(({ v, label, Icon }) => (
          <li key={v}>
            <button type="button" className="side-item" aria-current={tabOf(view, mode) === v ? "page" : undefined} title={mini ? label : undefined} onClick={() => pick(v)}>
              <Icon className="ic" /><span className="lbl">{label}</span>
            </button>
          </li>
        ))}
      </ul>}
      <ul className="side-list side-foot">
        {mode === "personal" ? <>
          <li><button type="button" className="side-item" aria-current={view === "cash" ? "page" : undefined} title={mini ? "Cash notes" : undefined} onClick={() => pick("cash")}><IconScan className="ic" /><span className="lbl">Cash notes</span></button></li>
        </> : null}
        <li><button type="button" className="side-item" aria-current={view === "settings" ? "page" : undefined} title={mini ? "Settings" : undefined} onClick={() => pick("settings")}><IconGear className="ic" /><span className="lbl">Settings</span></button></li>
        <li><Link href="/docs" className="side-item" title={mini ? "Docs" : undefined}><IconBook className="ic" /><span className="lbl">Help and docs</span></Link></li>
        <li><button type="button" className="side-item" title={mini ? "Lock" : undefined} onClick={() => w.lock()}><IconLock className="ic" /><span className="lbl">Lock</span></button></li>
      </ul>
    </>
  );
}

export function WalletFrame({ view, go, reset, mode, onPersonal, onBusiness, children }: { view: View; go: (v: View) => void; reset: () => void; mode: Mode; onPersonal: () => void; onBusiness: () => void; children: React.ReactNode }) {
  // this shell only renders in the browser (the wallet bundle loads after hydration), so read storage directly
  const [mini, setMini] = useState(() => { try { return localStorage.getItem(KEY) === "mini"; } catch { return false; } });
  const [open, setOpen] = useState(false);
  const toggle = () => setMini((m) => { const n = !m; try { localStorage.setItem(KEY, n ? "mini" : "open"); } catch {} return n; });
  const close = useCallback(() => setOpen(false), []);
  const openMenu = useCallback(() => setOpen(true), []);
  const pick = (v: View) => { setOpen(false); if (v === view) return; go(v); };
  return (
    <MenuCtx.Provider value={openMenu}>
    <HatCtx.Provider value={{ hat: mode, wear: (h) => (h === "business" ? onBusiness() : onPersonal()), show: TOP.has(view) }}>
      <div className="app shell" data-side={mini ? "mini" : "open"} data-mode={mode}>
        <aside className={mini ? "side mini" : "side"} aria-label="Wallet navigation">
          <div className="side-head">
            {mini ? <Mark className="side-mark" title="Batin" /> : <Lockup className="side-lockup" />}
            <button type="button" className="iconbtn side-toggle" aria-label={mini ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!mini} onClick={toggle}><IconPanel /></button>
          </div>
          <nav aria-label="Wallet"><NavList view={view} pick={pick} mini={mini} mode={mode} onPersonal={onPersonal} onBusiness={onBusiness} /></nav>
          {mini ? null : <p className="side-net"><span className="nq r" aria-hidden="true" /> Sei · Base · Stellar · Elysium · BNB · Celo testnets</p>}
        </aside>
        <main id="main" key={mode} className="hat-in">{children}</main>
        <nav className={mode === "business" ? "tabbar biz" : "tabbar"} aria-label={mode === "business" ? "Business" : "Wallet"}>
          {(mode === "business" ? BUSINESS : ITEMS).map(({ v, label, Icon }) => (
            <button key={v} type="button" aria-current={tabOf(view, mode) === v ? "page" : undefined} onClick={() => pick(v)}>
              <Icon className="ic" /><span>{label}</span>
            </button>
          ))}
        </nav>
        <Drawer open={open} onClose={close} label="Wallet menu">
          <div className="drawer-head">
            <Lockup className="side-lockup" />
            <button type="button" className="iconbtn" aria-label="Close menu" onClick={close}><IconClose /></button>
          </div>
          <nav aria-label="Wallet"><NavList view={view} pick={pick} mode={mode} extrasOnly onPersonal={() => { setOpen(false); onPersonal(); }} onBusiness={() => { setOpen(false); onBusiness(); }} /></nav>
          <p className="side-net"><span className="nq r" aria-hidden="true" /> Sei · Base · Stellar · Elysium · BNB · Celo testnets. Not audited.</p>
        </Drawer>
      </div>
    </HatCtx.Provider>
    </MenuCtx.Provider>
  );
}
