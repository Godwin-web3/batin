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
  const opening = <div className="app"><main id="main"><Top /><div className="app-col"><div className="screen"><p className="tiny" aria-live="polite">Opening…</p></div></div></main></div>;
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
