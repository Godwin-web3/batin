"use client";
// A picture of the claim screen that visitors can try. No wallet, no network: nothing moves.
import { useState } from "react";

const CHAINS = [
  { id: "sei", name: "Sei", sym: "USDC" },
  { id: "base", name: "Base", sym: "USDC" },
  { id: "stellar", name: "Stellar", sym: "USDC" },
  { id: "elysium", name: "Elysium", sym: "MockUSDC" },
  { id: "bnb", name: "BNB", sym: "MockUSDC" },
  { id: "celo", name: "Celo", sym: "USDC" },
] as const;

export function ClaimDemo() {
  const [pick, setPick] = useState(1);
  const [done, setDone] = useState(false);
  const chain = CHAINS[pick];
  return (
    <figure className="lp-demo">
      <div className="lp-slip">
        <p className="lp-slip-k">{done ? "Claimed" : "Someone sent you"}</p>
        <p className="lp-amt">25.00 <small>{chain.sym}</small></p>
        <fieldset disabled={done}>
          <legend>{done ? "Landed on" : "Choose where it lands"}</legend>
          <div className="lp-chips">
            {CHAINS.map((c, i) => (
              <button key={c.id} type="button" aria-pressed={i === pick} onClick={() => setPick(i)}>
                <img src={`/chains/${c.id}.svg`} alt="" width={20} height={20} />{c.name}
              </button>
            ))}
          </div>
        </fieldset>
        <button type="button" className="lp-claim" data-done={done} onClick={() => setDone(!done)}>
          {done ? "Try it again" : `Claim on ${chain.name}`}
        </button>
        <p className="lp-slip-foot" aria-live="polite">
          {done ? "The link is spent. The sender can no longer take it back." : "Until you claim it, the sender can take it back."}
        </p>
      </div>
      <figcaption>Demo only. No money moves.</figcaption>
    </figure>
  );
}
