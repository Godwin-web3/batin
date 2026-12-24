"use client";
import { useEffect, useRef, useState } from "react";
import { PreparedProof, type PreparedState } from "@/lib/wallet/prepared-proof";

/**
 * Background proving for one screen. `prepare(key, fn)` starts proving when
 * the bound fields are stable (review screen); `take(key)` at confirm waits
 * only for whatever proving time is left, or returns null so the caller
 * proves in the foreground. Leaving the screen invalidates the proof, and
 * returning to a hidden tab re-renders the staged status honestly (the
 * worker keeps proving while hidden; nothing is submitted from background).
 */
export function usePrepared<T>() {
  const ref = useRef<PreparedProof<T> | null>(null);
  if (!ref.current) ref.current = new PreparedProof<T>();
  const prepared = ref.current;
  const [, setTick] = useState(0);

  useEffect(() => prepared.subscribe(() => setTick((t) => t + 1)), [prepared]);
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === "visible") setTick((t) => t + 1); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // Unmount (back, lock, navigation): a prepared proof must not outlive the
  // screen that reviewed it.
  useEffect(() => () => prepared.invalidate(), [prepared]);

  return {
    prepared,
    stateFor: (key: string): PreparedState => prepared.stateFor(key),
    prepare: (key: string, fn: () => Promise<T>) => prepared.start(key, fn),
    take: (key: string) => prepared.take(key),
    invalidate: () => prepared.invalidate(),
  };
}

/** Staged status line shown while reviewing. Plain words, no spinner-speak. */
export function preparedLine(state: PreparedState): string | null {
  switch (state) {
    case "preparing": return "Sealing this payment on your phone in the background while you check it…";
    case "ready": return "Sealed and ready. Confirming sends it straight away.";
    case "error": return "Background sealing didn't finish. Confirming will seal it then — nothing has moved.";
    default: return null;
  }
}
