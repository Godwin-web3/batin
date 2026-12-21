"use client";
// Phone proof-time benchmark for the depth-27 mainnet candidate.
// Testnet only. No wallet, no money, no network calls beyond fetching the
// candidate circuit files and a fixed test witness from this site.
import { useState } from "react";

declare global {
  interface Window { snarkjs?: any }
}

export default function BenchProve() {
  const [out, setOut] = useState<string>("Not run yet.");
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setOut("Loading circuit files (about 12 MB, cached after first load)…");
    try {
      if (!window.snarkjs) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement("script");
          s.src = "/vendor/snarkjs-0.7.4.min.js";
          s.onload = () => resolve();
          s.onerror = () => reject(new Error("snarkjs failed to load"));
          document.head.appendChild(s);
        });
      }
      const witness = await (await fetch("/circuit/depth27-witness.json")).json();
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        setOut(`Proving run ${i + 1} of 3… keep this tab open.`);
        const t0 = performance.now();
        await window.snarkjs.groth16.fullProve(witness, "/circuit/depth27.wasm", "/circuit/depth27.zkey");
        times.push(Math.round(performance.now() - t0));
        setOut(`Runs so far: ${times.map((t) => `${(t / 1000).toFixed(2)}s`).join(", ")}`);
      }
      const sorted = [...times].sort((a, b) => a - b);
      setOut(
        `Depth-27 proof times: ${times.map((t) => `${(t / 1000).toFixed(2)}s`).join(", ")}. ` +
        `Median ${(sorted[1] / 1000).toFixed(2)}s. Screenshot this and send it to Broski with your phone model.`,
      );
    } catch (e) {
      setOut(`Failed: ${e instanceof Error ? e.message : String(e)}. Screenshot this and send it to Broski with your phone model.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: 24 }}>
      <h1>Depth-27 proof benchmark</h1>
      <p>
        Testnet only, unaudited. This measures how long a depth-27 private-payment
        proof takes on this phone. No wallet is created and no money moves.
      </p>
      <button onClick={run} disabled={busy} style={{ padding: "12px 20px", fontSize: 16 }}>
        {busy ? "Proving…" : "Run benchmark"}
      </button>
      <p aria-live="polite">{out}</p>
    </main>
  );
}
