"use client";
import { lazy, Suspense } from "react";
import { Top } from "./chrome";
const ClaimApp = lazy(() => import("./WalletApp").then((m) => ({ default: m.ClaimApp })));
export function ClaimEntry() {
  return (
    <Suspense fallback={<div className="app"><Top title="Payment link" /><div className="app-col"><main id="main"><div className="screen"><p className="tiny" aria-live="polite">Opening the link…</p></div></main></div></div>}>
      <ClaimApp />
    </Suspense>
  );
}
