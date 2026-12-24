/* Batin proving worker. Loads the unmodified snarkjs 0.7.4 browser build (GPL-3.0, see
   /vendor/snarkjs-COPYING.txt and /docs/licences) and the circuit artifacts, checks their SHA-256
   against the build manifest, caches them with the Cache API and proves Groth16 off the main thread. */
/* global snarkjs */
// Perf diagnostic: count nested workers ffjavascript spawns for its thread
// pool (blob workers + postMessage; no SharedArrayBuffer in this bundle),
// so /bench/prove can prove threading actually engaged and at what count.
let nestedWorkers = 0;
const NativeWorker = self.Worker;
self.Worker = function (...args) { nestedWorkers++; return new NativeWorker(...args); };
self.Worker.prototype = NativeWorker.prototype;
importScripts("/vendor/snarkjs-0.7.4.min.js");

const CACHE = "batin-circuit-v1";
const mem = {};

function post(msg) { self.postMessage(msg); }

async function sha256hex(buf) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function artifact(name, a, id) {
  if (mem[a.url]) return mem[a.url];
  let buf = null;
  let cache = null;
  try { cache = await caches.open(CACHE); } catch (e) { cache = null; }
  if (cache) {
    const hit = await cache.match(a.url);
    if (hit) { buf = new Uint8Array(await hit.arrayBuffer()); post({ id, type: "progress", stage: "load", name, loaded: a.bytes, total: a.bytes, cached: true }); }
  }
  if (!buf) {
    const res = await fetch(a.url);
    if (!res.ok || !res.body) throw new Error(`could not download ${name} (HTTP ${res.status})`);
    const reader = res.body.getReader();
    const out = new Uint8Array(a.bytes);
    let off = 0, last = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (off + value.length > out.length) throw new Error(`${name} is larger than expected`);
      out.set(value, off); off += value.length;
      if (off - last > 256 * 1024 || off === a.bytes) { last = off; post({ id, type: "progress", stage: "load", name, loaded: off, total: a.bytes }); }
    }
    if (off !== a.bytes) throw new Error(`${name} download was cut short`);
    buf = out;
  }
  const h = await sha256hex(buf);
  if (h !== a.sha256) {
    if (cache) await cache.delete(a.url);
    throw new Error(`${name} failed its integrity check`);
  }
  if (cache && !(await cache.match(a.url))) {
    try { await cache.put(a.url, new Response(buf, { headers: { "content-type": "application/octet-stream" } })); } catch (e) {}
  }
  mem[a.url] = buf;
  return buf;
}

// snarkjs logs its phases at debug level; we turn them into a coarse progress signal.
const PHASES = [
  [/Reading Wtns|Reading witness/i, 0.05], [/Reading Coeffs/i, 0.12], [/Building ABC/i, 0.2], [/QAP AB/i, 0.32],
  [/QAP C/i, 0.4], [/Multiexp A/i, 0.5], [/Multiexp B1/i, 0.6], [/Multiexp B2/i, 0.72], [/Multiexp C/i, 0.84], [/Multiexp H/i, 0.94],
];

// Split witness/prove so timings are attributable and artifacts stay in
// memory (fullProve with URLs re-fetches and re-reads them every run).
// snarkjs still re-parses the zkey sections inside groth16.prove; there is
// no public API to cache a parsed proving key.
async function proveSplit(input, wasm, zkey, logger) {
  const t0 = performance.now();
  const wtns = { type: "mem" };
  await snarkjs.wtns.calculate(input, { type: "mem", data: wasm }, wtns);
  const t1 = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.prove({ type: "mem", data: zkey }, wtns, logger);
  const t2 = performance.now();
  return { proof, publicSignals, witnessMs: Math.round(t1 - t0), proveMs: Math.round(t2 - t1), ms: Math.round(t2 - t0) };
}

const compiled = {};
async function warmCompile(a, buf) {
  if (compiled[a.url]) return;
  try { compiled[a.url] = await WebAssembly.compile(buf); } catch (e) { /* prove path will surface real errors */ }
}

self.onmessage = async (ev) => {
  const { id, type } = ev.data || {};
  try {
    if (type === "warm") {
      const wasm = await artifact("circuit", ev.data.manifest.wasm, id);
      await artifact("proving key", ev.data.manifest.zkey, id);
      await warmCompile(ev.data.manifest.wasm, wasm);
      post({ id, type: "warm-done" });
      return;
    }
    if (type === "bench") {
      // /bench/prove: same worker, same in-memory artifact path as the app.
      // Cases are interleaved (20,27,20,27,...) so heat/JIT drift hits both.
      const { cases, runs, concurrencyCap } = ev.data;
      if (concurrencyCap) {
        try { Object.defineProperty(navigator, "hardwareConcurrency", { value: concurrencyCap, configurable: true }); } catch (e) {}
      }
      const loaded = [];
      for (const c of cases) {
        const t0 = performance.now();
        const wasm = await artifact("circuit", c.wasm, id);
        const zkey = await artifact("proving key", c.zkey, id);
        await warmCompile(c.wasm, wasm);
        const input = await (await fetch(c.witnessUrl)).json();
        loaded.push({ depth: c.depth, wasm, zkey, input, loadMs: Math.round(performance.now() - t0), runs: [] });
        post({ id, type: "bench-progress", text: `Depth ${c.depth} files loaded (${(loaded[loaded.length - 1].loadMs / 1000).toFixed(2)}s).` });
      }
      for (let r = 0; r < runs; r++) {
        for (const c of loaded) {
          post({ id, type: "bench-progress", text: `Proving depth ${c.depth}, run ${r + 1} of ${runs}… keep this tab open.` });
          const res = await proveSplit(c.input, c.wasm, c.zkey, undefined);
          c.runs.push({ witnessMs: res.witnessMs, proveMs: res.proveMs, ms: res.ms });
        }
      }
      post({
        id, type: "bench-done",
        hardwareConcurrency: navigator.hardwareConcurrency || null,
        diagnostics: {
          workerCrossOriginIsolated: typeof crossOriginIsolated !== "undefined" ? crossOriginIsolated : "unknown",
          workerSharedArrayBuffer: typeof SharedArrayBuffer !== "undefined",
          nestedWorkers,
          concurrencyCap: concurrencyCap || null,
        },
        results: loaded.map((c) => ({ depth: c.depth, loadMs: c.loadMs, runs: c.runs })),
      });
      return;
    }
    if (type !== "prove") return;
    const { input, manifest } = ev.data;
    const wasm = await artifact("circuit", manifest.wasm, id);
    const zkey = await artifact("proving key", manifest.zkey, id);
    post({ id, type: "progress", stage: "witness", frac: 0 });
    const logger = {
      debug: (m) => { for (const [re, f] of PHASES) if (re.test(String(m))) { post({ id, type: "progress", stage: "prove", frac: f }); break; } },
      info: () => {}, warn: () => {}, error: (m) => console.error(m),
    };
    const r = await proveSplit(input, wasm, zkey, logger);
    post({ id, type: "done", proof: r.proof, publicSignals: r.publicSignals, ms: r.ms, witnessMs: r.witnessMs, proveMs: r.proveMs });
  } catch (e) {
    post({ id, type: "error", error: String((e && e.message) || e) });
  }
};
