// Redeploy proof (2026-12-24): depth-27 multi-asset no-ASP pool on
// Sei/Elysium/BNB/Celo. Live testnet txs: shield (instant) -> private
// send -> claim link -> withdraw -> emergency exit -> escrow sweep,
// with balance asserts at each step. Throwaway receiver keys; the
// deployer/solver wallet only funds + submits.
// Usage: SOLVER_WALLET_ENV=/path/solver-wallet.env node scripts/redeploy-pool-proof.ts <sei|elysium|bnb|celo>
import { readFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, defineChain, http, parseAbi, type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";
import * as snarkjs from "snarkjs";
import {
  BatinWallet, callArgs, deriveKeys, encodeAddress, escrowShieldAddressV2,
  fetchEscrowSweeps, fetchPoolEvents, generateSeed, poolAbiFor, poolFunctionName,
  randomField, scanEvents, type ProvedTx, type Prover,
} from "../../sdk/src/index.ts";

const CHAINS: Record<string, any> = {
  sei: {
    id: 1328, rpc: "https://evm-rpc-testnet.sei-apis.com", name: "Sei Atlantic-2",
    pool: "0x5c21f349Ce0C2e3156aAc55a094B84789d46F673", deployBlock: 291722173n,
    token: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", mock: false,
    factory: "0x3a80A5ed68f886A32f1ead4F00D8a80Af4150A9B",
    poseidon5: "0xd87c6a7530d172f84053fd8e78be031523c3749b", logChunk: 2000n,
  },
  elysium: {
    id: 99801, rpc: "https://testnet-rpc.elysium.kinetiq.xyz", name: "Elysium testnet",
    pool: "0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e", deployBlock: 38018803n,
    token: "0x6A57A748771f2d499E4B499B51075feB382218A2", mock: true,
    factory: "0xC24E1B0963979b309faaA05F3B28E238E86cab47",
    poseidon5: "0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b", logChunk: 2000n,
  },
  bnb: {
    id: 97, rpc: "https://data-seed-prebsc-1-s1.binance.org:8545", name: "BNB Smart Chain testnet",
    pool: "0xd8048a234ad66586c70Fd71dCAe04049217e2330", deployBlock: 150343371n,
    token: "0x6A57A748771f2d499E4B499B51075feB382218A2", mock: true,
    factory: "0x8b3fF82D02C976FD1929e91249cF88419BA2120A",
    poseidon5: "0x2ef273470de68ca8642112b82c61e61dbf8eccf4", logChunk: 9000n,
  },
  celo: {
    id: 11142220, rpc: "https://forno.celo-sepolia.celo-testnet.org", name: "Celo Sepolia",
    pool: "0xcDDFf1160357Ae8980364844A2a90bD7e875843c", deployBlock: 44837591n,
    token: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", mock: false,
    factory: "0xC06160e86f8a48893ae69a298Ad492E5103e8662",
    poseidon5: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f", logChunk: 9000n,
  },
};
const D = CHAINS[process.argv[2]];
if (D && process.env.PROOF_RPC) D.rpc = process.env.PROOF_RPC;
if (!D?.pool) throw new Error("usage: redeploy-pool-proof.ts <sei|elysium|bnb|celo>");
// Celo: use viem's celoSepolia definition so CIP-64 feeCurrency txs
// serialize; gas is paid in USDC via the FeeCurrencyDirectory adapter
// for the Celo Sepolia USDC token (adaptedToken verified on-chain
// 2026-12-24), because the solver CELO float is too thin for proof gas.
const CELO_USDC_FEE_ADAPTER = "0xbf1441Ea57f43f35f713431001f35742c88071c7";
const chain: any = process.argv[2] === "celo"
  ? { ...celoSepolia, rpcUrls: { default: { http: [D.rpc] } } }
  : defineChain({
      id: D.id, name: D.name, nativeCurrency: { name: "Native", symbol: "NATIVE", decimals: 18 },
      rpcUrls: { default: { http: [D.rpc] } }, testnet: true,
    });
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
const pub = createPublicClient({ chain, transport: http(D.rpc) });
const wal = createWalletClient({ account, chain, transport: http(D.rpc) });
const prover27: Prover = async (input) =>
  (snarkjs as any).groth16.fullProve(input,
    new URL("../../circuits/build/main_joinsplit_js/main_joinsplit.wasm", import.meta.url).pathname,
    new URL("../../circuits/build/joinsplit_final.zkey", import.meta.url).pathname);
const txs: Record<string, string> = {};
async function send(label: string, req: any): Promise<Hex> {
  const hash = await wal.writeContract({
    ...req, account, chain,
    ...(process.argv[2] === "celo" ? { feeCurrency: CELO_USDC_FEE_ADAPTER } : {}),
  } as any);
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (rc.status !== "success") throw new Error(`${label} reverted ${hash}`);
  txs[label] = hash;
  console.log(`${label}: ${hash} block ${rc.blockNumber} gas ${rc.gasUsed}`);
  return hash;
}
const submitPool = (label: string, tx: ProvedTx) =>
  send(label, { address: D.pool, abi: poolAbiFor(tx, 3), functionName: poolFunctionName(tx), args: callArgs(tx) as any, value: 0n });
const bal = async (who: Hex) =>
  pub.readContract({ address: D.token, abi: ERC20, functionName: "balanceOf", args: [who] }) as Promise<bigint>;
function assertEq(label: string, got: bigint, want: bigint) {
  if (got !== want) throw new Error(`${label}: got ${got}, want ${want}`);
  console.log(`assert ${label} = ${want} ok`);
}
const keysA = deriveKeys(generateSeed());
const keysB = deriveKeys(generateSeed());
const addrB = { ownerPub: keysB.ownerPub, viewPub: keysB.viewPub };
console.log(`${D.name} pool ${D.pool} deployer ${account.address} receiverB ${encodeAddress(addrB)}`);
const mkWallet = (keys: typeof keysA) => new BatinWallet(keys, {
  client: pub as any, prover: prover27, pool: D.pool, chainId: BigInt(D.id),
  fromBlock: D.deployBlock, allowOtherPool: true, useArchive: false, logChunk: D.logChunk,
  depth: 27, variableOutputs: true,
});
// Public RPCs lag a few blocks behind receipts; retry sync until the
// expected private balance is visible instead of asserting on stale logs.
async function syncUntil(w: any, want: bigint, label: string) {
  for (let i = 0; i < 12; i++) {
    await w.sync();
    if (w.balance(2n) === want) { console.log(`assert ${label} = ${want} ok`); return; }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  assertEq(label, w.balance(2n), want);
}
async function balUntil(who: Hex, want: bigint, label: string) {
  for (let i = 0; i < 12; i++) {
    if ((await bal(who)) === want) { console.log(`assert ${label} = ${want} ok`); return; }
    await new Promise((r) => setTimeout(r, 5_000));
  }
  assertEq(label, await bal(who), want);
}
const A = mkWallet(keysA);
const B = mkWallet(keysB);

// Amounts (6dp): shield 0.012, send 0.005, link 0.002, withdraw 0.003,
// B exits 0.003, escrow sweep 0.002. Fits small real-USDC floats.
if (D.mock) await send("mintMockUsdc", { address: D.token, abi: ERC20, functionName: "mint", args: [account.address, 1_000_000n] });
await A.sync();
await send("approveUsdc", { address: D.token, abi: ERC20, functionName: "approve", args: [D.pool, 1_000_000n] });
const shieldTx = await A.shield(2n, 12_000n);
// Celo forno is load-balanced and lags receipts: let allowance/root settle.
await new Promise((r) => setTimeout(r, 30_000));
await submitPool("shield", shieldTx);
await syncUntil(A, 12_000n, "A private after shield");

await submitPool("privateSend", await A.payAddress(2n, 5_000n, addrB));
await syncUntil(B, 5_000n, "B private after send");

const { link, tx: linkTx } = await B.createPaymentLink(2n, 2_000n);
await submitPool("createLink", linkTx);
let claimed: any;
for (let i = 0; i < 12; i++) {
  claimed = await A.claim(link, async (tx) => ({ hash: await submitPool("claimLink", tx) }));
  if (claimed.status === "claimed") break;
  await new Promise((r) => setTimeout(r, 5_000));
}
if (claimed.status !== "claimed") throw new Error(`claim status ${claimed.status}`);
await syncUntil(A, 9_000n, "A private after claim (12-5+2)");

const withdrawTo = privateKeyToAccount(generatePrivateKey()).address;
await submitPool("withdraw", await A.unshield(2n, 3_000n, withdrawTo));
await balUntil(withdrawTo, 3_000n, "withdraw recipient public");
await syncUntil(A, 6_000n, "A private after withdraw");

await syncUntil(B, 3_000n, "B private before exit");
const exitTo = privateKeyToAccount(generatePrivateKey()).address;
const exitTx = await B.emergencyExit(2n, exitTo);
if (poolFunctionName(exitTx) !== "emergencyExit" || exitTx.outputCount !== 0)
  throw new Error(`exit shape wrong: ${poolFunctionName(exitTx)} outputCount=${exitTx.outputCount}`);
await submitPool("emergencyExit", exitTx);
await balUntil(exitTo, 3_000n, "exit recipient public");

const escrow = escrowShieldAddressV2(
  { factory: D.factory, pool: D.pool, assetId: 2n, token: D.token, maxFeeAbs: 1_000_000n, poseidon5: D.poseidon5 },
  keysB.ownerPub, keysB.viewPub, 0n) as Hex;
console.log(`B asset-2 escrow ${escrow}`);
await send("fundEscrow", { address: D.token, abi: ERC20, functionName: "transfer", args: [escrow, 2_000n] });
await send("deployEscrow", {
  address: D.factory, abi: ESCROW_FACTORY_ABI, functionName: "deploy",
  args: [keysB.ownerPub, keysB.viewPub[0], keysB.viewPub[1], 0n],
});
await B.sync();
const blinding = randomField();
const sweepProof = await B.shieldTo(2n, 2_000n, addrB, blinding);
const [pr, ar, ex] = callArgs(sweepProof) as any;
await send("escrowSweep", {
  address: escrow, abi: ESCROW_ABI, functionName: "sweep",
  args: [[pr.a, pr.b, pr.c],
    [ar.root, ar.nullifiers, ar.commitments, ar.extAmount, ar.fee, ar.publicAssetId, ar.outputCount ?? 2n],
    [ex.recipient, ex.relayer, ex.encryptedOutput0, ex.encryptedOutput1], blinding, 0n],
  value: 0n,
});
let sweptBal = 0n;
for (let i = 0; i < 8 && sweptBal !== 2_000n; i++) {
  if (i) await new Promise((r) => setTimeout(r, 5_000));
  const ev = await fetchPoolEvents(pub as any, D.pool, D.deployBlock, D.logChunk);
  ev.escrowSweeps = await fetchEscrowSweeps(pub as any, escrow, D.deployBlock, D.logChunk);
  sweptBal = scanEvents(ev, keysB, BigInt(D.id), D.pool).balances["2"] ?? 0n;
}
assertEq("B private after escrow sweep", sweptBal, 2_000n);

console.log("RESULT_JSON " + JSON.stringify({ chain: process.argv[2], pool: D.pool, escrow, txs }));
