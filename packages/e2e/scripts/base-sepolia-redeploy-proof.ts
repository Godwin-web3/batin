// Base Sepolia redeploy proof (2026-12-21): depth-27 multi-asset pool
// 0xCbdDF68bb92B75e094533de26b0e287b9fB435BF. Live testnet txs, no simulation:
//   mint MockUSDG -> shield (instant, no ASP) -> private send -> claim link
//   -> emergency exit (outputCount 0) -> per-asset escrow sweep -> old depth-20 pool shield/approve/
//   unshield rescue with the remaining 0.01 USDC.
// Usage: SOLVER_WALLET_ENV=/path/solver-wallet.env node scripts/base-sepolia-redeploy-proof.ts
// Secrets are read from the env file, never printed. Fresh in-memory seeds;
// leftover MockUSDG notes are mock money with no value.
import { readFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, decodeEventLog, http, parseAbi, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, BATIN_POOL_ABI, callArgs,
  deriveKeys, encodeAddress, escrowShieldAddressV2, fetchEscrowSweeps,
  fetchPoolEvents, generateSeed, poolAbiFor, poolFunctionName, randomField,
  scanEvents, type ProvedTx, type Prover,
} from "../../sdk/src/index.ts";
import { approveBaseSepoliaDeposits } from "../../solver/src/aspApprove.ts";

const RPC = process.env.BASE_SEPOLIA_RPC ?? "https://base-sepolia-rpc.publicnode.com";
const D = BASE_SEPOLIA_DEPLOYMENT;
const OLD_POOL = "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27" as Hex;
const OLD_DEPLOY_BLOCK = 72085444n;
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "function mint(address,uint256)",
]);
const ESCROW_FACTORY_ABI = parseAbi(["function deploy(uint256,uint256,uint256,uint256) returns (address)"]);
const ESCROW_ABI = parseAbi([
  "function sweep((uint256[2],uint256[2][2],uint256[2]),(bytes32,bytes32[2],bytes32[2],int256,uint256,uint256,uint256),(address,address,bytes,bytes),uint256,uint256) payable returns (uint256)",
]);

function solverKey(envFile: string): Hex {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*SOLVER_EVM_PRIVATE_KEY\s*=\s*"?([0-9a-fA-Fx]+)"?\s*$/);
    if (m) return (m[1].startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
  }
  throw new Error("SOLVER_EVM_PRIVATE_KEY not found");
}
const account = privateKeyToAccount(solverKey(process.env.SOLVER_WALLET_ENV!));
const pub = createPublicClient({ chain: BASE_SEPOLIA, transport: http(RPC) });
const wal = createWalletClient({ account, chain: BASE_SEPOLIA, transport: http(RPC) });
const prover27: Prover = async (input) =>
  (snarkjs as any).groth16.fullProve(input,
    new URL("../../circuits/build/main_joinsplit_js/main_joinsplit.wasm", import.meta.url).pathname,
    new URL("../../circuits/build/joinsplit_final.zkey", import.meta.url).pathname);
const prover20: Prover = async (input) =>
  (snarkjs as any).groth16.fullProve(input,
    new URL("../../circuits/legacy-depth20/main_joinsplit.wasm", import.meta.url).pathname,
    new URL("../../circuits/legacy-depth20/joinsplit_final.zkey", import.meta.url).pathname);

const txs: Record<string, string> = {};
async function send(label: string, req: any): Promise<Hex> {
  const hash = await wal.writeContract({ ...req, account, chain: BASE_SEPOLIA });
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`${label} reverted ${hash}`);
  txs[label] = hash;
  console.log(`${label}: ${hash} block ${rc.blockNumber} gas ${rc.gasUsed}`);
  return hash;
}
async function submitPool(label: string, tx: ProvedTx, pool: Hex = D.pool, generation: 1 | 3 = 3) {
  return send(label, {
    address: pool, abi: poolAbiFor(tx, generation), functionName: poolFunctionName(tx),
    args: callArgs(tx) as any, value: 0n,
  });
}
const bal = async (token: Hex, who: Hex) =>
  pub.readContract({ address: token, abi: ERC20, functionName: "balanceOf", args: [who] }) as Promise<bigint>;
function assertEq(label: string, got: bigint, want: bigint) {
  if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`);
  console.log(`assert ${label} = ${want} ok`);
}

const keysA = deriveKeys(generateSeed());
const keysB = deriveKeys(generateSeed());
const addrA = { ownerPub: keysA.ownerPub, viewPub: keysA.viewPub };
const addrB = { ownerPub: keysB.ownerPub, viewPub: keysB.viewPub };
console.log(`deployer ${account.address} receiverB ${encodeAddress(addrB)}`);
const mkWallet = (keys: typeof keysA) => new BatinWallet(keys, {
  client: pub as any, prover: prover27, pool: D.pool, chainId: D.chainId,
  fromBlock: D.deployBlock, allowOtherPool: true, useArchive: false, logChunk: 2000n,
  depth: 27, variableOutputs: true,
});
const A = mkWallet(keysA);
const B = mkWallet(keysB);

// 1. Mint MockUSDG + shield 5 (instant).
await send("mintMockUsdg", { address: D.mockUsdg, abi: ERC20, functionName: "mint", args: [account.address, 10_000_000n] });
await A.sync();
await send("approveUsdg", { address: D.mockUsdg, abi: ERC20, functionName: "approve", args: [D.pool, 5_000_000n] });
await submitPool("shield5Usdg", await A.shield(3n, 5_000_000n));
await A.sync();
assertEq("A private USDG after shield", A.balance(3n), 5_000_000n);

// 2. Private send 2 USDG A -> B.
await submitPool("send2Usdg", await A.payAddress(3n, 2_000_000n, addrB));
await B.sync();
assertEq("B private USDG after send", B.balance(3n), 2_000_000n);

// 3. B creates 1 USDG claim link; A claims it.
const { link, tx: linkTx } = await B.createPaymentLink(3n, 1_000_000n);
await submitPool("createLink1Usdg", linkTx);
const claimed = await A.claim(link, async (tx) => ({ hash: await submitPool("claimLink1Usdg", tx) }));
if (claimed.status !== "claimed") throw new Error(`claim status ${claimed.status}`);
console.log("claim link claimed ok");
await A.sync();
assertEq("A private USDG after claim (5-2+1)", A.balance(3n), 4_000_000n);

// 4. B emergency-exits its remaining 1 USDG to a fresh public address.
await B.sync();
assertEq("B private USDG before exit", B.balance(3n), 1_000_000n);
const exitTo = privateKeyToAccount(generatePrivateKey()).address;
const exitTx = await B.emergencyExit(3n, exitTo);
if (poolFunctionName(exitTx) !== "emergencyExit" || exitTx.outputCount !== 0)
  throw new Error(`exit shape wrong: ${poolFunctionName(exitTx)} outputCount=${exitTx.outputCount}`);
await submitPool("emergencyExit1Usdg", exitTx);
assertEq("exit recipient public USDG", await bal(D.mockUsdg, exitTo), 1_000_000n);

// 5. Per-asset escrow: plain-send 1 USDG to B's asset-3 escrow, sweep fee 0
//    fee 0; B recovers the note (Swept blinding merged into scan).
const escrow = escrowShieldAddressV2(
  { factory: D.escrowFactoryUsdg, pool: D.pool, assetId: 3n, token: D.mockUsdg, maxFeeAbs: 1_000_000n, poseidon5: D.poseidon5 },
  keysB.ownerPub, keysB.viewPub, 0n) as Hex;
console.log(`B asset-3 escrow ${escrow}`);
await send("fundEscrow1Usdg", { address: D.mockUsdg, abi: ERC20, functionName: "transfer", args: [escrow, 1_000_000n] });
await send("deployEscrow", {
  address: D.escrowFactoryUsdg, abi: ESCROW_FACTORY_ABI, functionName: "deploy",
  args: [keysB.ownerPub, keysB.viewPub[0], keysB.viewPub[1], 0n],
});
await B.sync();
const blinding = randomField();
const sweepProof = await B.shieldTo(3n, 1_000_000n, addrB, blinding);
const [pr, ar, ex] = callArgs(sweepProof) as any;
await send("escrowSweep1Usdg", {
  address: escrow, abi: ESCROW_ABI, functionName: "sweep",
  args: [[pr.a, pr.b, pr.c],
    [ar.root, ar.nullifiers, ar.commitments, ar.extAmount, ar.fee, ar.publicAssetId, ar.outputCount ?? 2n],
    [ex.recipient, ex.relayer, ex.encryptedOutput0, ex.encryptedOutput1], blinding, 0n],
  value: 0n,
});
const ev = await fetchPoolEvents(pub as any, D.pool, D.deployBlock, 2000n);
ev.escrowSweeps = await fetchEscrowSweeps(pub as any, escrow, D.deployBlock, 2000n);
const scanned = scanEvents(ev, keysB, D.chainId, D.pool);
assertEq("B private USDG after escrow sweep", scanned.balances["3"] ?? 0n, 1_000_000n);

// 6. Old-shield rescue: legacy depth-20 pool still shields/approves/unshields
//    with the deployer's remaining testnet USDC (0.01).
const usdcBal = await bal(D.usdc, account.address);
console.log(`deployer USDC ${usdcBal}`);
if (usdcBal >= 5_000n) {
  const old = new BatinWallet(keysA, {
    client: pub as any, prover: prover20, pool: OLD_POOL, chainId: D.chainId,
    fromBlock: OLD_DEPLOY_BLOCK, allowOtherPool: true, useArchive: false, logChunk: 2000n,
  });
  await old.sync();
  await send("oldApproveUsdc", { address: D.usdc, abi: ERC20, functionName: "approve", args: [OLD_POOL, 5_000n] });
  const shieldTx = await old.shield(2n, 5_000n);
  const h = await submitPool("oldShieldUsdc", shieldTx, OLD_POOL, 1);
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  let depId: bigint | null = null;
  for (const l of rc.logs) {
    try {
      const d: any = decodeEventLog({ abi: BATIN_POOL_ABI as any, data: l.data, topics: l.topics });
      if (d.eventName === "DepositPending") depId = d.args.id;
    } catch { /* not ours */ }
  }
  if (depId === null) throw new Error("old DepositPending not found");
  const key = solverKey(process.env.SOLVER_WALLET_ENV!);
  const approveHash = await approveBaseSepoliaDeposits({
    pool: OLD_POOL, privateKey: key, rpcUrl: RPC,
    items: [{ id: depId, c0: ("0x" + shieldTx.commitments[0].toString(16).padStart(64, "0")) as Hex,
              c1: ("0x" + shieldTx.commitments[1].toString(16).padStart(64, "0")) as Hex }],
  });
  txs.oldAspApprove = approveHash;
  console.log(`oldAspApprove: ${approveHash}`);
  await old.sync();
  assertEq("old pool private USDC", old.balance(2n), 5_000n);
  const before = await bal(D.usdc, account.address);
  await submitPool("oldUnshieldUsdc", await old.unshield(2n, 4_000n, account.address), OLD_POOL, 1);
  assertEq("old rescue USDC returned", (await bal(D.usdc, account.address)) - before, 4_000n);
} else {
  console.log("old-shield rescue skipped: deployer USDC below 0.005");
}

console.log("RESULT_JSON " + JSON.stringify({ pool: D.pool, escrow, txs }));
