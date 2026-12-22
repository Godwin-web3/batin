// BNB Smart Chain testnet (97) smoke. TESTNET ONLY, MockUSDC (no value),
// unaudited, single-party trusted setup. Shield 1 MockUSDC -> ASP approve
// (solver wallet is poster) -> private balance -> unshield 0.4 to fresh
// address. Real Groth16 proofs via SDK BatinWallet.
// Usage: SOLVER_WALLET_ENV=... STATE_DIR=... node scripts/bnb-smoke.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hkdfSync } from "node:crypto";
import { createWalletClient, decodeEventLog, formatUnits, http, parseAbi, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BATIN_POOL_ABI, BatinWallet, BNB_TESTNET, BNB_TESTNET_DEPLOYMENT,
  callArgs, deriveKeys, generateSeed, publicClient,
} from "../../sdk/src/index.ts";

const req = (n: string) => { const v = process.env[n]; if (!v) throw new Error(`set ${n}`); return v; };
const DIR = req("STATE_DIR"); mkdirSync(DIR, { recursive: true, mode: 0o700 });
const load = (p: string, d: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
const secrets = load(`${DIR}/secrets.json`, {});
secrets.seedHex ??= Buffer.from(generateSeed()).toString("hex");
writeFileSync(`${DIR}/secrets.json`, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const log = (s: string, d: Record<string, unknown> = {}) => console.log(JSON.stringify({ step: s, ...d }));
const solverEnv = Object.fromEntries(readFileSync(req("SOLVER_WALLET_ENV"), "utf8").split("\n")
  .filter((l) => l.includes("=") && !l.startsWith("#"))
  .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const solver = privateKeyToAccount(solverEnv.SOLVER_EVM_PRIVATE_KEY as Hex);
const entry = privateKeyToAccount(("0x" + Buffer.from(hkdfSync("sha256",
  Buffer.from(secrets.seedHex, "hex"), Buffer.from("batin/app/v1/entry"),
  Buffer.from("evm:0"), 32)).toString("hex")) as Hex);
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function mint(address,uint256)",
]);
const pub = publicClient(BNB_TESTNET.rpcUrls.default.http[0], BNB_TESTNET);
if ((await pub.getChainId()) !== 97) throw new Error("testnet 97 only");
const gas = { gasPrice: 100_000_000n }; // BSC testnet minimum 0.1 gwei
const walletOf = (a: any) => createWalletClient({ account: a, chain: BNB_TESTNET, transport: http(BNB_TESTNET.rpcUrls.default.http[0]) });
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const w = new BatinWallet(deriveKeys(Buffer.from(secrets.seedHex, "hex")), {
  client: pub, prover, pool: BNB_TESTNET_DEPLOYMENT.pool, chainId: 97n,
  fromBlock: BNB_TESTNET_DEPLOYMENT.deployBlock, allowOtherPool: true,
  useArchive: false, logChunk: 2000n,
});
log("before", { entry: entry.address, solverBnb: formatUnits(await pub.getBalance({ address: solver.address }), 18) });
// fund entry gas + mint MockUSDC
let hash = await walletOf(solver).sendTransaction({ to: entry.address, value: 5_000_000_000_000_000n, ...gas });
await pub.waitForTransactionReceipt({ hash });
hash = await walletOf(entry).writeContract({ address: BNB_TESTNET_DEPLOYMENT.usdc, abi: ERC20, functionName: "mint", args: [entry.address, 2_000_000n], ...gas });
await pub.waitForTransactionReceipt({ hash });
await w.sync();
log("synced", { privateMockUsdc: formatUnits(w.balance(2n), 6) });
// shield 1 MockUSDC (self-submit, app Add path equivalent)
const shieldTx = await w.shield(2n, 1_000_000n);
hash = await walletOf(entry).writeContract({ address: BNB_TESTNET_DEPLOYMENT.usdc, abi: ERC20, functionName: "approve", args: [BNB_TESTNET_DEPLOYMENT.pool, 1_000_000n], ...gas });
await pub.waitForTransactionReceipt({ hash });
hash = await walletOf(entry).writeContract({ address: BNB_TESTNET_DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(shieldTx) as any, ...gas });
let rc = await pub.waitForTransactionReceipt({ hash });
if (rc.status !== "success") throw new Error(`shield reverted ${hash}`);
log("shielded", { hash });
// ASP approve (solver = poster): approve(ids, commitments)
let depId = -1n;
for (const l of rc.logs) {
  try { const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
    if (d.eventName === "DepositPending") depId = d.args.id; } catch {}
}
const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
const ASP = parseAbi(["function approve(uint256[] ids, bytes32[2][] commitments)"]);
hash = await walletOf(solver).writeContract({ address: BNB_TESTNET_DEPLOYMENT.pool, abi: ASP, functionName: "approve",
  args: [[depId], [[h32(shieldTx.commitments[0]), h32(shieldTx.commitments[1])]]], ...gas });
rc = await pub.waitForTransactionReceipt({ hash });
if (rc.status !== "success") throw new Error(`approve reverted ${hash}`);
log("approved", { id: depId.toString(), hash });
await w.sync();
const bal = w.balance(2n);
log("privateAfterShield", { mockUsdc: formatUnits(bal, 6) });
if (bal < 1_000_000n) throw new Error("private balance below 1 after approve");
// unshield 0.4 to fresh address, solver submits (relay pattern)
const fresh = privateKeyToAccount(generatePrivateKey());
const unTx = await w.unshield(2n, 400_000n, fresh.address, 0n, solver.address);
hash = await walletOf(solver).writeContract({ address: BNB_TESTNET_DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "transact", args: callArgs(unTx) as any, ...gas });
rc = await pub.waitForTransactionReceipt({ hash });
if (rc.status !== "success") throw new Error(`unshield reverted ${hash}`);
const got = await pub.readContract({ address: BNB_TESTNET_DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [fresh.address] }) as bigint;
await w.sync();
log("unshielded", { hash, fresh: fresh.address, received: formatUnits(got, 6), privateLeft: formatUnits(w.balance(2n), 6) });
if (got !== 400_000n) throw new Error("fresh recipient did not receive 0.4");
console.log("BNB SMOKE PASSED");
