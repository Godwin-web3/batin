// Depth 20 vs 27 proof-time benchmark (same transfer witness shape).
// Depth 20 uses legacy-depth20 artifacts; depth 27 uses build/.
// Usage: node scripts/benchmark-depth.ts [runs]
// VM numbers are not phone numbers. Phone: preview /bench/prove page.
// Method matches the app worker: artifacts in memory, witness/prove split,
// depths interleaved so drift hits both.
import * as snarkjs from "snarkjs";
import { readFileSync } from "node:fs";
import { buildJoinSplit } from "../../sdk/src/index.ts";
import { lifecycle } from "../test/scenarios.ts";

const runs = Number(process.argv[2] ?? 3);
const transfer = lifecycle().find((s) => s.name === "transfer")!;
const cases = [
  {
    depth: 20,
    input: buildJoinSplit({ ...transfer.params, depth: 20, outputCount: undefined }).input, // legacy 11-input
    wasm: readFileSync(new URL("../legacy-depth20/main_joinsplit.wasm", import.meta.url)),
    zkey: readFileSync(new URL("../legacy-depth20/joinsplit_final.zkey", import.meta.url)),
    wit: [] as number[], prv: [] as number[], tot: [] as number[],
  },
  {
    depth: 27,
    input: transfer.witness.input,
    wasm: readFileSync(new URL("../build/main_joinsplit_js/main_joinsplit.wasm", import.meta.url)),
    zkey: readFileSync(new URL("../build/joinsplit_final.zkey", import.meta.url)),
    wit: [] as number[], prv: [] as number[], tot: [] as number[],
  },
];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
for (let i = 0; i < runs; i++) {
  for (const c of cases) {
    const t0 = performance.now();
    const wtns: any = { type: "mem" };
    await snarkjs.wtns.calculate(c.input, { type: "mem", data: c.wasm }, wtns);
    const t1 = performance.now();
    await snarkjs.groth16.prove({ type: "mem", data: c.zkey }, wtns);
    const t2 = performance.now();
    c.wit.push(t1 - t0); c.prv.push(t2 - t1); c.tot.push(t2 - t0);
  }
}
for (const c of cases) {
  console.log(
    `depth ${c.depth}: total runs ${c.tot.map((t) => t.toFixed(0)).join(", ")} ms; median ${median(c.tot).toFixed(0)} ms ` +
    `(witness median ${median(c.wit).toFixed(0)} ms, prove median ${median(c.prv).toFixed(0)} ms)`,
  );
}
await (globalThis as any).curve_bn128?.terminate();
