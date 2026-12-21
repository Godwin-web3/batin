// Depth 20 vs 27 proof-time benchmark (same transfer witness shape).
// Depth 20 uses legacy-depth20 artifacts; depth 27 uses build/.
// Usage: node scripts/benchmark-depth.ts [runs]
// VM numbers are not phone numbers. Phone: preview /bench/prove page.
import * as snarkjs from "snarkjs";
import { buildJoinSplit } from "../../sdk/src/index.ts";
import { lifecycle } from "../test/scenarios.ts";

const runs = Number(process.argv[2] ?? 3);
const transfer = lifecycle().find((s) => s.name === "transfer")!;
const cases = [
  {
    depth: 20,
    input: buildJoinSplit({ ...transfer.params, depth: 20 }).input,
    wasm: new URL("../legacy-depth20/main_joinsplit.wasm", import.meta.url).pathname,
    zkey: new URL("../legacy-depth20/joinsplit_final.zkey", import.meta.url).pathname,
  },
  {
    depth: 27,
    input: transfer.witness.input,
    wasm: new URL("../build/main_joinsplit_js/main_joinsplit.wasm", import.meta.url).pathname,
    zkey: new URL("../build/joinsplit_final.zkey", import.meta.url).pathname,
  },
];
for (const c of cases) {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await snarkjs.groth16.fullProve(c.input, c.wasm, c.zkey);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  console.log(`depth ${c.depth}: runs ${times.map((t) => t.toFixed(0)).join(", ")} ms; median ${times[Math.floor(times.length / 2)].toFixed(0)} ms`);
}
await (globalThis as any).curve_bn128?.terminate();
