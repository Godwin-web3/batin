"use client";
// Light UI pieces the welcome screen can use before the wallet code loads.
import { IconBack } from "./icons";
import { Wordmark } from "@/components/Brand";

export function Top({ title, onBack, right }: { title?: string; onBack?: () => void; right?: React.ReactNode }) {
  return (
    <header className="app-top">
      <div className="bar">
        {onBack ? <button className="iconbtn" onClick={onBack} aria-label="Back" style={{ marginLeft: -12 }}><IconBack /></button> : null}
        {title ? <h1 className="grow">{title}</h1> : <><Wordmark className="wm" /><span className="grow" /></>}
        <span className="net" title="Testnet only. Sei, Base, Stellar, Elysium, BNB and Celo">Testnet</span>
        {right}
      </div>
    </header>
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
