// Shield-address proof, Sei + Stellar (testnet): fresh receiver registers,
// plain USDC lands on the Sei shield EOA / Stellar shield account (funded by
// unshielding from the solver's own private balance — a plain public
// transfer, receiver offline), the solver watcher sweeps it into the
// receiver's private balance and ASP-approves. Receiver then syncs.
// Usage: SOLVER_WALLET_ENV=... STELLAR_RELAYER_ENV=... node scripts/shield-sei-stellar.ts
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import * as snarkjs from "snarkjs";
import * as StellarSdk from "../../sdk/node_modules/@stellar/stellar-sdk/lib/esm/index.js";
import {
  BatinWallet, BatinStellarWallet, batinSubmitter, deriveKeys, encodeAddress,
  generateSeed, publicClient, ATLANTIC_2,
} from "../../sdk/src/index.ts";

const SOLVER = (process.env.SOLVER_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");

function envVal(file: string, name: string): string {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(new RegExp(`^\\s*${name}\\s*=\\s*"?([^"\\s]+)"?\\s*$`));
    if (m) return m[1];
  }
  throw new Error(`${name} not found in ${file}`);
}
const solverSeed = Buffer.from(envVal(process.env.SOLVER_WALLET_ENV!, "SOLVER_SEED_HEX").replace(/^0x/, ""), "hex");
const relayerKp = StellarSdk.Keypair.fromSecret(envVal(process.env.STELLAR_RELAYER_ENV!, "STELLAR_RELAYER_SECRET"));

// Fresh receiver; seed kept outside the repo.
const outDir = process.env.SHIELD_RUN_DIR ?? "/home/hatch/workspace/projects/batin-crosschain-claim/shield-sei-stellar-run";
mkdirSync(outDir, { recursive: true });
let receiverSeed: Uint8Array;
try { receiverSeed = Buffer.from(JSON.parse(readFileSync(outDir + "/secrets.json", "utf8")).receiverSeedHex, "hex"); }
catch {
  receiverSeed = generateSeed();
  writeFileSync(outDir + "/secrets.json", JSON.stringify({ receiverSeedHex: Buffer.from(receiverSeed).toString("hex") }), { mode: 0o600 });
}
const receiver = encodeAddress(deriveKeys(receiverSeed));
console.log("receiver", receiver);

const reg = await (await fetch(`${SOLVER}/shield-address`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ receiver }),
})).json() as any;
console.log("registered", JSON.stringify(reg.shieldAddresses), "unavailable", reg.unavailable);
const seiShield = reg.shieldAddresses.sei;
const stellarShield = reg.shieldAddresses.stellar;
if (!seiShield || !stellarShield) throw new Error("sei/stellar shield address missing");

// --- balances first
const seiPub = publicClient("https://evm-rpc-testnet.sei-apis.com", ATLANTIC_2);
const solverSei = new BatinWallet(deriveKeys(solverSeed), { client: seiPub, prover });
await solverSei.sync();
console.log("solver private Sei USDC", solverSei.balance(2n).toString());
const solverStellar = new BatinStellarWallet(solverSeed, {
  prover: prover as never, signer: relayerKp as never,
  archiveUrl: "https://batin.online/api/stellar-events/v1",
});
await solverStellar.sync({ verifyViews: false }).catch(() => {});
console.log("solver private Stellar USDC (7dec)", solverStellar.balance(2n).toString());
if (process.env.CHECK_ONLY) process.exit(0);

// --- Stellar: plain public transfers in (unshield from test private
// balances in stellar-wiring-run to the shield account; receiver offline)
const wiring = JSON.parse(readFileSync(
  "/home/hatch/workspace/projects/batin-crosschain-claim/stellar-wiring-run/secrets.json", "utf8"));
const seedHexes: string[] = [];
for (const v of Object.values(wiring)) {
  if (typeof v === "string" && /^[0-9a-fA-F]{64}$/.test(v.replace(/^0x/, ""))) seedHexes.push(v.replace(/^0x/, ""));
  if (v && typeof v === "object") for (const x of Object.values(v as any))
    if (typeof x === "string" && /^[0-9a-fA-F]{64}$/.test(x.replace(/^0x/, ""))) seedHexes.push(x.replace(/^0x/, ""));
}
let funded = 0n;
for (const hex of [...new Set(seedHexes)]) {
  if (funded >= 5_000_000n) break;
  const w = new BatinStellarWallet(Buffer.from(hex, "hex"), {
    prover: prover as never, signer: relayerKp as never,
    archiveUrl: "https://batin.online/api/stellar-events/v1",
  });
  await w.sync({ verifyViews: false }).catch(() => {});
  const bal = w.balance(2n);
  if (bal <= 0n) continue;
  const amt = bal > 5_000_000n - funded ? 5_000_000n - funded : bal;
  const r = await w.unshield(2n, amt, stellarShield);
  funded += amt;
  console.log(`stellar plain transfer ${amt} (7dec) tx`, r.hash, "-> shield", stellarShield);
}
if (funded < 5_000_000n) throw new Error(`only funded ${funded} Stellar USDC7`);

// --- wait for watcher sweep + ASP, receiver syncs (was offline throughout)
const recvSei = new BatinWallet(deriveKeys(receiverSeed), { client: seiPub, prover });
const recvStellar = new BatinStellarWallet(receiverSeed, {
  prover: prover as never, archiveUrl: "https://batin.online/api/stellar-events/v1",
});
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 15_000));
  await recvStellar.sync({ verifyViews: false }).catch(() => {});
  console.log(`poll ${i}: stellar private=${recvStellar.balance(2n)}`);
  if (recvStellar.balance(2n) >= 5_000_000n) {
    console.log("PASS shield-stellar: receiver private Stellar 0.5 USDC (Sei proof pending faucet float)");
    process.exit(0);
  }
}
throw new Error("sweep did not land in time");
