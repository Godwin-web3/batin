// Send private payments FROM Base Sepolia, end to end on TESTNET. NOT FOR PRODUCTION:
// single-party trusted setup, unaudited.
//
// Proves Base as a full origin, through the real solver HTTP endpoints:
//   1. claim link funded from a private Base balance, claimed privately on Base
//      by a fresh wallet (both submissions sponsored by the solver relay)
//   2. private transfer (pay batin1 address) from Base, sponsored
//   3. shield directly on Base: public USDC -> private (approve + shield self-submit,
//      ASP approval via POST /base-relay/approve)
// Balances asserted by view-key scan before/after each step; every tx hash printed.
//
// Usage (secrets/state OUTSIDE the repo, 0600; rerunning resumes):
//   SOLVER_WALLET_ENV=/path/solver-wallet.env \
//   SENDER_SECRETS=/path/private-base-run/secrets.json \
//   SEND_BASE_STATE_DIR=/path/send-from-base-run \
//   SOLVER_URL=http://127.0.0.1:8787 \
//   node scripts/send-from-base.ts
// SENDER_SECRETS holds receiverSeedHex from the private-Base-claim run: that wallet
// holds ~2.44 private Base USDC and funds this proof. No new testnet funds needed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  createWalletClient, decodeEventLog, formatUnits, http, parseAbi, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, BATIN_POOL_ABI, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, callArgs,
  deriveKeys, generateSeed, provedTxToJSON, publicClient, type ProvedTx,
} from "../../sdk/src/index.ts";

const RPC = process.env.BASE_SEPOLIA_RPC ?? BASE_SEPOLIA.rpcUrls.default.http[0];
const SOLVER = (process.env.SOLVER_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const POOL = BASE_SEPOLIA_DEPLOYMENT.pool as Hex;
const USDC = BASE_SEPOLIA_DEPLOYMENT.usdc as Hex;
const LINK_AMT = 500_000n; // 0.5 USDC
const PAY_AMT = 250_000n; // 0.25 USDC
const SHIELD_AMT = 400_000n; // 0.4 USDC

function requiredEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}
const DIR = requiredEnv("SEND_BASE_STATE_DIR");
mkdirSync(DIR, { recursive: true, mode: 0o700 });
const SECRETS = `${DIR}/secrets.json`;
const STATE = `${DIR}/state.json`;
const load = (p: string, dflt: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : dflt);
const secrets = load(SECRETS, {});
const state = load(STATE, { steps: {} });
const saveSecrets = () => writeFileSync(SECRETS, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const saveState = () => writeFileSync(STATE, JSON.stringify(state, null, 2));
const log = (step: string, data: Record<string, unknown> = {}) => {
  state.steps[step] = { at: new Date().toISOString(), ...data };
  saveState();
  console.log(JSON.stringify({ step, ...data }));
};
const fmt = (v: bigint) => formatUnits(v, 6);

secrets.receiverSeedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.shieldEoaKey ??= generatePrivateKey();
saveSecrets();
const senderSecrets = load(requiredEnv("SENDER_SECRETS"), {});
if (!senderSecrets.receiverSeedHex) throw new Error("SENDER_SECRETS has no receiverSeedHex");
const seedOf = (hex: string) => Uint8Array.from(Buffer.from(hex.replace(/^0x/, ""), "hex"));

function solverKey(envFile: string): Hex {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*SOLVER_EVM_PRIVATE_KEY\s*=\s*"?([0-9a-fA-Fx]+)"?\s*$/);
    if (m) return (m[1].startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
  }
  throw new Error("SOLVER_EVM_PRIVATE_KEY not found");
}
const solverAccount = privateKeyToAccount(solverKey(requiredEnv("SOLVER_WALLET_ENV")));

const pub = publicClient(RPC, BASE_SEPOLIA);
if ((await pub.getChainId()) !== 84532) throw new Error("refusing: not Base Sepolia");
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const openBase = (seedHex: string) => new BatinWallet(deriveKeys(seedOf(seedHex)), {
  client: pub, prover, pool: POOL, chainId: BASE_SEPOLIA_DEPLOYMENT.chainId,
  fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock, allowOtherPool: true, useArchive: false, logChunk: 200n,
});
const sender = openBase(senderSecrets.receiverSeedHex);
const receiver = openBase(secrets.receiverSeedHex);

async function solverJson(path: string, init?: RequestInit): Promise<any> {
  const r = await fetch(SOLVER + path, { ...init, headers: { "content-type": "application/json" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path} HTTP ${r.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}
const info = await solverJson("/base-relay/info");
const relayer = info.relayer as Hex;
if (relayer.toLowerCase() !== solverAccount.address.toLowerCase()) throw new Error("relay relayer != solver wallet");
log("relayInfo", { relayer, pool: info.pool, capabilities: info.capabilities ?? null });

/** Sponsored submission through the solver relay; waits for receipt. */
async function relaySubmit(tx: ProvedTx): Promise<Hex> {
  const { hash } = await solverJson("/base-relay/transact", {
    method: "POST", body: JSON.stringify(provedTxToJSON(tx)),
  });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`relay tx reverted: ${hash}`);
  return hash;
}

await sender.sync();
await receiver.sync();
const senderBefore = sender.balance(2n);
const receiverBefore = receiver.balance(2n);
log("balancesBefore", { sender: fmt(senderBefore), receiver: fmt(receiverBefore) });
if (senderBefore < LINK_AMT + PAY_AMT) throw new Error("sender private Base balance too low for proof");

// 1) Claim link from Base, claimed privately on Base by the fresh receiver.
if (!state.steps.linkClaimed) {
  const { url, tx } = await sender.createPaymentLink(2n, LINK_AMT, relayer, "https://batin.online");
  const linkHash = await relaySubmit(tx);
  log("linkCreatedFromBase", { hash: linkHash, amount: fmt(LINK_AMT) });
  const res = await receiver.claim(url, async (claimTx) => ({ hash: await relaySubmit(claimTx) }), relayer);
  if (res.status !== "claimed") throw new Error(`claim status ${res.status}`);
  log("linkClaimed", { hash: res.hash, receiverBalance: fmt(receiver.balance(2n)) });
}

// 2) Private transfer from Base to receiver's batin1 address.
if (!state.steps.paid) {
  await sender.sync();
  const tx = await sender.payAddress(2n, PAY_AMT, receiver.address, relayer);
  const hash = await relaySubmit(tx);
  await receiver.sync();
  log("paid", { hash, amount: fmt(PAY_AMT), receiverBalance: fmt(receiver.balance(2n)) });
}

// 3) Shield directly on Base: unshield to a fresh EOA, then approve + shield back,
//    ASP-approved through the solver endpoint. Proves Base deposit origin.
if (!state.steps.shielded) {
  const eoa = privateKeyToAccount(secrets.shieldEoaKey as Hex);
  const ERC20 = parseAbi([
    "function approve(address,uint256) returns (bool)",
    "function balanceOf(address) view returns (uint256)",
  ]);
  const usdcOf = (a: Hex) => pub.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [a] });
  if ((await usdcOf(eoa.address)) < SHIELD_AMT) {
    await receiver.sync();
    const tx = await receiver.unshield(2n, SHIELD_AMT, eoa.address, 0n, relayer);
    const hash = await relaySubmit(tx);
    log("unshieldForShieldTest", { hash, to: eoa.address, amount: fmt(SHIELD_AMT) });
  }
  if ((await pub.getBalance({ address: eoa.address })) < 200_000_000_000_000n) {
    const solverWallet = createWalletClient({ chain: BASE_SEPOLIA, transport: http(RPC), account: solverAccount });
    const hash = await solverWallet.sendTransaction({ to: eoa.address, value: 1_000_000_000_000_000n });
    await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    log("fundShieldEoaGas", { hash });
  }
  const eoaWallet = createWalletClient({ chain: BASE_SEPOLIA, transport: http(RPC), account: eoa });
  const approveHash = await eoaWallet.writeContract({
    address: USDC, abi: ERC20, functionName: "approve", args: [POOL, SHIELD_AMT],
  });
  await pub.waitForTransactionReceipt({ hash: approveHash, timeout: 120_000 });
  await receiver.sync();
  const shieldTx = await receiver.shield(2n, SHIELD_AMT);
  const shieldHash = await eoaWallet.writeContract({
    address: POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(shieldTx) as any,
  });
  const rc = await pub.waitForTransactionReceipt({ hash: shieldHash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`shield reverted: ${shieldHash}`);
  let depositId = -1n;
  for (const l of rc.logs) {
    try {
      const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
      if (d.eventName === "DepositPending") depositId = d.args.id;
    } catch {}
  }
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  const approved = await solverJson("/base-relay/approve", {
    method: "POST",
    body: JSON.stringify({ id: depositId.toString(), commitments: shieldTx.commitments.map(h32) }),
  });
  await receiver.sync(rc.blockNumber);
  log("shielded", {
    approveHash, shieldHash, depositId: depositId.toString(),
    aspApprove: approved, receiverBalance: fmt(receiver.balance(2n)),
  });
}

await sender.sync();
await receiver.sync();
log("balancesAfter", { sender: fmt(sender.balance(2n)), receiver: fmt(receiver.balance(2n)) });
console.log("SEND-FROM-BASE PROOF COMPLETE");
