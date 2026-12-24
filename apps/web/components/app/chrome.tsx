"use client";
// Light UI pieces the welcome screen can use before the wallet code loads.
import { IconBack, IconMenu } from "./icons";
import { useMenu, useHat } from "./menuctx";
import { useEffect, useState } from "react";
import { Lockup } from "@/components/Brand";

/** Says so when the phone loses its connection, so a stale balance or a stalled payment doesn't look like a Batin bug. */
export function OfflineBar() {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const set = () => setOff(!navigator.onLine);
    set(); addEventListener("online", set); addEventListener("offline", set);
    return () => { removeEventListener("online", set); removeEventListener("offline", set); };
  }, []);
  return off ? <p className="offline" role="status">You&apos;re offline. Balances may be out of date, and nothing sends until you&apos;re back.</p> : null;
}

export function Top({ title, onBack, right }: { title?: string; onBack?: () => void; right?: React.ReactNode }) {
  const menu = useMenu();
  return (<>
    <header className="app-top">
      <div className="bar">
        {onBack ? <button className="iconbtn" onClick={onBack} aria-label="Back" style={{ marginLeft: -12 }}><IconBack /></button>
          : menu ? <button className="iconbtn menu-only" aria-label="Open menu" aria-haspopup="dialog" onClick={menu} style={{ marginLeft: -12 }}><IconMenu /></button> : null}
        {title ? <h1 className="grow">{title}</h1> : <><Lockup className="wm lockup" /><span className="grow" /></>}
        <HatSwitch />
        <span className="net" title="Testnet only. Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood">Testnet</span>
        {right}
      </div>
    </header>
    <OfflineBar />
  </>);
}


/** Personal | Business: one app, two hats. Flips in place and takes you back to where you were in that hat. */
export function HatSwitch() {
  const h = useHat();
  if (!h || !h.show) return null;
  return (
    <div className="hat" role="group" aria-label="Which wallet">
      {(["personal", "business"] as const).map((x) => (
        <button key={x} type="button" aria-pressed={h.hat === x} onClick={() => { if (h.hat !== x) h.wear(x); }}>
          {x === "personal" ? "Personal" : "Business"}
        </button>
      ))}
    </div>
  );
}

/** A waiting state with the brand's nuqta breathing, for the moments with nothing else to show. */
export function Busy({ text }: { text: string }) {
  return (
    <div className="busy" role="status" aria-live="polite">
      <span className="busy-nq" aria-hidden="true"><i /></span>
      <p>{text}</p>
    </div>
  );
}
