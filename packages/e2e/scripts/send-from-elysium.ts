// Send a private payment FROM Elysium testnet (99801), end to end. TESTNET ONLY,
// MockUSDC, unaudited, single-party trusted setup.
//
// The Elysium smoke wallet holds 0.6 private MockUSDC (shield 1, unshield 0.4).
// This creates a 0.2 claim link from that balance and claims it privately into a
// fresh wallet, both submissions sponsored by the solver's /elysium-relay endpoint
// (ELYSIUM_RELAY=1). Balances asserted by view-key scan.
//
// Usage:
//   SEED_FILE=/path/elysium-smoke-seed.hex \
//   STATE_DIR=/path/send-from-elysium-run \
//   SOLVER_URL=http://127.0.0.1:8787 \
//   node scripts/send-from-elysium.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { defineChain, formatUnits, http, type Hex } from "viem";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, deriveKeys, generateSeed, provedTxToJSON, publicClient, type ProvedTx,
} from "../../sdk/src/index.ts";

const RPC = process.env.ELYSIUM_RPC_URL ?? "https://testnet-rpc.elysium.kinetiq.xyz";
const SOLVER = (process.env.SOLVER_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const POOL = "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex;
const AMT = 200_000n; // 0.2 MockUSDC
const chain = defineChain({
  id: 99801, name: "Elysium testnet",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } }, testnet: true,
});

function requiredEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}
const DIR = requiredEnv("STATE_DIR");
mkdirSync(DIR, { recursive: true, mode: 0o700 });
const SECRETS = `${DIR}/secrets.json`;
const STATE = `${DIR}/state.json`;
const load = (p: string, dflt: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : dflt);
const secrets = load(SECRETS, {});
const state = load(STATE, { steps: {} });
secrets.receiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
writeFileSync(SECRETS, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const log = (step: string, data: Record<string, unknown> = {}) => {
  state.steps[step] = { at: new Date().toISOString(), ...data };
  writeFileSync(STATE, JSON.stringify(state, null, 2));
  console.log(JSON.stringify({ step, ...data }));
};
const seedOf = (hex: string) => Uint8Array.from(Buffer.from(hex.trim().replace(/^0x/, ""), "hex"));

const pub = publicClient(RPC, chain);
if ((await pub.getChainId()) !== 99801) throw new Error("refusing: not Elysium testnet");
const head = await pub.getBlockNumber();
// Pool deployed 2026-12-15; scan a generous recent window in chunks.
const fromBlock = head > 500_000n ? head - 500_000n : 0n;
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const open = (seedHex: string) => new BatinWallet(deriveKeys(seedOf(seedHex)), {
  client: pub, prover, pool: POOL, chainId: 99801n, fromBlock,
  allowOtherPool: true, useArchive: false, logChunk: 2000n,
});
const sender = open(readFileSync(requiredEnv("SEED_FILE"), "utf8"));
const receiver = open(secrets.receiverSeedHex);

async function solverJson(path: string, init?: RequestInit): Promise<any> {
  const r = await fetch(SOLVER + path, { ...init, headers: { "content-type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path} HTTP ${r.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}
const info = await solverJson("/elysium-relay/info");
const relayer = info.relayer as Hex;
async function relaySubmit(tx: ProvedTx): Promise<Hex> {
  const { hash } = await solverJson("/elysium-relay/transact", {
    method: "POST", body: JSON.stringify(provedTxToJSON(tx)),
  });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`relay tx reverted: ${hash}`);
  return hash;
}

await sender.sync();
await receiver.sync();
log("balancesBefore", {
  sender: formatUnits(sender.balance(2n), 6), receiver: formatUnits(receiver.balance(2n), 6),
});
if (!state.steps.linkClaimed) {
  if (sender.balance(2n) < AMT) throw new Error("sender Elysium private balance too low");
  const { url, tx } = await sender.createPaymentLink(2n, AMT, relayer, "https://batin.online");
  const linkHash = await relaySubmit(tx);
  log("linkCreatedFromElysium", { hash: linkHash, amount: formatUnits(AMT, 6) });
  const res = await receiver.claim(url, async (claimTx) => ({ hash: await relaySubmit(claimTx) }), relayer);
  if (res.status !== "claimed") throw new Error(`claim status ${res.status}`);
  log("linkClaimed", { hash: res.hash, receiverBalance: formatUnits(receiver.balance(2n), 6) });
}
await sender.sync();
log("balancesAfter", {
  sender: formatUnits(sender.balance(2n), 6), receiver: formatUnits(receiver.balance(2n), 6),
});
console.log("SEND-FROM-ELYSIUM PROOF COMPLETE");
