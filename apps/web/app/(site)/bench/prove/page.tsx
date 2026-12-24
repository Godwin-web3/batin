"use client";
// Phone proof-time benchmark through the real proving worker with artifacts
// held in memory, exactly like the wallet. Depth 27 is the mainnet
// candidate; depth 20 compare is optional (loading both depths and
// interleaving heats the phone before depth 27 runs). Testnet only.
import { useRef, useState } from "react";

type Run = { witnessMs: number; proveMs: number; ms: number };
type Result = { depth: number; loadMs: number; runs: Run[] };
type Diagnostics = {
  workerCrossOriginIsolated: boolean | string;
  workerSharedArrayBuffer: boolean;
  nestedWorkers: number;
  concurrencyCap: number | null;
};

const s = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
const median = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
};

export default function BenchProve() {
  const [out, setOut] = useState<string>("Not run yet.");
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState("");
  const workerRef = useRef<Worker | null>(null);

  function bench(cases: unknown[], runs: number, concurrencyCap?: number): Promise<{ results: Result[]; hardwareConcurrency: number | null; diagnostics: Diagnostics }> {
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
      w.postMessage({ id: 1, type: "bench", cases, runs, concurrencyCap });
    });
  }

  async function run(mode: "d27" | "compare" | "cap6" | "cap4") {
    setBusy(true);
    try {
      setOut("Loading circuit files (cached after first load)…");
      const manifest = await (await fetch("/circuit/bench-manifest.json")).json();
      const cases = mode === "compare"
        ? [{ depth: 20, ...manifest.depth20 }, { depth: 27, ...manifest.depth27 }]
        : [{ depth: 27, ...manifest.depth27 }];
      const cap = mode === "cap6" ? 6 : mode === "cap4" ? 4 : undefined;
      const { results, hardwareConcurrency, diagnostics } = await bench(cases, mode === "compare" ? 3 : 5, cap);
      const lines = results.map((r) => {
        const totals = r.runs.map((x) => x.ms);
        const wit = r.runs.map((x) => x.witnessMs);
        const prv = r.runs.map((x) => x.proveMs);
        return (
          `Depth ${r.depth}: setup/load ${s(r.loadMs)}; ` +
          `total ${totals.map(s).join(", ")} (median ${s(median(totals))}, warmed median ${s(median(totals.slice(1)))}, best ${s(Math.min(...totals))}); ` +
          `witness median ${s(median(wit))}, prove median ${s(median(prv))}.`
        );
      });
      setOut(
        [
          `Bench v3, commit ${process.env.BATIN_COMMIT ?? "unknown"}.`,
          `Threads: cores ${hardwareConcurrency ?? "unknown"}, cap ${diagnostics.concurrencyCap ?? "none"}, ffjavascript nested workers spawned ${diagnostics.nestedWorkers}.`,
          `Cross-origin isolated page ${typeof crossOriginIsolated !== "undefined" ? crossOriginIsolated : "unknown"} / worker ${diagnostics.workerCrossOriginIsolated}; SharedArrayBuffer page ${typeof SharedArrayBuffer !== "undefined"} / worker ${diagnostics.workerSharedArrayBuffer} (not used by this prover).`,
          mode === "compare" ? "Depth 20 vs 27, real worker path, interleaved runs." : `Depth 27 only, 5 runs${cap ? `, threads capped at ${cap}` : ""}.`,
          ...lines,
          `Phone: ${model || "(model not entered)"}.`,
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
      const payload = Array.from({ length: 100 }, (_, i) => ({ i, text: "x".repeat(80) }));
      let t = performance.now();
      for (let i = 0; i < 100; i++) localStorage.setItem("batin.bench", JSON.stringify(payload));
      lines.push(`100 wallet saves: ${Math.round(performance.now() - t)}ms`);
      t = performance.now();
      for (let i = 0; i < 100; i++) JSON.parse(localStorage.getItem("batin.bench") || "[]");
      lines.push(`100 restore parses: ${Math.round(performance.now() - t)}ms`);
      localStorage.removeItem("batin.bench");
      const enc = new Uint8Array(96).fill(7);
      t = performance.now();
      for (let i = 0; i < 1000; i++) await crypto.subtle.digest("SHA-256", enc);
      lines.push(`1000 scan-hash trials: ${Math.round(performance.now() - t)}ms`);
      setOut([...lines, "Screenshot this with the proof numbers and your phone model."].join("\n"));
    } catch (e) { setOut(`Failed: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(false); }
  }

  const btn = { padding: "12px 16px", fontSize: 16 } as const;
  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: 24 }}>
      <h1>Proof benchmark: depth 27</h1>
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
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
        <button onClick={() => run("d27")} disabled={busy} style={btn}>
          {busy ? "Proving…" : "Run depth 27 benchmark"}
        </button>
        <button onClick={() => run("cap6")} disabled={busy} style={btn}>Depth 27, 6 threads</button>
        <button onClick={() => run("cap4")} disabled={busy} style={btn}>Depth 27, 4 threads</button>
        <button onClick={() => run("compare")} disabled={busy} style={btn}>Compare depth 20 vs 27</button>
        <button onClick={localBench} disabled={busy} style={btn}>Scan / save / restore bench</button>
      </div>
      <p aria-live="polite" style={{ whiteSpace: "pre-line", marginTop: 20 }}>{out}</p>
    </main>
  );
}
