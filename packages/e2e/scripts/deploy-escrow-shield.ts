// Deploy Poseidon5 (circomlib) + EscrowShieldFactory on Batin EVM testnets.
// TESTNET ONLY. Usage: SOLVER_WALLET_ENV=/path/solver-wallet.env CHAINS=base,celo node scripts/deploy-escrow-shield.ts
// Prints JSON addresses; secrets never printed.
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
// @ts-ignore circomlibjs ships no types
import { poseidonContract } from "circomlibjs";
import { TAG_COMMITMENT } from "../../sdk/src/index.ts";

const CHAINS: Record<string, { id: number; rpc: string; pool: Hex; usdc: Hex; symbol: string }> = {
  sei: { id: 1328, rpc: "https://evm-rpc-testnet.sei-apis.com", pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D", usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", symbol: "SEI" },
  base: { id: 84532, rpc: "https://base-sepolia-rpc.publicnode.com", pool: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", symbol: "ETH" },
  elysium: { id: 99801, rpc: "https://testnet-rpc.elysium.kinetiq.xyz", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", symbol: "HYPE" },
  bnb: { id: 97, rpc: "https://bsc-testnet-rpc.publicnode.com", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", symbol: "tBNB" },
  celo: { id: 11142220, rpc: "https://forno.celo-sepolia.celo-testnet.org", pool: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45", usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", symbol: "CELO" },
};

function solverKey(envFile: string): Hex {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*SOLVER_EVM_PRIVATE_KEY\s*=\s*"?([0-9a-fA-Fx]+)"?\s*$/);
    if (m) return (m[1].startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
  }
  throw new Error("SOLVER_EVM_PRIVATE_KEY not found");
}

const account = privateKeyToAccount(solverKey(process.env.SOLVER_WALLET_ENV!));
const factoryArtifact = JSON.parse(readFileSync(new URL("../../contracts/out/EscrowShield.sol/EscrowShieldFactory.json", import.meta.url), "utf8"));
const poseidonCode = poseidonContract.createCode(5) as Hex;
const wanted = (process.env.CHAINS ?? "base").split(",");
const out: Record<string, unknown> = {};

for (const name of wanted) {
  const c = CHAINS[name];
  if (!c) throw new Error(`unknown chain ${name}`);
  const chain = defineChain({ id: c.id, name, nativeCurrency: { name: c.symbol, symbol: c.symbol, decimals: 18 }, rpcUrls: { default: { http: [c.rpc] } }, testnet: true });
  const pub = createPublicClient({ chain, transport: http(c.rpc) });
  const wallet = createWalletClient({ chain, transport: http(c.rpc), account });
  if ((await pub.getChainId()) !== c.id) throw new Error(`${name}: wrong chain id`);
  const bal = await pub.getBalance({ address: account.address });
  console.log(`${name}: deployer ${account.address} balance ${bal} wei`);
  const pHash = await wallet.deployContract({ abi: poseidonContract.generateABI(5), bytecode: poseidonCode });
  const pRc = await pub.waitForTransactionReceipt({ hash: pHash, timeout: 180_000 });
  if (pRc.status !== "success" || !pRc.contractAddress) throw new Error(`${name}: poseidon5 deploy failed ${pHash}`);
  console.log(`${name}: Poseidon5 ${pRc.contractAddress} tx ${pHash} gas ${pRc.gasUsed}`);
  const fHash = await wallet.deployContract({
    abi: factoryArtifact.abi, bytecode: factoryArtifact.bytecode.object as Hex,
    args: [c.pool, c.usdc, pRc.contractAddress, TAG_COMMITMENT],
  });
  const fRc = await pub.waitForTransactionReceipt({ hash: fHash, timeout: 180_000 });
  if (fRc.status !== "success" || !fRc.contractAddress) throw new Error(`${name}: factory deploy failed ${fHash}`);
  console.log(`${name}: EscrowShieldFactory ${fRc.contractAddress} tx ${fHash} gas ${fRc.gasUsed} block ${fRc.blockNumber}`);
  out[name] = { chainId: c.id, pool: c.pool, usdc: c.usdc, poseidon5: pRc.contractAddress, poseidon5Tx: pHash, escrowShieldFactory: fRc.contractAddress, factoryTx: fHash, deployBlock: Number(fRc.blockNumber) };
}
console.log("RESULT_JSON " + JSON.stringify(out));
