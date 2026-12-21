import * as snarkjs from "snarkjs";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Step } from "./pool-flow.ts";

const BUILD = new URL("../../circuits/build/", import.meta.url).pathname;
export const WASM = BUILD + "main_joinsplit_js/main_joinsplit.wasm";
export const ZKEY = BUILD + "joinsplit_final.zkey";

const h = (x: string | bigint) => "0x" + BigInt(x).toString(16).padStart(64, "0");

export interface ProvedStep {
  name: string;
  kind: Step["kind"];
  proveMs: number;
  proof: { a: string[]; b: string[][]; c: string[] };
  args: {
    root: string; nullifiers: string[]; commitments: string[];
    extAmount: string; fee: string; publicAssetId: string; outputCount: string;
  };
  ext: { recipient: string; relayer: string; encryptedOutput0: string; encryptedOutput1: string };
  publicSignals: string[];
}

export async function prove(step: Step): Promise<ProvedStep> {
  const t0 = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(step.witness.input, WASM, ZKEY);
  const proveMs = Math.round(performance.now() - t0);
  const expected = step.witness.publicSignals.map(String);
  if (publicSignals.join() !== expected.join()) throw new Error(`${step.name}: public signals mismatch`);
  const cd = JSON.parse("[" + (await snarkjs.groth16.exportSolidityCallData(proof, publicSignals)) + "]");
  const w = step.witness;
  const e = step.params.extData;
  return {
    name: step.name,
    kind: step.kind,
    proveMs,
    proof: { a: cd[0].map(h), b: cd[1].map((r: string[]) => r.map(h)), c: cd[2].map(h) },
    args: {
      root: h(w.publicSignals[0]),
      nullifiers: w.nullifiers.map(h),
      commitments: w.commitments.map(h),
      extAmount: step.params.extAmount.toString(),
      fee: step.params.fee.toString(),
      publicAssetId: step.params.publicAssetId.toString(),
      outputCount: (step.params.outputCount ?? 2).toString(),
    },
    ext: {
      recipient: e.recipient,
      relayer: e.relayer,
      encryptedOutput0: "0x" + bytesToHex(e.encryptedOutput0),
      encryptedOutput1: "0x" + bytesToHex(e.encryptedOutput1),
    },
    publicSignals: cd[3].map(h),
  };
}

export async function shutdown() {
  await (globalThis as any).curve_bn128?.terminate();
}
