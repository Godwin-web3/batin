// Proves the five lifecycle scenarios (shield/transfer/claim/unshield/exit) and writes test-vectors/joinsplit-proofs.json for the
// Foundry verifier tests. Groth16 proofs are randomised, so this file is regenerated, not diffed;
// the TS and Foundry suites both verify whatever is committed.
import { writeFileSync, readFileSync } from "node:fs";
import * as snarkjs from "snarkjs";
import { bytesToHex } from "@noble/hashes/utils.js";
import { lifecycle } from "../test/scenarios.ts";
import { PUBLIC_INPUT_NAMES } from "../../sdk/src/index.ts";

const WASM = new URL("../build/main_joinsplit_js/main_joinsplit.wasm", import.meta.url).pathname;
const ZKEY = new URL("../build/joinsplit_final.zkey", import.meta.url).pathname;
const OUT = new URL("../../../test-vectors/joinsplit-proofs.json", import.meta.url).pathname;
const VKEY = JSON.parse(readFileSync(new URL("../build/verification_key.json", import.meta.url), "utf8"));
const h = (x: string | bigint) => "0x" + BigInt(x).toString(16).padStart(64, "0");

const cases = [];
for (const sc of lifecycle()) {
  const t0 = performance.now();
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(sc.witness.input, WASM, ZKEY);
  const proveMs = Math.round(performance.now() - t0);
  if (!(await snarkjs.groth16.verify(VKEY, publicSignals, proof))) throw new Error(`${sc.name}: proof invalid`);
  const cd = JSON.parse("[" + (await snarkjs.groth16.exportSolidityCallData(proof, publicSignals)) + "]");
  const e = sc.params.extData;
  cases.push({
    name: sc.name,
    proveMs,
    a: cd[0].map(h),
    b: cd[1].map((r: string[]) => r.map(h)),
    c: cd[2].map(h),
    publicSignals: cd[3].map(h),
    extData: {
      recipient: e.recipient,
      relayer: e.relayer,
      encryptedOutput0: "0x" + bytesToHex(e.encryptedOutput0),
      encryptedOutput1: "0x" + bytesToHex(e.encryptedOutput1),
    },
  });
  console.log(`${sc.name}: proved in ${proveMs} ms`);
}
writeFileSync(
  OUT,
  JSON.stringify(
    {
      description:
        "Groth16 join-split proofs (HACKATHON/TESTNET-ONLY single-party setup). Ciphertexts are 113-byte placeholders until Gate 5.",
      publicInputNames: PUBLIC_INPUT_NAMES,
      cases,
    },
    null,
    2,
  ) + "\n",
);
await (globalThis as any).curve_bn128?.terminate();
