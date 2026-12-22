// Robinhood Chain testnet (46630) deploy proof (2026-12-21): depth-27
// multi-asset pool 0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca, MockUSDG id 3.
// Live testnet txs: mint -> shield (instant, no ASP) -> private send ->
// claim link -> emergency exit -> per-asset escrow sweep.
// Usage: SOLVER_WALLET_ENV=/path/solver-wallet.env node scripts/robinhood-testnet-proof.ts
import { readFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, decodeEventLog, http, parseAbi, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, ROBINHOOD_TESTNET, callArgs,
  deriveKeys, encodeAddress, escrowShieldAddressV2, fetchEscrowSweeps,
  fetchPoolEvents, generateSeed, poolAbiFor, poolFunctionName, randomField,
  scanEvents, type ProvedTx, type Prover,
} from "../../sdk/src/index.ts";

const RPC = process.env.ROBINHOOD_TESTNET_RPC ?? "https://rpc.testnet.chain.robinhood.com";
const D = {
  chainId: 46630n,
  pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex,
  mockUsdg: "0x6A57A748771f2d499E4B499B51075feB382218A2" as Hex,
  escrowFactoryUsdg: "0x6c90875714f92934a0134b725d639ef83548897e" as Hex,
  poseidon5: "0x51e3bca940aebf614b994fcfac9ab2db6e0e792d" as Hex,
  deployBlock: 167618583n,
};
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
const pub = createPublicClient({ chain: ROBINHOOD_TESTNET, transport: http(RPC) });
const wal = createWalletClient({ account, chain: ROBINHOOD_TESTNET, transport: http(RPC) });
const prover27: Prover = async (input) =>
  (snarkjs as any).groth16.fullProve(input,
    new URL("../../circuits/build/main_joinsplit_js/main_joinsplit.wasm", import.meta.url).pathname,
    new URL("../../circuits/build/joinsplit_final.zkey", import.meta.url).pathname);

const txs: Record<string, string> = {};
async function send(label: string, req: any): Promise<Hex> {
  const hash = await wal.writeContract({ ...req, account, chain: ROBINHOOD_TESTNET });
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
  fromBlock: D.deployBlock, allowOtherPool: true, useArchive: false, logChunk: 50000n,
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
const ev = await fetchPoolEvents(pub as any, D.pool, D.deployBlock, 50000n);
ev.escrowSweeps = await fetchEscrowSweeps(pub as any, escrow, D.deployBlock, 50000n);
const scanned = scanEvents(ev, keysB, D.chainId, D.pool);
assertEq("B private USDG after escrow sweep", scanned.balances["3"] ?? 0n, 1_000_000n);

console.log("RESULT_JSON " + JSON.stringify({ pool: D.pool, escrow, txs }));
