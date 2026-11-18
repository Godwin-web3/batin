// Server-side chain access for the testnet relayer and the testnet ASP poster.
// Keys come ONLY from environment variables (Vercel encrypted env), never from code or the repo.
import "server-only";
import { createPublicClient, createWalletClient, http, keccak256, encodeAbiParameters, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { ATLANTIC_2, BATIN_POOL_ABI, callArgs, isKnownRoot, isSpent, type ProvedTx } from "@batin/sdk";
import { CONTRACTS, NETWORK } from "@/lib/config";

export const POOL = CONTRACTS.pool as Hex;
let _client: PublicClient | null = null;
export function client(): PublicClient {
  return (_client ??= createPublicClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc, { retryCount: 2, timeout: 15_000 }) }) as PublicClient);
}

function account(envName: string): PrivateKeyAccount | null {
  const raw = process.env[envName]?.trim();
  if (!raw) return null;
  const k = (raw.startsWith("0x") ? raw : `0x${raw}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) return null;
  return privateKeyToAccount(k);
}
let _relayer: PrivateKeyAccount | null | undefined;
let _asp: PrivateKeyAccount | null | undefined;
export const relayerAccount = () => (_relayer === undefined ? (_relayer = account("BATIN_RELAYER_KEY")) : _relayer);
export const aspAccount = () => (_asp === undefined ? (_asp = account("BATIN_ASP_KEY")) : _asp);

async function assertTestnet() {
  const id = await client().getChainId();
  if (id !== 1328) throw new Error("refusing to run: not Sei Atlantic-2 testnet");
}

export const relayChain = {
  isSpent: (nf: bigint) => isSpent(client(), nf, POOL),
  isKnownRoot: (r: bigint) => isKnownRoot(client(), r, POOL),
  async simulate(tx: ProvedTx) {
    const acct = relayerAccount();
    if (!acct) throw new Error("relayer not configured");
    await client().simulateContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "transact", args: callArgs(tx) as any, account: acct });
  },
  async send(tx: ProvedTx): Promise<{ hash: Hex; costWei: bigint }> {
    const acct = relayerAccount();
    if (!acct) throw new Error("relayer not configured");
    await assertTestnet();
    const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc), account: acct });
    const { request } = await client().simulateContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "transact", args: callArgs(tx) as any, account: acct });
    const hash = await wallet.writeContract(request as any);
    const rc = await client().waitForTransactionReceipt({ hash, timeout: 45_000 });
    if (rc.status !== "success") throw new Error(`reverted ${hash}`);
    return { hash, costWei: rc.gasUsed * rc.effectiveGasPrice };
  },
};

export type DepositState = 0 | 1 | 2 | 3;
export async function readDeposit(id: bigint) {
  const d = (await client().readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] })) as any;
  const arr = Array.isArray(d) ? d : [d.commitmentsHash, d.depositor, d.assetId, d.state, d.amount];
  return { commitmentsHash: arr[0] as Hex, depositor: arr[1] as Hex, assetId: Number(arr[2]), state: Number(arr[3]) as DepositState, amount: BigInt(arr[4]) };
}
export const commitmentsHash = (c0: Hex, c1: Hex) => keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [c0, c1]));

/** Testnet ASP poster: approves the given pending deposits (Spec 7.2: on testnet, approve everything). */
export async function approveDeposits(items: { id: bigint; c0: Hex; c1: Hex }[]): Promise<Hex> {
  const acct = aspAccount();
  if (!acct) throw new Error("ASP poster not configured");
  await assertTestnet();
  const wallet = createWalletClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc), account: acct });
  const { request } = await client().simulateContract({
    address: POOL, abi: BATIN_POOL_ABI, functionName: "approve", account: acct,
    args: [items.map((i) => i.id), items.map((i) => [i.c0, i.c1])] as any,
  });
  const hash = await wallet.writeContract(request as any);
  const rc = await client().waitForTransactionReceipt({ hash, timeout: 45_000 });
  if (rc.status !== "success") throw new Error(`approve reverted ${hash}`);
  return hash;
}
