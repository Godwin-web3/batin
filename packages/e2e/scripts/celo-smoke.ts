// Celo Sepolia testnet (11142220) smoke. TESTNET ONLY, real Celo Sepolia
// testnet USDC (no mainnet value), unaudited, single-party trusted setup.
// Shield 1 USDC -> ASP approve (solver wallet is poster) -> private balance
// -> unshield 0.4 to a fresh address. Real Groth16 proofs via SDK.
// Usage: SOLVER_WALLET_ENV=... STATE_DIR=... node scripts/celo-smoke.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hkdfSync } from "node:crypto";
import { createWalletClient, decodeEventLog, formatUnits, http, parseAbi, type Hex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BATIN_POOL_ABI, BatinWallet, CELO_SEPOLIA, CELO_SEPOLIA_DEPLOYMENT,
  callArgs, deriveKeys, generateSeed, publicClient,
} from "../../sdk/src/index.ts";

const req = (n: string) => { const v = process.env[n]; if (!v) throw new Error(`set ${n}`); return v; };
const DIR = req("STATE_DIR"); mkdirSync(DIR, { recursive: true, mode: 0o700 });
const load = (p: string, d: any) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : d);
const secrets = load(`${DIR}/secrets.json`, {});
secrets.seedHex ??= Buffer.from(generateSeed()).toString("hex");
secrets.freshKey ??= generatePrivateKey();
writeFileSync(`${DIR}/secrets.json`, JSON.stringify(secrets, null, 2), { mode: 0o600 });
const state = load(`${DIR}/state.json`, {});
const saveState = () => writeFileSync(`${DIR}/state.json`, JSON.stringify(state, null, 2), { mode: 0o600 });
const log = (s: string, d: Record<string, unknown> = {}) => console.log(JSON.stringify({ step: s, ...d }));
const solverEnv = Object.fromEntries(readFileSync(req("SOLVER_WALLET_ENV"), "utf8").split("\n")
  .filter((l) => l.includes("=") && !l.startsWith("#"))
  .map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const solver = privateKeyToAccount(solverEnv.SOLVER_EVM_PRIVATE_KEY as Hex);
const entry = privateKeyToAccount(("0x" + Buffer.from(hkdfSync("sha256",
  Buffer.from(secrets.seedHex, "hex"), Buffer.from("batin/app/v1/entry"),
  Buffer.from("evm:0"), 32)).toString("hex")) as Hex);
const fresh = privateKeyToAccount(secrets.freshKey as Hex);
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
]);
const rpc = CELO_SEPOLIA.rpcUrls.default.http[0];
const pub = publicClient(rpc, CELO_SEPOLIA);
if ((await pub.getChainId()) !== 11142220) throw new Error("Celo Sepolia testnet 11142220 only");
const walletOf = (a: any) => createWalletClient({ account: a, chain: CELO_SEPOLIA, transport: http(rpc) });
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const w = new BatinWallet(deriveKeys(Buffer.from(secrets.seedHex, "hex")), {
  client: pub, prover, pool: CELO_SEPOLIA_DEPLOYMENT.pool, chainId: 11142220n,
  fromBlock: CELO_SEPOLIA_DEPLOYMENT.deployBlock, allowOtherPool: true,
  useArchive: false, logChunk: 2000n,
});
const usdcBalance = (address: Hex) => pub.readContract({
  address: CELO_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20, functionName: "balanceOf", args: [address],
}) as Promise<bigint>;
log("before", {
  entry: entry.address, fresh: fresh.address,
  solverCelo: formatUnits(await pub.getBalance({ address: solver.address }), 18),
  solverUsdc: formatUnits(await usdcBalance(solver.address), 6),
});

if (!state.funded) {
  let hash = await walletOf(solver).sendTransaction({ to: entry.address, value: 50_000_000_000_000_000n });
  let rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`entry gas funding reverted ${hash}`);
  state.funded = { gasTx: hash };
  hash = await walletOf(solver).writeContract({
    address: CELO_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20, functionName: "transfer",
    args: [entry.address, 1_000_000n],
  });
  rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`entry USDC funding reverted ${hash}`);
  state.funded.usdcTx = hash;
  saveState();
  log("funded", state.funded);
}

await w.sync();
log("synced", { privateUsdc: formatUnits(w.balance(2n), 6) });

if (!state.shielded) {
  const shieldTx = await w.shield(2n, 1_000_000n);
  let hash = await walletOf(entry).writeContract({
    address: CELO_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20, functionName: "approve",
    args: [CELO_SEPOLIA_DEPLOYMENT.pool, 1_000_000n],
  });
  let rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`USDC approve reverted ${hash}`);
  state.shielded = { approveTx: hash, commitments: shieldTx.commitments.map(String) };
  saveState();
  hash = await walletOf(entry).writeContract({
    address: CELO_SEPOLIA_DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "shield",
    args: callArgs(shieldTx) as any,
  });
  rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`shield reverted ${hash}`);
  let depId = -1n;
  for (const l of rc.logs) {
    try {
      const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
      if (d.eventName === "DepositPending") depId = d.args.id;
    } catch {}
  }
  if (depId < 0n) throw new Error("DepositPending event not found");
  Object.assign(state.shielded, { hash, block: rc.blockNumber.toString(), depositId: depId.toString() });
  saveState();
  log("shielded", state.shielded);
}

if (!state.approved) {
  const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
  const ASP = parseAbi(["function approve(uint256[] ids, bytes32[2][] commitments)"]);
  const commitments = state.shielded.commitments.map((x: string) => h32(BigInt(x)));
  const hash = await walletOf(solver).writeContract({
    address: CELO_SEPOLIA_DEPLOYMENT.pool, abi: ASP, functionName: "approve",
    args: [[BigInt(state.shielded.depositId)], [commitments]],
  });
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`ASP approve reverted ${hash}`);
  state.approved = { hash, block: rc.blockNumber.toString() };
  saveState();
  log("approved", { id: state.shielded.depositId, ...state.approved });
}

await w.sync(BigInt(state.approved.block));
const privateAfterShield = w.balance(2n);
log("privateAfterShield", { usdc: formatUnits(privateAfterShield, 6) });
if (privateAfterShield < (state.unshielded ? 600_000n : 1_000_000n)) {
  throw new Error("private balance below expected amount after ASP approve");
}

if (!state.unshielded) {
  const freshBefore = await usdcBalance(fresh.address);
  const unTx = await w.unshield(2n, 400_000n, fresh.address, 0n, solver.address);
  const hash = await walletOf(solver).writeContract({
    address: CELO_SEPOLIA_DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "transact",
    args: callArgs(unTx) as any,
  });
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`unshield reverted ${hash}`);
  let freshAfter = await usdcBalance(fresh.address);
  for (let i = 0; freshAfter - freshBefore !== 400_000n && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    freshAfter = await usdcBalance(fresh.address);
  }
  await w.sync(rc.blockNumber);
  state.unshielded = {
    hash, block: rc.blockNumber.toString(), fresh: fresh.address,
    received: formatUnits(freshAfter - freshBefore, 6),
    privateLeft: formatUnits(w.balance(2n), 6),
  };
  saveState();
  log("unshielded", state.unshielded);
  if (freshAfter - freshBefore !== 400_000n) throw new Error("fresh recipient did not receive 0.4 USDC");
  if (w.balance(2n) !== privateAfterShield - 400_000n) throw new Error("private balance mismatch after unshield");
}
console.log("CELO SMOKE PASSED");

// Re-running after a lagging RPC read validates the recorded unshield too.
if (state.unshielded) {
  let freshBalance = await usdcBalance(fresh.address);
  for (let i = 0; freshBalance !== 400_000n && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    freshBalance = await usdcBalance(fresh.address);
  }
  if (freshBalance !== 400_000n) throw new Error(`fresh recipient balance ${freshBalance} != 400000`);
  if (state.unshielded.received !== "0.4") {
    state.unshielded.received = "0.4";
    saveState();
  }
  log("verified", state.unshielded);
}
