"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { explain, type OpError, type Reporter, type Step } from "@/lib/wallet/engine";
import { useWallet } from "./WalletProvider";
import { LOCAL_STEPS, stopOutcome, type Inflight } from "@/lib/wallet/inflight-rules";
import { Progress, haptic } from "./ui";

/** What a stopped run means for the money, said first. */
const OUTCOME = {
  nothing: "Nothing left your wallet. You can try again.",
  maybe: "This may have been sent. Check Activity before you try again.",
  sent: "This was sent, but not confirmed yet. Check Activity before you try again.",
} as const;

export function useOp() {
  const w = useWallet();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [error, setError] = useState<OpError | null>(null);
  const [running, setRunning] = useState(false);
  // a second tap before the screen changes must not start a second payment
  const busy = useRef(false);
  // how far the steps got, read when a run stops (state updates land too late for that)
  const now = useRef<{ id: string; state: string }[]>([]);
  const [outcome, setOutcome] = useState<"nothing" | "maybe" | "sent" | null>(null);
  // a tracked payment past the point where money may move: it's on the Activity list now, so the screen can let you go
  const [away, setAway] = useState(false);
  /**
   * Runs one operation. `track` names the payment for the unconfirmed list
   * (lib/wallet/inflight): its row goes in when the first step that can move
   * money starts, comes out when the run finishes, and stays as unknown when
   * the run stops after that point.
   */
  const run = useCallback(async <T,>(defs: { id: string; label: string }[], fn: (r: Reporter) => Promise<T>, track?: Omit<Inflight, "id" | "at" | "phase">): Promise<T | undefined> => {
    if (busy.current) return undefined;
    // a payment you left running on another screen is still going: one at a time, across screens too
    if ((globalThis as any).__batinOpBusy) {
      setSteps(defs.map((d) => ({ ...d, state: "todo" })));
      setError(explain(new Error("Another payment is still sending. It's in Activity. Try again once it finishes.")));
      return undefined;
    }
    if ((globalThis as any).__batinAutoBusy) {
      setSteps(defs.map((d) => ({ ...d, state: "todo" })));
      setError(explain(new Error("A deposit is moving into your private balance right now. Wait until it says Private, then try again.")));
      return undefined;
    }
    busy.current = true;
    w.resetProve();
    setError(null); setOutcome(null); setAway(false); setRunning(true);
    now.current = defs.map((d) => ({ id: d.id, state: "todo" }));
    let row: Promise<string | null> | null = null;
    (globalThis as any).__batinOpBusy = true;
    setSteps(defs.map((d) => ({ ...d, state: "todo" })));
    const report: Reporter = (id, state, detail) => {
      now.current = now.current.map((x) => (x.id === id ? { ...x, state } : x));
      if (track && !row && (state === "active" || state === "done") && !LOCAL_STEPS.has(id)) { row = w.startInflight(track).catch(() => null); setAway(true); }
      setSteps((s) => s?.map((x) => (x.id === id ? { ...x, state, detail } : x)) ?? s);
    };
    try {
      const r = await fn(report);
      if (row) { const id = await row; if (id) await w.clearInflight(id).catch(() => {}); }
      return r;
    } catch (e) {
      const err = explain(e);
      const out = stopOutcome(now.current);
      setOutcome(out);
      if (row) { const id = await row; if (id) await w.markInflightUnknown(id).catch(() => {}); }
      haptic("error");
      setSteps((s) => s?.map((x) => (x.state === "active" ? { ...x, state: "error" } : x)) ?? s);
      setError(err);
      return undefined;
    } finally { busy.current = false; setAway(false); setRunning(false); (globalThis as any).__batinOpBusy = false; }
  }, [w]);
  const reset = () => { setSteps(null); setError(null); setOutcome(null); };
  const view = steps ? (
    <div style={{ display: "grid", gap: 16 }}>
      <Progress steps={steps} progress={w.prove} />
      {running && away ? <p className="tiny" role="status">You can leave this screen. It shows in Activity as Sending, and only moves to your history once it&apos;s confirmed.</p> : null}
      {error ? (
        <div className="notice rubric" role="alert">
          {outcome ? <p><strong>{OUTCOME[outcome]}</strong></p> : null}
          <p>{outcome ? error.message : <strong>{error.message}</strong>}</p>
          {error.hint ? <p className="muted" style={{ wordBreak: "break-word" }}>{error.hint}</p> : null}
        </div>
      ) : null}
    </div>
  ) : null;
  return { run, steps, error, running, reset, view, outcome, away: running && away };
}

/** Pushes app views onto browser history so the phone's back gesture works. Keeps Next.js router state in each entry; without it, popstate makes Next do a hard reload (which locks the wallet). */
export function useViews<V extends string>(initial: V) {
  const [view, setView] = useState<V>(initial);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => setView(((e.state && e.state.v) as V) ?? initial);
    window.addEventListener("popstate", onPop);
    history.replaceState({ ...(history.state ?? {}), v: initial }, "");
    return () => window.removeEventListener("popstate", onPop);
  }, [initial]);
  const go = useCallback((v: V) => { history.pushState({ ...(history.state ?? {}), v }, ""); setView(v); window.scrollTo(0, 0); }, []);
  const back = useCallback(() => history.back(), []);
  const reset = useCallback(() => { history.replaceState({ ...(history.state ?? {}), v: initial }, ""); setView(initial); }, [initial]);
  return { view, go, back, reset };
}
