// viem glue: fetch BatinPool events, read state, submit transactions. Sei Atlantic-2 (1328) only.
import { createPublicClient, http, defineChain, parseAbiItem, type Chain, type PublicClient, type Hex } from "viem";
import { BATIN_POOL_ABI } from "./abi.ts";
import { from0x } from "./bytes.ts";
import type { PoolEvents } from "./scan.ts";
import type { ProvedTx } from "./tx.ts";

export const ATLANTIC_2: Chain = defineChain({
  id: 1328, name: "Sei Atlantic-2 (testnet)", nativeCurrency: { name: "SEI", symbol: "SEI", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-rpc-testnet.sei-apis.com"] } },
  testnet: true,
});

/** Atlantic-2 deployment (NOT FOR PRODUCTION), 11-input circuit, 27 Nov 2026. One pool: every client joins this set.
 *  The first pool, 0x5cCd205EED235d74f31A3c350Ece94AF11E07E72, is retired; batin-sdk 0.2.0 still targets it. */
export const DEPLOYMENT = {
  chainId: 1328n,
  pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D" as Hex,
  deployBlock: 286080094n,
  usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED" as Hex,
} as const;

/** Relayer for DEPLOYMENT. Versioned under /v1. Deposits are not relayed. */
export const RELAYER_URL = "https://batin.vercel.app/api/relay";

export function publicClient(rpc = ATLANTIC_2.rpcUrls.default.http[0]): PublicClient {
  return createPublicClient({ chain: ATLANTIC_2, transport: http(rpc) }) as PublicClient;
}

const EV = {
  pending: parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  approved: parseAbiItem("event DepositApproved(uint256 indexed id, uint256 firstLeafIndex)"),
  refunded: parseAbiItem("event DepositRefunded(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount)"),
  commitment: parseAbiItem("event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput)"),
  nullifier: parseAbiItem("event NewNullifier(bytes32 indexed nullifier)"),
};

/** Reads every pool event from fromBlock to latest in chunks. */
export async function fetchPoolEvents(
  client: PublicClient, pool: Hex = DEPLOYMENT.pool, fromBlock: bigint = DEPLOYMENT.deployBlock, chunk = 2000n, minBlock = 0n, toBlock?: bigint,
): Promise<PoolEvents> {
  let latest = toBlock ?? (await client.getBlockNumber());
  for (let i = 0; latest < minBlock && i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    latest = await client.getBlockNumber();
  }
  const ev: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] };
  for (let a = fromBlock; a <= latest; a += chunk) {
    const b = a + chunk - 1n > latest ? latest : a + chunk - 1n;
    const logs = await client.getLogs({ address: pool, events: Object.values(EV), fromBlock: a, toBlock: b, strict: true });
    for (const l of logs as any[]) {
      const x = l.args;
      switch (l.eventName) {
        case "DepositPending":
          ev.deposits.push({ id: x.id, depositor: x.depositor, assetId: x.assetId, amount: x.amount, c0: BigInt(x.commitment0), c1: BigInt(x.commitment1), enc0: from0x(x.encryptedOutput0), enc1: from0x(x.encryptedOutput1) });
          break;
        case "DepositApproved":
          ev.approved.push({ id: x.id, firstLeafIndex: x.firstLeafIndex });
          break;
        case "DepositRefunded":
          ev.refunded.push({ id: x.id });
          break;
        case "NewCommitment":
          ev.commitments.push({ cm: BigInt(x.commitment), leafIndex: Number(x.leafIndex), enc: from0x(x.encryptedOutput), block: l.blockNumber });
          break;
        case "NewNullifier":
          ev.nullifiers.push(BigInt(x.nullifier));
          break;
      }
    }
  }
  return ev;
}

const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;

export async function isKnownRoot(client: PublicClient, root: bigint, pool: Hex = DEPLOYMENT.pool) {
  return (await client.readContract({ address: pool, abi: BATIN_POOL_ABI, functionName: "isKnownRoot", args: [h32(root)] })) as boolean;
}
export async function isSpent(client: PublicClient, nf: bigint, pool: Hex = DEPLOYMENT.pool) {
  return (await client.readContract({ address: pool, abi: BATIN_POOL_ABI, functionName: "nullifierSpent", args: [h32(nf)] })) as boolean;
}

/** Contract call arguments (proof, args, ext) for shield/transact. */
export function callArgs(t: ProvedTx) {
  return [
    { a: t.proof.a, b: t.proof.b, c: t.proof.c },
    {
      root: h32(t.publicSignals[0]),
      nullifiers: [h32(t.nullifiers[0]), h32(t.nullifiers[1])], commitments: [h32(t.commitments[0]), h32(t.commitments[1])],
      extAmount: t.extAmount, fee: t.fee, publicAssetId: t.publicAssetId,
    },
    { recipient: t.ext.recipient as Hex, relayer: t.ext.relayer as Hex, encryptedOutput0: t.ext.encryptedOutput0Hex, encryptedOutput1: t.ext.encryptedOutput1Hex },
  ] as const;
}
