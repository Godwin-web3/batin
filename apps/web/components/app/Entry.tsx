"use client";
// /app's first paint. Renders the welcome screen from static HTML with no wallet code; the wallet
// (SDK, curves, prover client) loads when it's needed: a wallet already on this phone, or a tap.
import { lazy, Suspense, useEffect, useState } from "react";
import { StartFlow, type NewWalletHow } from "./Start";
import { Top } from "./chrome";
import { hasVault } from "@/lib/wallet/quick";
import type { Intent } from "./AppShell";

const load = () => import("./WalletApp");
const WalletApp = lazy(load);
let warmed = false;
const warm = () => { if (!warmed) { warmed = true; load().catch(() => { warmed = false; }); } };

export function AppEntry() {
  const [intent, setIntent] = useState<Intent | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (hasVault()) setIntent({ kind: "open" });
    else document.documentElement.classList.remove("has-vault");
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  // a skeleton of the balance screen, in plain markup: nothing here may pull in the wallet bundle
  const opening = (
    <div className="app"><main id="main"><Top /><div className="app-col"><div className="screen home">
      <p className="visually-hidden" aria-live="polite">Opening your wallet…</p>
      <div className="balance vault" aria-hidden="true">
        <div className="vault-head"><span className="skel" style={{ width: 110, height: 12 }} /></div>
        <div className="row lead"><span className="skel" style={{ width: 36, height: 36, borderRadius: 99 }} /><span className="skel" style={{ width: "9rem", height: 34, borderRadius: 8 }} /></div>
        <div className="row"><span className="skel" style={{ width: 32, height: 32, borderRadius: 99 }} /><span className="skel" style={{ width: "5rem", height: 22, borderRadius: 8 }} /></div>
        <div className="syncline"><span className="skel" style={{ width: "60%", height: 10 }} /></div>
      </div>
      <div className="actions" aria-hidden="true">{[0, 1, 2, 3].map((i) => <span className="action" key={i}><span className="ab skel" /><span className="skel" style={{ width: 44, height: 10 }} /></span>)}</div>
    </div></div></main></div>
  );
  if (intent) return <Suspense fallback={opening}><WalletApp intent={intent} onExit={() => { document.documentElement.classList.remove("has-vault"); setIntent(null); }} /></Suspense>;
  return (
    <div className="app"><main id="main"><Top /><div className="app-col">
      <StartFlow
        onWarm={warm}
        notice={notice}
        onRestore={() => setIntent({ kind: "restore" })}
        onWallet={(how: NewWalletHow) => new Promise<void>((done, fail) => setIntent({ kind: "new", how, done, fail: (e: any) => { setNotice(`${e?.message ?? "Something went wrong"}. Nothing was saved; tap Start to try again.`); setIntent(null); fail(e); } }))}
      />
    </div></main></div>
  );
}
