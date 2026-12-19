"use client";
import Link from "next/link";
import { useState } from "react";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"];
export function Till() {
  const [v, setV] = useState("4.50");
  const press = (k: string) => setV((a) => {
    if (k === "del") return a.slice(0, -1);
    if (k === ".") return a.includes(".") ? a : (a || "0") + ".";
    if (/\.\d\d$/.test(a) || a.length > 6) return a;
    return (a + k).replace(/^0+(?=\d)/, "");
  });
  return (
    <div className="sf-till">
      <p className="sf-amt" aria-live="polite">{v || "0"} <small>USDC</small></p>
      <div className="sf-keys" role="group" aria-label="Try the keypad">
        {KEYS.map((k) => <button type="button" key={k} onClick={() => press(k)} aria-label={k === "del" ? "Delete" : k === "." ? "Decimal point" : undefined}>
          {k === "del" ? <svg viewBox="0 0 24 16" width="24" height="16" aria-hidden="true"><path d="M8 1h15v14H8L1 8z" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M12 5l6 6M18 5l-6 6" stroke="currentColor" strokeWidth="1.5" /></svg> : k}
        </button>)}
      </div>
      <Link href="/pos">Open the real till</Link>
    </div>
  );
}
