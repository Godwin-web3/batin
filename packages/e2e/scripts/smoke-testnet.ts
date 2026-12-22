// Batin Gate 4 on-chain smoke test, Sei Atlantic-2 TESTNET (chain 1328) ONLY.
// NOT FOR PRODUCTION: the verifier comes from a single-party hackathon/testnet setup.
//
// Shields SEI and USDC (pending), ASP-approves both in one batch, does a private USDC transfer to a
// claim-link note and a private SEI transfer, claims the link against an old root, checks that the
// competing reclaim now fails (eth_call only), unshields USDC (with a relayer fee) and SEI, then
// ragequits a third, never-approved USDC deposit. Note keys are fresh random values and are never
// written anywhere: the remaining shielded change is deliberately left unspendable (dust).
//
// Usage: POOL=0x... node scripts/smoke-testnet.ts   (key file path: DEPLOYER_KEY_FILE)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import {
  createPublicClient, createWalletClient, http, defineChain, parseAbi, formatEther, type Hex, type Abi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { poolFlow, STEP_ORDER, type Step } from "../src/pool-flow.ts";
import { prove, shutdown, LEGACY_WASM, LEGACY_ZKEY, type ProvedStep } from "../src/prove.ts";

const RPC = "https://evm-rpc-testnet.sei-apis.com";
const USDC = "0x4fCF1784B31630811181f670Aea7A7bEF803eaED" as const;
const POOL = process.env.POOL as Hex;
if (!/^0x[0-9a-fA-F]{40}$/.test(POOL ?? "")) throw new Error("set POOL");
const KEY_FILE = process.env.DEPLOYER_KEY_FILE ?? "/workspace/sei-private-pay-keys/deployer-testnet.key";

const chain = defineChain({
  id: 1328, name: "Sei Atlantic-2", nativeCurrency: { name: "SEI", symbol: "SEI", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const raw = readFileSync(KEY_FILE, "utf8").trim();
const account = privateKeyToAccount((raw.startsWith("0x") ? raw : `0x${raw}`) as Hex);
const pub = createPublicClient({ chain, transport: http(RPC) });
const wallet = createWalletClient({ chain, transport: http(RPC), account });
if ((await pub.getChainId()) !== 1328) throw new Error("not chain 1328");

const POOL_ABI = JSON.parse(
  readFileSync(new URL("../../contracts/out/BatinPool.sol/BatinPool.json", import.meta.url), "utf8"),
).abi as Abi;
const ERC20 = parseAbi([
  "function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)",
]);

const me = account.address;
const steps = poolFlow({
  pool: POOL, chainId: 1328n, random: true,
  sei: 2n * 10n ** 17n, seiToBob: 5n * 10n ** 16n, // 0.2 SEI shielded, 0.05 SEI to bob
  usdc: 2_000_000n, usdcToLink: 1_000_000n, unshieldFee: 100_000n, usdcRefund: 500_000n,
  recipient: me, relayer: me, // unshielded funds come back to the deployer
});

console.log("proving", STEP_ORDER.length, "steps against pool", POOL);
const proved: Record<string, ProvedStep> = {};
for (const n of STEP_ORDER) proved[n] = await prove(steps[n], { wasm: LEGACY_WASM, zkey: LEGACY_ZKEY }); // deployed pool: depth 20
await shutdown();

const callArgs = (p: ProvedStep) => [
  { a: p.proof.a.map(BigInt), b: p.proof.b.map((r) => r.map(BigInt)), c: p.proof.c.map(BigInt) },
  {
    root: p.args.root, nullifiers: p.args.nullifiers, commitments: p.args.commitments,
    extAmount: BigInt(p.args.extAmount), fee: BigInt(p.args.fee), publicAssetId: BigInt(p.args.publicAssetId),
  },
  p.ext,
] as const;

const results: Record<string, unknown>[] = [];
async function send(label: string, req: { address: Hex; abi: Abi; functionName: string; args: readonly unknown[]; value?: bigint }) {
  const { request } = await pub.simulateContract({ ...req, account } as any);
  const hash = await wallet.writeContract(request as any);
  const r = await pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  const row = { step: label, tx: hash, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed),
    feeSei: formatEther(r.gasUsed * r.effectiveGasPrice) };
  results.push(row);
  console.log(row);
  return r;
}
const poolCall = (fn: string, args: readonly unknown[], value?: bigint) =>
  ({ address: POOL, abi: POOL_ABI, functionName: fn, args, value });
const read = (fn: string, args: readonly unknown[] = []) =>
  pub.readContract({ address: POOL, abi: POOL_ABI, functionName: fn, args } as any) as Promise<any>;
const usdcBal = (a: Hex) => pub.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [a] });

async function transact(name: string) {
  const p = proved[name];
  if (!(await read("isKnownRoot", [p.args.root]))) throw new Error(`${name}: root not known on-chain`);
  return send(name, poolCall("transact", callArgs(p)));
}

// 1. Shield SEI, shield USDC, shield a USDC deposit that will be ragequit.
await send("shieldSei", poolCall("shield", callArgs(proved.shieldSei), BigInt(proved.shieldSei.args.extAmount)));
await send("approveUsdcAllowance", { address: USDC, abi: ERC20 as Abi, functionName: "approve", args: [POOL, 2_500_000n] });
await send("shieldUsdc", poolCall("shield", callArgs(proved.shieldUsdc)));
await send("shieldUsdcRefund", poolCall("shield", callArgs(proved.shieldUsdcRefund)));
console.log("pending SEI", await read("pendingTotal", [1n]), "pending USDC", await read("pendingTotal", [2n]));

// 2. ASP poster approves deposits 0 and 1 in one batch (one new root).
await send("aspApprove[0,1]", poolCall("approve", [[0n, 1n], [proved.shieldSei.args.commitments, proved.shieldUsdc.args.commitments]]));
const root = await read("currentRoot");
if (root !== proved.transferUsdc.args.root) throw new Error("on-chain root != SDK model root");
console.log("on-chain root matches SDK tree model:", root);

// 3. Private transfers.
await transact("transferUsdc");
await transact("transferSei");
await transact("claim"); // proven against an older root (R5)

// 4. The competing reclaim of the same link must now fail (simulated only; no gas spent).
try {
  await pub.simulateContract({ ...poolCall("transact", callArgs(proved.reclaim)), account } as any);
  throw new Error("reclaim unexpectedly succeeded");
} catch (e: any) {
  const msg = String(e?.shortMessage ?? e?.message ?? e);
  if (!/NullifierSpent/.test(msg + JSON.stringify(e?.cause?.data ?? ""))) throw e;
  console.log("reclaim after claim -> NullifierSpent (eth_call)");
  results.push({ step: "reclaim (eth_call)", result: "reverted NullifierSpent" });
}

// 5. Unshield USDC (relayer = deployer, fee 0.1 USDC) and SEI.
await transact("unshieldUsdc");
await transact("unshieldSei");

// 6. Ragequit the never-approved deposit (id 2).
await send("refund(2)", poolCall("refund", [2n]));

const final = {
  poolSei: formatEther(await pub.getBalance({ address: POOL })),
  poolUsdc: Number(await usdcBal(POOL)) / 1e6,
  pendingSei: String(await read("pendingTotal", [1n])),
  pendingUsdc: String(await read("pendingTotal", [2n])),
  nextIndex: String(await read("nextIndex")),
  nextDepositId: String(await read("nextDepositId")),
};
console.log("final", final);
// Expected shielded remainder: 0.15 SEI (alice change) and 1 USDC (alice change).
if (final.poolSei !== "0.15" || final.poolUsdc !== 1 || final.pendingSei !== "0" || final.pendingUsdc !== "0") {
  throw new Error("unexpected final balances");
}

mkdirSync(new URL("../smoke-results/", import.meta.url), { recursive: true });
writeFileSync(new URL("../smoke-results/atlantic-2.json", import.meta.url), JSON.stringify({
  note: "Gate 4 smoke test on Sei Atlantic-2 testnet. NOT FOR PRODUCTION (single-party testnet setup). Ciphertexts are placeholders.",
  chainId: 1328, pool: POOL, sender: me, ranAt: new Date().toISOString(),
  proveMs: Object.fromEntries(STEP_ORDER.map((n) => [n, proved[n].proveMs])),
  txs: results, final,
}, null, 2) + "\n");
