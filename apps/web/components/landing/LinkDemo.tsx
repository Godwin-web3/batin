"use client";
// Pick a chain and the slip hangs above it. Claim drops it through the line; taking it back lifts it away.
import { useState } from "react";

const CHAINS = [
  { id: "sei", n: "Sei" }, { id: "base", n: "Base" }, { id: "stellar", n: "Stellar" },
  { id: "elysium", n: "Elysium", mock: true }, { id: "bnb", n: "BNB", mock: true }, { id: "celo", n: "Celo" }, { id: "robinhood", n: "Robinhood", mock: true },
];

export function LinkDemo() {
  const [at, setAt] = useState(1), [state, setState] = useState<"open" | "claimed" | "back">("open");
  const c = CHAINS[at], open = state === "open";
  const say = open ? `Unclaimed. The sender can still take it back.${c.mock ? ` On ${c.n} it lands as MockUSDC, a test token.` : ""}`
    : state === "claimed" ? `Landed on ${c.n}. The link is spent, and the sender can't take it back now.`
    : "Back with the sender. The link no longer works.";
  return (
    <div className="sf-link" style={{ "--at": at } as React.CSSProperties} data-state={state}>
      <div className="sf-air" aria-hidden="true">
        <div className="sf-hang"><div className="sf-slip">
          <p><b>25.00</b> {c.mock ? "MockUSDC" : "USDC"}</p>
          <p>Someone sent you this link</p>
        </div></div>
      </div>
      <div className="sf-shore" role="group" aria-label="Where should it land?">
        {CHAINS.map((x, i) => (
          <button type="button" key={x.id} aria-pressed={i === at} disabled={!open} onClick={() => setAt(i)}>
            <img src={`/chains/${x.id}.svg`} alt="" width={28} height={28} />{x.n}
          </button>
        ))}
      </div>
      <div className="sf-acts">
        {open ? <>
          <button type="button" className="sf-cta" onClick={() => setState("claimed")}>Claim on {c.n}</button>
          <button type="button" className="sf-quiet" onClick={() => setState("back")}>Take it back</button>
        </> : <button type="button" className="sf-cta" onClick={() => setState("open")}>Send another</button>}
        <p aria-live="polite">{say}</p>
      </div>
      <p className="sf-fine">A demo. No money moves.</p>
    </div>
  );
}
