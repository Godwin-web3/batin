// End-to-end proof: permissionless escrow shield + permissionless relayer
// fee on Base Sepolia TESTNET. A FRESH sweeper key (not Batin, not the
// receiver) deploys the escrow, sweeps for a capped fee, and later
// relays the receiver's unshield for a proof-bound fee (deducted mode).
// The only Batin-operated step left is ASP approval of the pending deposit
// (documented trust limit). Secrets from files/env, never printed.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createWalletClient, http, parseAbi, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, BATIN_POOL_ABI, callArgs,
  deriveKeys, escrowShieldAddress, generateSeed, publicClient, randomField,
  unshieldAmounts,
} from "../../sdk/src/index.ts";
import { approveBaseSepoliaDeposits } from "../../solver/src/aspApprove.ts";

const RPC = "https://base-sepolia-rpc.publicnode.com";
const POOL = BASE_SEPOLIA_DEPLOYMENT.pool;
const USDC = BASE_SEPOLIA_DEPLOYMENT.usdc;
const FACTORY = "0x7831446973ee1b2cac98350aa84a0fd3f9e0d912" as Hex;
const POSEIDON5 = "0xd35e3ca3766cf55c67e1324868d4408d1ed706c0" as Hex;
const GROSS = 40_000n, SWEEP_FEE = 800n, NET = GROSS - SWEEP_FEE;

function solverKey(envFile: string): Hex {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*SOLVER_EVM_PRIVATE_KEY\s*=\s*"?([0-9a-fA-Fx]+)"?\s*$/);
    if (m) return (m[1].startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
  }
  throw new Error("solver key not found");
}
function loadOrCreate(file: string, create: () => string): string {
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  const v = create(); writeFileSync(file, v + "\n", { mode: 0o600 }); return v;
}

const solver = privateKeyToAccount(solverKey(process.env.SOLVER_WALLET_ENV!));
const dir = process.env.PROOF_DIR!;
const seed = Uint8Array.from(Buffer.from(loadOrCreate(`${dir}/escrow-receiver-seed.hex`, () => Buffer.from(generateSeed()).toString("hex")), "hex"));
const sweeper = privateKeyToAccount(loadOrCreate(`${dir}/escrow-sweeper.key`, () => generatePrivateKey()) as Hex);
const recipient = privateKeyToAccount(loadOrCreate(`${dir}/escrow-recipient.key`, () => generatePrivateKey()) as Hex).address;

const pub = publicClient(RPC, BASE_SEPOLIA);
const solverWallet = createWalletClient({ chain: BASE_SEPOLIA, transport: http(RPC), account: solver });
const sweeperWallet = createWalletClient({ chain: BASE_SEPOLIA, transport: http(RPC), account: sweeper });
const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const FACTORY_ABI = parseAbi(["function escrowAddress(uint256,uint256) view returns (address)", "function deploy(uint256,uint256) returns (address)"]);
const ESCROW_ABI = parseAbi([
  "function sweep((uint256[2],uint256[2][2],uint256[2]),(bytes32,bytes32[2],bytes32[2],int256,uint256,uint256),(address,address,bytes,bytes),uint256,uint256) returns (uint256)",
]);
const usdcOf = (a: Hex) => pub.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [a] });
async function send(label: string, hash: Hex) {
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`${label} reverted ${hash}`);
  console.log(`${label}: ${hash} block ${rc.blockNumber} gas ${rc.gasUsed}`);
  return rc;
}

const receiverKeys = deriveKeys(seed);
const ownerPub = receiverKeys.ownerPub;
// 1. Client-side derivation, zero server calls; cross-check factory view.
const escrow = escrowShieldAddress({ factory: FACTORY, pool: POOL, usdc: USDC, poseidon5: POSEIDON5 }, ownerPub, receiverKeys.viewPub, 0n) as Hex;
const onChain = await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "escrowAddress", args: [ownerPub, receiverKeys.viewPub[0], receiverKeys.viewPub[1], 0n] });
console.log(`escrow derived client-side ${escrow}; factory view ${onChain}; match ${escrow.toLowerCase() === onChain.toLowerCase()}`);
if (escrow.toLowerCase() !== onChain.toLowerCase()) throw new Error("derivation mismatch");

// 2. Plain USDC transfer into the (undeployed) escrow, like an exchange send.
console.log(`solver USDC ${await usdcOf(solver.address)}, sweeper ${sweeper.address}`);
await send("fund escrow", await solverWallet.writeContract({ address: USDC, abi: ERC20, functionName: "transfer", args: [escrow, GROSS] }));
// Gas float for the fresh sweeper (anyone could fund their own).
await send("fund sweeper gas", await solverWallet.sendTransaction({ to: sweeper.address, value: 2_000_000_000_000_000n }));

// 3. Fresh sweeper deploys escrow + sweeps. Proof binds note to receiver.
await send("sweeper deploys escrow", await sweeperWallet.writeContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "deploy", args: [ownerPub, receiverKeys.viewPub[0], receiverKeys.viewPub[1], 0n] }));
// Deployed testnet pools are depth 20 / 11-input: prove with the legacy
// artifacts, never packages/circuits/build (depth-27 candidate).
const BUILD = new URL("../../circuits/legacy-depth20/", import.meta.url).pathname;
const prover = async (input: Record<string, unknown>) =>
  snarkjs.groth16.fullProve(input, BUILD + "main_joinsplit.wasm", BUILD + "joinsplit_final.zkey");
const sweeperBatin = new BatinWallet(deriveKeys(generateSeed()), {
  client: pub, prover, pool: POOL, chainId: BASE_SEPOLIA_DEPLOYMENT.chainId,
  fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock, allowOtherPool: true, useArchive: false, logChunk: 10_000n,
});
await sweeperBatin.sync(0n, { scan: false });
const blinding = randomField();
const shieldTx = await sweeperBatin.shieldTo(2n, NET, { ownerPub, viewPub: receiverKeys.viewPub }, blinding);
const [proof, args, ext] = callArgs(shieldTx);
const sweepRc = await send("anyone-sweep (fresh key)", await sweeperWallet.writeContract({
  address: escrow, abi: ESCROW_ABI, functionName: "sweep",
  args: [[proof.a, proof.b, proof.c], [args.root, args.nullifiers, args.commitments, args.extAmount, args.fee, args.publicAssetId], [ext.recipient, ext.relayer, ext.encryptedOutput0, ext.encryptedOutput1], blinding, SWEEP_FEE] as any,
}));
console.log(`escrow USDC after sweep ${await usdcOf(escrow)}, sweeper USDC ${await usdcOf(sweeper.address)} (fee)`);

// 4. ASP approval (remaining operator step, delay-only) then receiver scan.
const nextId = await pub.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "nextDepositId" }) as bigint;
const depositId = nextId - 1n;
const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
await approveBaseSepoliaDeposits({ pool: POOL, privateKey: solverKey(process.env.SOLVER_WALLET_ENV!), rpcUrl: RPC, items: [{ id: depositId, c0: h32(shieldTx.commitments[0]), c1: h32(shieldTx.commitments[1]) }] });
console.log(`ASP approved deposit ${depositId}`);
const receiver = new BatinWallet(receiverKeys, {
  client: pub, prover, pool: POOL, chainId: BASE_SEPOLIA_DEPLOYMENT.chainId,
  fromBlock: BASE_SEPOLIA_DEPLOYMENT.deployBlock, allowOtherPool: true, useArchive: false, logChunk: 10_000n,
});
await receiver.sync();
console.log(`receiver private USDC ${receiver.balance(2n)} (expected ${NET})`);
if (receiver.balance(2n) !== NET) throw new Error("receiver balance mismatch");

// 5. Permissionless relayer unshield, deducted mode: 0.5 total leaves,
//    recipient gets amount-fee, fresh relayer earns the fee proof-bound.
const { recipientAmount, fee } = unshieldAmounts(20_000n, 1_000n, "deducted");
const unshieldTx = await receiver.unshield(2n, recipientAmount, recipient, fee, sweeper.address);
const [p2, a2, e2] = callArgs(unshieldTx);
await send("relayer submits unshield", await sweeperWallet.writeContract({
  address: POOL, abi: BATIN_POOL_ABI, functionName: "transact", args: [p2, a2, e2] as any,
}));
console.log(`recipient USDC ${await usdcOf(recipient)} (expected ${recipientAmount}), relayer USDC ${await usdcOf(sweeper.address)} (sweep+relay fees)`);
await receiver.sync();
console.log(`receiver private USDC after ${receiver.balance(2n)}`);
console.log("PROOF_OK escrow-shield + permissionless relayer fee, Base Sepolia");
