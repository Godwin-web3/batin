"use client";
// Phone proof-time benchmark: depth 20 (live testnet) vs depth 27 (mainnet
// candidate), measured through the real proving worker with artifacts held
// in memory, exactly like the wallet. The old version proved on the main
// thread from artifact URLs, re-fetching/re-reading files every run, which
// overstated the app cost. Testnet only. No wallet, no money.
import { useRef, useState } from "react";

type Run = { witnessMs: number; proveMs: number; ms: number };
type Result = { depth: number; loadMs: number; runs: Run[] };

const s = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export default function BenchProve() {
  const [out, setOut] = useState<string>("Not run yet.");
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState("");
  const workerRef = useRef<Worker | null>(null);

  function bench(cases: unknown[], concurrencyCap?: number): Promise<{ results: Result[]; hardwareConcurrency: number | null }> {
    return new Promise((resolve, reject) => {
      // Fresh worker per bench so a concurrency cap applies before the
      // ffjavascript curve (and its thread pool) is first built.
      workerRef.current?.terminate();
      const w = new Worker("/prover.worker.js");
      workerRef.current = w;
      w.onmessage = (ev) => {
        const m = ev.data;
        if (m.type === "bench-progress") setOut(m.text);
        else if (m.type === "bench-done") resolve(m);
        else if (m.type === "error") reject(new Error(m.error));
      };
      w.onerror = (e) => reject(new Error(e.message || "proving worker crashed"));
      w.postMessage({ id: 1, type: "bench", cases, runs: 3, concurrencyCap });
    });
  }

  async function run(cap4: boolean) {
    setBusy(true);
    try {
      setOut("Loading circuit files (about 25 MB for both depths, cached after first load)…");
      const manifest = await (await fetch("/circuit/bench-manifest.json")).json();
      const cases = cap4
        ? [{ depth: 27, ...manifest.depth27 }]
        : [
            { depth: 20, ...manifest.depth20 },
            { depth: 27, ...manifest.depth27 },
          ];
      const { results, hardwareConcurrency } = await bench(cases, cap4 ? 4 : undefined);
      const lines = results.map((r) => {
        const totals = r.runs.map((x) => x.ms);
        const wit = r.runs.map((x) => x.witnessMs);
        const prv = r.runs.map((x) => x.proveMs);
        return (
          `Depth ${r.depth}: setup/load ${s(r.loadMs)}; ` +
          `total ${totals.map(s).join(", ")} (median ${s(median(totals))}, warmed median ${s(median(totals.slice(1)))}); ` +
          `witness median ${s(median(wit))}, prove median ${s(median(prv))}.`
        );
      });
      setOut(
        [
          cap4 ? "Depth-27, worker threads capped at 4." : "Depth 20 vs 27, real worker path, interleaved runs.",
          ...lines,
          `Phone: ${model || "(model not entered)"}. Cores reported: ${hardwareConcurrency ?? "unknown"}.`,
          `Cross-origin isolated: ${typeof crossOriginIsolated !== "undefined" ? crossOriginIsolated : "unknown"}; SharedArrayBuffer: ${typeof SharedArrayBuffer !== "undefined"}.`,
          "Screenshot this and send it to Broski with your phone model.",
        ].join("\n"),
      );
    } catch (e) {
      setOut(`Failed: ${e instanceof Error ? e.message : String(e)}. Screenshot this and send it to Broski with your phone model.`);
    } finally {
      setBusy(false);
    }
  }

  async function localBench() {
    setBusy(true);
    try {
      const lines: string[] = [];
      // Wallet saves: 100 localStorage writes of a 100-row payload (batched
      // stringify once vs per-row), restore: parse back.
      const payload = Array.from({ length: 100 }, (_, i) => ({ i, text: "x".repeat(80) }));
      let t = performance.now();
      for (let i = 0; i < 100; i++) localStorage.setItem("batin.bench", JSON.stringify(payload));
      lines.push(`100 wallet saves: ${Math.round(performance.now() - t)}ms`);
      t = performance.now();
      for (let i = 0; i < 100; i++) JSON.parse(localStorage.getItem("batin.bench") || "[]");
      lines.push(`100 restore parses: ${Math.round(performance.now() - t)}ms`);
      localStorage.removeItem("batin.bench");
      // Scan proxy: SHA-256 trial-decrypt stand-in over 1000 ciphertexts.
      const enc = new Uint8Array(96).fill(7);
      t = performance.now();
      for (let i = 0; i < 1000; i++) await crypto.subtle.digest("SHA-256", enc);
      lines.push(`1000 scan-hash trials: ${Math.round(performance.now() - t)}ms`);
      setOut([...lines, "Screenshot this with the proof numbers and your phone model."].join("\n"));
    } catch (e) { setOut(`Failed: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(false); }
  }

  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: 24 }}>
      <h1>Proof benchmark: depth 20 vs 27</h1>
      <p>
        Testnet only, unaudited. This measures how long a private-payment proof takes on this phone,
        through the same worker the wallet uses. No wallet is created and no money moves.
      </p>
      <label style={{ display: "block", margin: "16px 0" }}>
        Phone model{" "}
        <input
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="e.g. Tecno Spark 10"
          style={{ padding: "8px 10px", fontSize: 16, width: "70%" }}
        />
      </label>
      <button onClick={() => run(false)} disabled={busy} style={{ padding: "12px 20px", fontSize: 16, marginRight: 12 }}>
        {busy ? "Proving…" : "Run benchmark"}
      </button>
      <button onClick={() => run(true)} disabled={busy} style={{ padding: "12px 20px", fontSize: 16 }}>
        Depth 27, 4 threads
      </button>
      <button onClick={localBench} disabled={busy} style={{ padding: "12px 20px", fontSize: 16, marginLeft: 12 }}>
        Scan / save / restore bench
      </button>
      <p aria-live="polite" style={{ whiteSpace: "pre-line", marginTop: 20 }}>{out}</p>
    </main>
  );
}
