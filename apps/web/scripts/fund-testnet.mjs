// Testnet-only helper: send SEI and/or USDC from the deployer key FILE to an address. Prints only hashes.
// node scripts/fund-testnet.mjs <to> <sei> [usdc]
import { readFileSync } from "node:fs";
import { createWalletClient, createPublicClient, http, parseEther, parseUnits, parseAbi, defineChain } from "viem";
import { privateKeyToAccount } from "viem/accounts";
const chain = defineChain({ id: 1328, name: "atlantic-2", nativeCurrency: { name: "SEI", symbol: "SEI", decimals: 18 }, rpcUrls: { default: { http: ["https://evm-rpc-testnet.sei-apis.com"] } }, testnet: true });
const keyFile = process.env.KEY_FILE ?? "/workspace/sei-private-pay-keys/deployer-testnet.key";
const raw = readFileSync(keyFile, "utf8").trim();
const account = privateKeyToAccount(raw.startsWith("0x") ? raw : `0x${raw}`);
const pc = createPublicClient({ chain, transport: http() });
if ((await pc.getChainId()) !== 1328) throw new Error("testnet only");
const wc = createWalletClient({ chain, transport: http(), account });
const [to, sei, usdc] = process.argv.slice(2);
if (sei && sei !== "0") { const h = await wc.sendTransaction({ to, value: parseEther(sei) }); await pc.waitForTransactionReceipt({ hash: h }); console.log("SEI", sei, h); }
if (usdc && usdc !== "0") {
  const h = await wc.writeContract({ address: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", abi: parseAbi(["function transfer(address,uint256) returns (bool)"]), functionName: "transfer", args: [to, parseUnits(usdc, 6)] });
  await pc.waitForTransactionReceipt({ hash: h }); console.log("USDC", usdc, h);
}
console.log("from", account.address, "SEI left", Number(await pc.getBalance({ address: account.address })) / 1e18);
