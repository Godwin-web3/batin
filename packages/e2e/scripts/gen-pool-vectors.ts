// Proves the deterministic Gate 4 pool flow for the Foundry BatinPool tests.
// The proofs are bound to chainId 1328 and the fixed test pool address below, which the Foundry
// tests deploy to with deployCodeTo.
import { writeFileSync } from "node:fs";
import { poolFlow, STEP_ORDER } from "../src/pool-flow.ts";
import { prove, shutdown } from "../src/prove.ts";

export const TEST_POOL = "0x00000000000000000000000000000000BA710001";
const OUT = new URL("../../../test-vectors/pool-flow.json", import.meta.url).pathname;

const steps = poolFlow({
  pool: TEST_POOL, chainId: 1328n, random: false, variableOutputs: true,
  sei: 10n ** 18n, seiToBob: 3n * 10n ** 17n,
  usdc: 10_000_000n, usdcToLink: 4_000_000n, unshieldFee: 500_000n, usdcRefund: 2_000_000n,
  recipient: "0x00000000000000000000000000000000000beef1",
  relayer: "0x000000000000000000000000000000000000fee5",
});
const out: Record<string, unknown> = {};
for (const name of STEP_ORDER) {
  out[name] = await prove(steps[name]);
  console.log(`${name}: proved in ${(out[name] as any).proveMs} ms`);
}
writeFileSync(OUT, JSON.stringify({
  description: "Gate 4 pool-flow Groth16 proofs, chainId 1328, pool " + TEST_POOL +
    ". HACKATHON/TESTNET-ONLY setup; ciphertexts are 113-byte placeholders until Gate 5.",
  pool: TEST_POOL, steps: out,
}, null, 2) + "\n");
await shutdown();
