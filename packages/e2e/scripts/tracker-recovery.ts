// Deposit tracker recovery proof, BNB testnet (MockUSDC mintable; same
// pending-deposit recovery path as Base, where Godwin's 20 USDC stranded).
// Simulates Godwin's tab-switch: shield lands in pool, approval is never
// requested (page killed), public balance reads 0. A fresh wallet instance
// ("reload") must find the PENDING deposit by depositor scan and finish
// ASP approval by deposit id alone, then sync shows the private balance.
// Usage: SOLVER_WALLET_ENV=/path/solver-wallet.env SOLVER_URL=http://127.0.0.1:8787 \
//   node scripts/tracker-recovery.ts
import { readFileSync } from "node:fs";
import { createWalletClient, decodeEventLog, http, parseAbi, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, BATIN_POOL_ABI, BNB_TESTNET, BNB_TESTNET_DEPLOYMENT, callArgs,
  deriveKeys, generateSeed, publicClient,
} from "../../sdk/src/index.ts";

const RPC = process.env.BNB_RPC ?? "https://bsc-testnet-rpc.publicnode.com";
const SOLVER = (process.env.SOLVER_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const POOL = BNB_TESTNET_DEPLOYMENT.pool as Hex;
const USDC = BNB_TESTNET_DEPLOYMENT.usdc as Hex;
const AMT = 600_000n; // 0.6 USDC
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
]);

function solverKey(envFile: string): Hex {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*SOLVER_EVM_PRIVATE_KEY\s*=\s*"?([0-9a-fA-Fx]+)"?\s*$/);
    if (m) return (m[1].startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
  }
  throw new Error("SOLVER_EVM_PRIVATE_KEY not found");
}
const solver = privateKeyToAccount(solverKey(process.env.SOLVER_WALLET_ENV!));
const pub = publicClient(RPC, BNB_TESTNET);
if ((await pub.getChainId()) !== 97) throw new Error("refusing: not BNB testnet");
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const seed = generateSeed();
const openBase = () => new BatinWallet(deriveKeys(seed), {
  client: pub, prover, pool: POOL, chainId: BNB_TESTNET_DEPLOYMENT.chainId,
  fromBlock: BNB_TESTNET_DEPLOYMENT.deployBlock, allowOtherPool: true, useArchive: false, logChunk: 200n,
});

// Fresh deposit EOA funded by solver wallet (testnet).
const eoa = privateKeyToAccount(generatePrivateKey());
const solverWal = createWalletClient({ account: solver, chain: BNB_TESTNET, transport: http(RPC) });
const eoaWal = createWalletClient({ account: eoa, chain: BNB_TESTNET, transport: http(RPC) });
const MINT = parseAbi(["function mint(address,uint256)"]);
let h = await solverWal.writeContract({ address: USDC, abi: MINT, functionName: "mint", args: [eoa.address, AMT] });
await pub.waitForTransactionReceipt({ hash: h });
h = await solverWal.sendTransaction({ to: eoa.address, value: 5_000_000_000_000_000n });
await pub.waitForTransactionReceipt({ hash: h });
console.log(JSON.stringify({ step: "funded", eoa: eoa.address, amount: AMT.toString() }));

// Shield, then "tab kill": approval deliberately never requested.
const w1 = openBase();
await w1.sync();
const tx = await w1.shield(2n, AMT);
h = await eoaWal.writeContract({ address: USDC, abi: ERC20, functionName: "approve", args: [POOL, AMT] });
await pub.waitForTransactionReceipt({ hash: h });
const shieldHash = await eoaWal.writeContract({
  address: POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: 0n,
});
const rc = await pub.waitForTransactionReceipt({ hash: shieldHash });
if (rc.status !== "success") throw new Error("shield reverted");
let depositId = -1n;
for (const l of rc.logs) {
  try {
    const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
    if (d.eventName === "DepositPending") depositId = d.args.id;
  } catch {}
}
const publicAfter = await pub.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [eoa.address] });
console.log(JSON.stringify({ step: "shielded-approval-skipped", shieldHash, depositId: depositId.toString(), publicUsdc: publicAfter.toString() }));
if (publicAfter !== 0n) throw new Error("public balance should be 0 after shield");

// "Reload": fresh instance, pending scan by depositor (engine helper logic).
const next = await pub.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "nextDepositId" }) as bigint;
let found: { id: bigint; amount: bigint } | null = null;
for (let id = next - 1n; id >= 0n && id >= next - 64n; id--) {
  const d = await pub.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] }) as any;
  if (Number(d[3]) === 1 && String(d[1]).toLowerCase() === eoa.address.toLowerCase()) {
    found = { id, amount: BigInt(d[4]) }; break;
  }
  if (id === 0n) break;
}
if (!found || found.id !== depositId) throw new Error(`recovery scan failed: ${JSON.stringify(found)}`);
console.log(JSON.stringify({ step: "recovery-scan-found", id: found.id.toString(), amount: found.amount.toString() }));

// Finish approval by id alone (solver reads commitments from event).
const r = await fetch(`${SOLVER}/bnb-relay/approve`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ id: found.id.toString() }),
});
const j = await r.json();
if (!r.ok) throw new Error(`approve failed: ${JSON.stringify(j)}`);
console.log(JSON.stringify({ step: "approved-by-id", ...j }));

const w2 = openBase();
const state = await w2.sync();
const bal = state.balances[2] ?? 0n;
console.log(JSON.stringify({ step: "private-balance", usdc: bal.toString() }));
if (bal !== AMT) throw new Error(`expected private ${AMT}, got ${bal}`);
console.log("TRACKER RECOVERY PROOF PASS");
