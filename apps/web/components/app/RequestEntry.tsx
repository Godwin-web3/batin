"use client";
import { lazy, Suspense } from "react";
import { Top } from "./chrome";
const RequestApp = lazy(() => import("./WalletApp").then((m) => ({ default: m.RequestApp })));
export function RequestEntry() {
  return (
    <Suspense fallback={<div className="app"><Top title="Payment request" /><div className="app-col"><main id="main"><div className="screen"><p className="tiny" aria-live="polite">Opening the request…</p></div></main></div></div>}>
      <RequestApp />
    </Suspense>
  );
}
