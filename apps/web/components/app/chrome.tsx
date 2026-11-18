"use client";
// Light UI pieces the welcome screen can use before the wallet code loads.
import { IconBack } from "./icons";

export function Top({ title, onBack, right }: { title?: string; onBack?: () => void; right?: React.ReactNode }) {
  return (
    <header className="app-top">
      <div className="bar">
        {onBack ? <button className="iconbtn" onClick={onBack} aria-label="Back" style={{ marginLeft: -12 }}><IconBack /></button> : null}
        {title ? <h1 className="grow">{title}</h1> : <span className="grow" />}
        <span className="net" title="Sei Atlantic-2 testnet">Testnet</span>
        {right}
      </div>
    </header>
  );
}

