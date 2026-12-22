// Main-thread side of the proving worker. The SDK takes an injected Prover; this one runs snarkjs in
// /prover.worker.js so the UI never freezes. Progress is reported as stages for the UI.
import type { Prover } from "@batin/sdk";
import manifest from "@/lib/circuit-manifest.json";
import manifest27 from "@/lib/circuit-manifest-depth27.json";

/** Proving artifacts per pool depth: legacy testnet pools are depth 20;
 *  redeployed pools (Base Sepolia 2026-12-21) are depth 27. Never mix. */
export const manifestForDepth = (depth: number) => (depth === 27 ? manifest27 : manifest);

export type ProveProgress =
  | { stage: "load"; name: string; loaded: number; total: number; cached?: boolean }
  | { stage: "witness"; frac: number }
  | { stage: "prove"; frac: number };

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (p: ProveProgress) => void }>();

function w(): Worker {
  if (worker) return worker;
  worker = new Worker("/prover.worker.js");
  worker.onmessage = (ev) => {
    const m = ev.data;
    const h = waiting.get(m.id);
    if (!h) return;
    if (m.type === "progress") h.onProgress?.(m);
    else if (m.type === "done" || m.type === "warm-done") { waiting.delete(m.id); h.resolve(m); }
    else if (m.type === "error") { waiting.delete(m.id); h.reject(new Error(m.error)); }
  };
  worker.onerror = (e) => {
    for (const [, h] of waiting) h.reject(new Error(e.message || "the proving worker crashed"));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function call(msg: any, onProgress?: (p: ProveProgress) => void, depth = 20): Promise<any> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, onProgress });
    w().postMessage({ ...msg, id, manifest: manifestForDepth(depth) });
  });
}

/** Downloads and verifies the circuit artifacts ahead of time (about 18 MB, cached after the first time). */
export const warmProver = (onProgress?: (p: ProveProgress) => void, depth = 20) => call({ type: "warm" }, onProgress, depth);

export let lastProveMs = 0;

/** Kill the proving worker and fail anything waiting on it. Called on
 *  lock/forget so witness material does not outlive the unlocked session. */
export function killProver(): void {
  for (const [, h] of waiting) h.reject(new Error("wallet locked"));
  waiting.clear();
  worker?.terminate();
  worker = null;
}
export function workerProver(onProgress?: (p: ProveProgress) => void, depth = 20): Prover {
  return async (input) => {
    const r = await call({ type: "prove", input }, onProgress, depth);
    lastProveMs = r.ms;
    return { proof: r.proof, publicSignals: r.publicSignals };
  };
}
export const circuitBytes = manifest.wasm.bytes + manifest.zkey.bytes;
