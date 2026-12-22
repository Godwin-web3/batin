// QR cash + recourse proof on Base Sepolia TESTNET. A QR note is a claim link;
// this proves: create note -> claim via scanned payload (the URL in the QR) ->
// double-claim fails -> second note reclaimed by sender (recourse) -> claim
// after reclaim fails. Sponsored via solver base-relay. Secrets outside repo.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { formatUnits, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, deriveKeys, generateSeed,
  provedTxToJSON, publicClient, type ProvedTx,
} from "../../sdk/src/index.ts";

const SOLVER = (process.env.SOLVER_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const DIR = process.env.QR_CASH_STATE_DIR!;
mkdirSync(DIR, { recursive: true, mode: 0o700 });
const load = (p: string, d: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
const secrets = load(`${DIR}/secrets.json`, {});
const state = load(`${DIR}/state.json`, { steps: {} });
secrets.receiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
writeFileSync(`${DIR}/secrets.json`, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const log = (step: string, data: Record<string, unknown> = {}) => {
  state.steps[step] = { at: new Date().toISOString(), ...data };
  writeFileSync(`${DIR}/state.json`, JSON.stringify(state, null, 2));
  console.log(JSON.stringify({ step, ...data }));
};
const seedOf = (h: string) => Uint8Array.from(Buffer.from(h.replace(/^0x/, ""), "hex"));
const senderSecrets = load(process.env.SENDER_SECRETS!, {});
const pub = publicClient(BASE_SEPOLIA.rpcUrls.default.http[0], BASE_SEPOLIA);
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (i: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(i, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const open = (s: string) => new BatinWallet(deriveKeys(seedOf(s)), {
  client: pub, prover, pool: BASE_SEPOLIA_DEPLOYMENT.pool as Hex,
  chainId: BASE_SEPOLIA_DEPLOYMENT.chainId, fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock,
  allowOtherPool: true, useArchive: false, logChunk: 200n,
});
const sender = open(senderSecrets.receiverSeedHex);
const receiver = open(secrets.receiverSeedHex);
async function solverJson(path: string, init?: RequestInit): Promise<any> {
  const r = await fetch(SOLVER + path, { ...init, headers: { "content-type": "application/json" } });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path} HTTP ${r.status}: ${JSON.stringify(b).slice(0, 200)}`);
  return b;
}
const relayer = (await solverJson("/base-relay/info")).relayer as Hex;
async function relay(tx: ProvedTx): Promise<Hex> {
  const { hash } = await solverJson("/base-relay/transact", { method: "POST", body: JSON.stringify(provedTxToJSON(tx)) });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`reverted ${hash}`);
  return hash;
}
const AMT = 500_000n;
await sender.sync(); await receiver.sync();
log("balancesBefore", { sender: formatUnits(sender.balance(2n), 6), receiver: formatUnits(receiver.balance(2n), 6) });
if (sender.balance(2n) < AMT * 2n) throw new Error("sender balance too low");

// 1) Create QR note (claim link) and claim it via the scanned payload.
const note1 = await sender.createPaymentLink(2n, AMT, relayer, "https://batin.online");
log("noteCreated", { hash: await relay(note1.tx), amount: "0.5" });
const scannedPayload = note1.url; // exactly what the QR encodes
const claim = await receiver.claim(scannedPayload, async (t) => ({ hash: await relay(t) }), relayer);
if (claim.status !== "claimed") throw new Error(`claim ${claim.status}`);
await receiver.sync();
log("noteClaimed", { hash: claim.hash, receiver: formatUnits(receiver.balance(2n), 6) });

// 2) Double-claim of the same note must fail.
let double = "claimed?!";
try {
  const again = await receiver.claim(scannedPayload, async (t) => ({ hash: await relay(t) }), relayer);
  double = again.status;
} catch (e: any) { double = `rejected: ${String(e.message).slice(0, 120)}`; }
log("doubleClaim", { result: double });
if (double === "claimed" || double === "claimed?!") throw new Error("double claim succeeded");

// 3) Second note: sender takes it back (recourse), then receiver claim fails.
await sender.sync();
const note2 = await sender.createPaymentLink(2n, AMT, relayer, "https://batin.online");
log("note2Created", { hash: await relay(note2.tx), amount: "0.5" });
const back = await sender.claim(note2.url, async (t) => ({ hash: await relay(t) }), relayer);
if (back.status !== "claimed") throw new Error(`reclaim ${back.status}`);
await sender.sync();
log("noteReclaimed", { hash: back.hash, sender: formatUnits(sender.balance(2n), 6) });
let after = "claimed?!";
try {
  const late = await receiver.claim(note2.url, async (t) => ({ hash: await relay(t) }), relayer);
  after = late.status;
} catch (e: any) { after = `rejected: ${String(e.message).slice(0, 120)}`; }
log("claimAfterReclaim", { result: after });
if (after === "claimed" || after === "claimed?!") throw new Error("claim after reclaim succeeded");
console.log("QR CASH PROOF PASSED");
