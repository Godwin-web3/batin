"use client";
import { lazy, Suspense } from "react";
import { Top, Busy } from "./chrome";
const ClaimApp = lazy(() => import("./WalletApp").then((m) => ({ default: m.ClaimApp })));
export function ClaimEntry() {
  return (
    <Suspense fallback={<div className="app"><Top title="Payment link" /><div className="app-col"><main id="main"><Busy text="Opening the link…" /></main></div></div>}>
      <ClaimApp />
    </Suspense>
  );
}
