// Merchant payment request proof, Base Sepolia TESTNET.
// Fresh receiver (guest) creates a v2 request QR payload (0.5 USDC, purpose,
// reference, expiry) -> payer parses it, checks expiry, pays from private
// Base balance -> receiver syncs, balance lands privately (auto-claim).
// Expired request is refused by the payer check. Secrets outside repo.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { formatUnits, type Hex } from "viem";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, deriveKeys, generateSeed,
  merchantRequestFor, formatMerchantRequest, parseMerchantRequest, merchantRequestExpired,
  provedTxToJSON, publicClient, type ProvedTx,
} from "../../sdk/src/index.ts";

const SOLVER = (process.env.SOLVER_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const DIR = process.env.MERCHANT_STATE_DIR!;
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
  allowOtherPool: true, useArchive: true, logChunk: 200n,
});
const payer = open(senderSecrets.receiverSeedHex);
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
await payer.sync(); await receiver.sync();
const recvBefore = receiver.balance(2n);
log("balancesBefore", { payer: formatUnits(payer.balance(2n), 6), receiver: formatUnits(recvBefore, 6) });
if (payer.balance(2n) < AMT) throw new Error("payer balance too low");

// Guest receiver makes the request (what the QR carries).
const expiry = Math.floor(Date.now() / 1000) + 3600;
const url = formatMerchantRequest(
  merchantRequestFor(receiver.keys, { amount: AMT, expiry, name: "Mama Ngozi", purpose: "Rice and stew", reference: "SHOP-42" }),
  "https://batin.online",
);
log("requestCreated", { amount: "0.5", reference: "SHOP-42", expiry });

// Payer scans: parse + expiry check, exactly as the payer app does.
const req = parseMerchantRequest(url);
if (merchantRequestExpired(req)) throw new Error("request unexpectedly expired");
const expiredUrl = formatMerchantRequest(merchantRequestFor(receiver.keys, { amount: AMT, expiry: Math.floor(Date.now() / 1000) - 60 }));
if (!merchantRequestExpired(parseMerchantRequest(expiredUrl))) throw new Error("expired request not detected");
log("expiredRefused", { ok: true });

const tx = await payer.payAddress(2n, req.amount, req.address, relayer);
const hash = await relay(tx);
log("paid", { hash, amount: "0.5" });

await receiver.sync();
const recvAfter = receiver.balance(2n);
log("receiverBalance", { before: formatUnits(recvBefore, 6), after: formatUnits(recvAfter, 6) });
if (recvAfter - recvBefore !== AMT) throw new Error(`receiver delta ${recvAfter - recvBefore} != ${AMT}`);
console.log("MERCHANT REQUEST PROOF OK");
