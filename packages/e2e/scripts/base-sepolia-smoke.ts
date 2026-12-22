// Batin on Base Sepolia TESTNET (chain 84532) ONLY: shield -> ASP approve -> scan -> unshield.
// Phase 1 of private Base claiming. NOT FOR PRODUCTION: single-party trusted setup, unaudited.
//
// Proves the Base Sepolia pool (deployments/base-sepolia.json) end to end with the real SDK
// (BatinWallet, opt-in pool/chainId), real Groth16 proofs (packages/circuits/legacy-depth20, the same
// wasm/zkey hashes the web app serves), the solver wallet as funder + ASP poster, and the
// solver's ASP approval helper (packages/solver/src/aspApprove.ts). No simulation: every step
// is a mined Base Sepolia transaction and balances are asserted before/after.
//
// Usage:
//   SOLVER_WALLET_ENV=/path/to/solver-wallet.env \
//   SEED_FILE=/path/outside/repo/seed.hex \
//   RECIPIENT_KEY_FILE=/path/outside/repo/recipient.key \
//   node scripts/base-sepolia-smoke.ts
// SEED_FILE / RECIPIENT_KEY_FILE are created (0600) if missing and reused if present, so the
// shielded change and the unshielded funds stay recoverable. Secrets are loaded from files,
// never printed, never committed. Amounts: SHIELD_USDC / UNSHIELD_USDC in base units
// (default 1 USDC shielded, 0.4 USDC unshielded).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  createWalletClient, decodeEventLog, formatEther, formatUnits, http, parseAbi, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, BATIN_POOL_ABI, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, callArgs,
  deriveKeys, generateSeed, publicClient,
} from "../../sdk/src/index.ts";
import { approveBaseSepoliaDeposits } from "../../solver/src/aspApprove.ts";

const RPC = process.env.BASE_SEPOLIA_RPC ?? BASE_SEPOLIA.rpcUrls.default.http[0];
const POOL = (process.env.POOL ?? BASE_SEPOLIA_DEPLOYMENT.pool) as Hex;
const USDC = BASE_SEPOLIA_DEPLOYMENT.usdc;
const SHIELD = BigInt(process.env.SHIELD_USDC ?? "1000000"); // 1 USDC
const UNSHIELD = BigInt(process.env.UNSHIELD_USDC ?? "400000"); // 0.4 USDC
if (UNSHIELD <= 0n || UNSHIELD >= SHIELD) throw new Error("need 0 < UNSHIELD_USDC < SHIELD_USDC");

function requiredEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}

/** Reads SOLVER_EVM_PRIVATE_KEY from an env file without ever printing it. */
function solverKey(envFile: string): Hex {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*SOLVER_EVM_PRIVATE_KEY\s*=\s*"?([0-9a-fA-Fx]+)"?\s*$/);
    if (m) return (m[1].startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
  }
  throw new Error(`SOLVER_EVM_PRIVATE_KEY not found in ${envFile}`);
}

/** Loads a hex secret from a 0600 file outside the repo, creating it if missing. */
function loadOrCreateHex(file: string, create: () => string): string {
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  const value = create();
  writeFileSync(file, value + "\n", { mode: 0o600 });
  return value;
}

const ERC20 = parseAbi([
  "function approve(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
]);

const key = solverKey(requiredEnv("SOLVER_WALLET_ENV"));
const account = privateKeyToAccount(key);
const seedHex = loadOrCreateHex(requiredEnv("SEED_FILE"),
  () => Buffer.from(generateSeed()).toString("hex"));
const seed = Uint8Array.from(Buffer.from(seedHex.replace(/^0x/, ""), "hex"));
if (seed.length !== 32) throw new Error("SEED_FILE must hold a 32-byte hex seed");
const recipientKey = loadOrCreateHex(requiredEnv("RECIPIENT_KEY_FILE"),
  () => generatePrivateKey()) as Hex;
const recipient = privateKeyToAccount(recipientKey).address;

const pub = publicClient(RPC, BASE_SEPOLIA);
const wallet = createWalletClient({ chain: BASE_SEPOLIA, transport: http(RPC), account });
if ((await pub.getChainId()) !== 84532) throw new Error("refusing to run: not Base Sepolia (84532)");

const usdcOf = (a: Hex) => pub.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [a] });
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");

const batin = new BatinWallet(deriveKeys(seed), {
  client: pub, prover, pool: POOL, chainId: BASE_SEPOLIA_DEPLOYMENT.chainId,
  fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock, allowOtherPool: true, useArchive: false,
  logChunk: 200n, // Base Sepolia public RPC caps eth_getLogs at a 200-block range
});

const txs: Record<string, Hex> = {};
async function send(label: string, hash: Hex) {
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rc.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  txs[label] = hash;
  console.log(`${label}: ${hash} (block ${rc.blockNumber}, gas ${rc.gasUsed})`);
  return rc;
}

console.log(`pool ${POOL} on Base Sepolia, solver/ASP ${account.address}, recipient ${recipient}`);
const ethBefore = await pub.getBalance({ address: account.address });
const solverUsdcBefore = await usdcOf(account.address);
const recipientUsdcBefore = await usdcOf(recipient);
console.log(`before: solver ${formatEther(ethBefore)} ETH, ${formatUnits(solverUsdcBefore, 6)} USDC; recipient ${formatUnits(recipientUsdcBefore, 6)} USDC`);
if (solverUsdcBefore < SHIELD) throw new Error("solver wallet does not hold enough USDC to shield");

await batin.sync();
const privateBefore = batin.balance(2n);
console.log(`private USDC balance before: ${formatUnits(privateBefore, 6)}`);

// 1. Shield: approve USDC spend, then pool.shield (creates a PENDING deposit).
const allowance = await pub.readContract({
  address: USDC, abi: ERC20, functionName: "allowance", args: [account.address, POOL],
});
if (allowance < SHIELD) {
  await send("usdcApprove", await wallet.writeContract({
    address: USDC, abi: ERC20, functionName: "approve", args: [POOL, SHIELD],
  }));
}
const shieldTx = await batin.shield(2n, SHIELD);
const shieldRc = await send("shield", await wallet.writeContract({
  address: POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(shieldTx) as any,
}));
let depositId: bigint | undefined;
let c0: Hex | undefined, c1: Hex | undefined;
for (const log of shieldRc.logs) {
  if (log.address.toLowerCase() !== POOL.toLowerCase()) continue;
  const ev = decodeEventLog({ abi: BATIN_POOL_ABI, data: log.data, topics: log.topics }) as any;
  if (ev.eventName === "DepositPending") {
    depositId = ev.args.id; c0 = ev.args.commitment0; c1 = ev.args.commitment1;
  }
}
if (depositId === undefined || !c0 || !c1) throw new Error("DepositPending event not found in shield receipt");
console.log(`pending deposit id ${depositId}`);

// 2. ASP approval via the solver helper (solver wallet is the ASP poster).
const approveHash = await approveBaseSepoliaDeposits({
  pool: POOL, privateKey: key, items: [{ id: depositId, c0, c1 }], rpcUrl: RPC,
});
const approveRc = await send("aspApprove", approveHash);

// 3. Scan: the shielded balance must now include the approved deposit.
await batin.sync(approveRc.blockNumber);
const privateAfterShield = batin.balance(2n);
console.log(`private USDC balance after approve: ${formatUnits(privateAfterShield, 6)}`);
if (privateAfterShield !== privateBefore + SHIELD) {
  throw new Error(`scan mismatch: expected ${privateBefore + SHIELD}, got ${privateAfterShield}`);
}

// 4. Unshield part of it to the fresh recipient address.
const unshieldTx = await batin.unshield(2n, UNSHIELD, recipient);
const unshieldRc = await send("unshield", await wallet.writeContract({
  address: POOL, abi: BATIN_POOL_ABI, functionName: "transact", args: callArgs(unshieldTx) as any,
}));

await batin.sync(unshieldRc.blockNumber);
const privateAfter = batin.balance(2n);
const recipientUsdcAfter = await usdcOf(recipient);
const solverUsdcAfter = await usdcOf(account.address);
const ethAfter = await pub.getBalance({ address: account.address });
console.log(`after: private ${formatUnits(privateAfter, 6)} USDC; recipient ${formatUnits(recipientUsdcAfter, 6)} USDC; solver ${formatEther(ethAfter)} ETH, ${formatUnits(solverUsdcAfter, 6)} USDC`);
if (privateAfter !== privateAfterShield - UNSHIELD) throw new Error("private balance mismatch after unshield");
if (recipientUsdcAfter !== recipientUsdcBefore + UNSHIELD) throw new Error("recipient USDC mismatch after unshield");
if (solverUsdcAfter !== solverUsdcBefore - SHIELD) throw new Error("solver USDC mismatch after shield");

console.log(JSON.stringify({
  pool: POOL, depositId: depositId.toString(), recipient, txs,
  privateUsdcBefore: privateBefore.toString(), privateUsdcAfter: privateAfter.toString(),
  recipientUsdcBefore: recipientUsdcBefore.toString(), recipientUsdcAfter: recipientUsdcAfter.toString(),
  solverEthBefore: ethBefore.toString(), solverEthAfter: ethAfter.toString(),
  solverUsdcBefore: solverUsdcBefore.toString(), solverUsdcAfter: solverUsdcAfter.toString(),
}, null, 2));
await (globalThis as any).curve_bn128?.terminate();
