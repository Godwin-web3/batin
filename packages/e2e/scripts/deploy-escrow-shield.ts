// Deploy Poseidon5 (circomlib) + one EscrowShieldFactory per stablecoin asset
// on Batin EVM testnets. TESTNET ONLY.
// Preferred path is the Foundry script (pin-checks Poseidon5 codehash + test
// vector, preflights pool.assetToken per asset):
//   packages/contracts/script/DeployEscrowFactories.s.sol
// This script remains for Poseidon5 creation-code generation and as a fallback:
//   PRINT_POSEIDON5_CODE=1 node scripts/deploy-escrow-shield.ts
//     prints circomlibjs poseidonContract.createCode(5) for
//     POSEIDON5_CREATION_CODE in the Foundry script.
//   SOLVER_WALLET_ENV=/path/solver-wallet.env CHAINS=base BATIN_POOL=0x... \
//     TOKEN_ID3=0x... node scripts/deploy-escrow-shield.ts
// Env per chain (suffix = upper-case chain name, e.g. BATIN_POOL_BASE):
//   BATIN_POOL[_<CHAIN>]   required, the multi-asset pool just deployed
//   TOKEN_ID2[_<CHAIN>]    asset id 2 token (default: canonical testnet USDC)
//   TOKEN_ID3[_<CHAIN>]    asset id 3 token (MockUSDG from the pool deploy)
//   POSEIDON5[_<CHAIN>]    optional existing Poseidon5 to reuse
//   ESCROW_MAX_FEE_ABS     raw 6dp units, default 1000000 (1 dollar stable)
// Prints JSON addresses; secrets never printed.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createPublicClient, createWalletClient, defineChain, http, keccak256, parseAbi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
// @ts-ignore circomlibjs ships no types
import { poseidonContract } from "circomlibjs";
import { TAG_COMMITMENT } from "../../sdk/src/index.ts";

const poseidonCode = poseidonContract.createCode(5) as Hex;
if (process.env.PRINT_POSEIDON5_CODE === "1") {
  console.log(poseidonCode);
  process.exit(0);
}

type Asset = { id: bigint; tokenEnv: string; defaultToken?: Hex };
const CHAINS: Record<string, { id: number; rpc: string; symbol: string; assets: Asset[] }> = {
  base: {
    id: 84532, rpc: "https://base-sepolia-rpc.publicnode.com", symbol: "ETH",
    assets: [
      { id: 2n, tokenEnv: "TOKEN_ID2", defaultToken: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" },
      { id: 3n, tokenEnv: "TOKEN_ID3" },
    ],
  },
  robinhood: {
    id: 46630, rpc: "https://rpc.testnet.chain.robinhood.com", symbol: "ETH",
    assets: [{ id: 3n, tokenEnv: "TOKEN_ID3" }],
  },
};

function envFor(name: string, chain: string): string | undefined {
  return process.env[`${name}_${chain.toUpperCase()}`] ?? process.env[name];
}
function requiredEnv(name: string, chain: string): Hex {
  const v = envFor(name, chain);
  if (!v || !/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${chain}: set ${name}_${chain.toUpperCase()} or ${name} to an address`);
  return v as Hex;
}

function solverKey(envFile: string): Hex {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*SOLVER_EVM_PRIVATE_KEY\s*=\s*"?([0-9a-fA-Fx]+)"?\s*$/);
    if (m) return (m[1].startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
  }
  throw new Error("SOLVER_EVM_PRIVATE_KEY not found");
}

const account = privateKeyToAccount(solverKey(process.env.SOLVER_WALLET_ENV!));
const factoryArtifact = JSON.parse(readFileSync(new URL("../../contracts/out/EscrowShield.sol/EscrowShieldFactory.json", import.meta.url), "utf8"));
// Poseidon5 pin (packages/contracts/src/Poseidon5Pin.sol): refuse to deploy
// anything but the exact circomlib Poseidon5. Creation code sha256 is
// checked before broadcast; runtime codehash + functional vector after.
const POSEIDON5_CREATION_SHA256 = "4e2f87a3b8dd97a052e4c383c412814dbd62af23a88a0cfedc812666bf80c040";
const POSEIDON5_RUNTIME_CODEHASH = "0xa8ed314c126cc96256257e54ee670ade6c4158d7aa8c770eba83bafb8cd3fddf";
const POSEIDON_12345 = 6183221330272524995739186171720101788151706631170188140075976616310159254464n;
const creationSha = createHash("sha256").update(Buffer.from(poseidonCode.slice(2), "hex")).digest("hex");
if (creationSha !== POSEIDON5_CREATION_SHA256) throw new Error(`poseidon5 creation code sha256 mismatch: ${creationSha}`);
const maxFeeAbs = BigInt(process.env.ESCROW_MAX_FEE_ABS ?? "1000000");
const wanted = (process.env.CHAINS ?? "base").split(",");
const out: Record<string, unknown> = {};

for (const name of wanted) {
  const c = CHAINS[name];
  if (!c) throw new Error(`unknown chain ${name} (known: ${Object.keys(CHAINS).join(",")})`);
  const pool = requiredEnv("BATIN_POOL", name);
  const chain = defineChain({ id: c.id, name, nativeCurrency: { name: c.symbol, symbol: c.symbol, decimals: 18 }, rpcUrls: { default: { http: [c.rpc] } }, testnet: true });
  const pub = createPublicClient({ chain, transport: http(c.rpc) });
  const wallet = createWalletClient({ chain, transport: http(c.rpc), account });
  if ((await pub.getChainId()) !== c.id) throw new Error(`${name}: wrong chain id`);
  const bal = await pub.getBalance({ address: account.address });
  console.log(`${name}: deployer ${account.address} balance ${bal} wei, pool ${pool}`);

  let poseidon5 = envFor("POSEIDON5", name) as Hex | undefined;
  let poseidon5Tx: Hex | undefined;
  if (!poseidon5) {
    poseidon5Tx = await wallet.deployContract({ abi: poseidonContract.generateABI(5), bytecode: poseidonCode });
    const pRc = await pub.waitForTransactionReceipt({ hash: poseidon5Tx, timeout: 180_000 });
    if (pRc.status !== "success" || !pRc.contractAddress) throw new Error(`${name}: poseidon5 deploy failed ${poseidon5Tx}`);
    poseidon5 = pRc.contractAddress;
    console.log(`${name}: Poseidon5 ${poseidon5} tx ${poseidon5Tx} gas ${pRc.gasUsed}`);
  } else {
    console.log(`${name}: reusing Poseidon5 ${poseidon5} (pin-check it with the Foundry script)`);
  }


  // Poseidon5 pin: runtime codehash + functional vector, fresh or reused.
  const runtime = await pub.getCode({ address: poseidon5 });
  if (!runtime || keccak256(runtime) !== POSEIDON5_RUNTIME_CODEHASH) throw new Error(`${name}: poseidon5 runtime codehash mismatch`);
  const vector = await pub.readContract({
    address: poseidon5,
    abi: parseAbi(["function poseidon(uint256[5]) pure returns (uint256)"]),
    functionName: "poseidon", args: [[1n, 2n, 3n, 4n, 5n]],
  });
  if (vector !== POSEIDON_12345) throw new Error(`${name}: poseidon5 functional vector mismatch: ${vector}`);

  const factories: Record<string, unknown> = {};
  for (const asset of c.assets) {
    const token = (envFor(asset.tokenEnv, name) as Hex | undefined) ?? asset.defaultToken;
    if (!token) throw new Error(`${name}: set ${asset.tokenEnv}_${name.toUpperCase()} or ${asset.tokenEnv} (asset id ${asset.id} token)`);
    // 6-arg ctor: pool, assetId, token, maxFeeAbs, poseidon5, tagCommitment.
    // The constructor reverts unless pool.assetToken(assetId) == token.
    const fHash = await wallet.deployContract({
      abi: factoryArtifact.abi, bytecode: factoryArtifact.bytecode.object as Hex,
      args: [pool, asset.id, token, maxFeeAbs, poseidon5, TAG_COMMITMENT],
    });
    const fRc = await pub.waitForTransactionReceipt({ hash: fHash, timeout: 180_000 });
    if (fRc.status !== "success" || !fRc.contractAddress) throw new Error(`${name}: factory id ${asset.id} deploy failed ${fHash}`);
    console.log(`${name}: EscrowShieldFactory asset ${asset.id} token ${token} -> ${fRc.contractAddress} tx ${fHash} gas ${fRc.gasUsed} block ${fRc.blockNumber}`);
    factories[String(asset.id)] = { token, escrowShieldFactory: fRc.contractAddress, factoryTx: fHash, deployBlock: Number(fRc.blockNumber) };
  }
  out[name] = { chainId: c.id, pool, poseidon5, poseidon5Tx, maxFeeAbs: String(maxFeeAbs), factories };
}
console.log("RESULT_JSON " + JSON.stringify(out));
