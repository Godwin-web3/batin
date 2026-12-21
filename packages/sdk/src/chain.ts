// viem glue: fetch BatinPool events, read state, submit transactions.
// Default deployment is Sei Atlantic-2 (1328). Base Sepolia (84532) below is the phase-1
// private-Base-claiming testnet pool: a SEPARATE anonymity set, never the default. Clients
// must opt in explicitly (pool + chainId + allowOtherPool) to touch it.
import { createPublicClient, http, defineChain, parseAbiItem, type Chain, type PublicClient, type Hex } from "viem";
import { BATIN_POOL_ABI, BATIN_POOL_ABI_V2 } from "./abi.ts";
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
  treeDepth: 20, // legacy depth-20 pool; depth-27 is for new pools only
} as const;

/** Relayer for DEPLOYMENT. Versioned under /v1. Deposits are not relayed. */
export const RELAYER_URL = "https://batin.online/api/relay";

/** Base Sepolia testnet (84532). Asset id 1 is native ETH here (SEI on Sei); asset id 2 is USDC. */
export const BASE_SEPOLIA: Chain = defineChain({
  id: 84532, name: "Base Sepolia (testnet)", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://sepolia.base.org"] } },
  blockExplorers: { default: { name: "BaseScan Sepolia", url: "https://sepolia.basescan.org" } },
  testnet: true,
});

/** Base Sepolia deployment (NOT FOR PRODUCTION), 15 Dec 2026. Phase 1 of private Base claiming.
 *  Separate anonymity set from DEPLOYMENT: pass pool/chainId/fromBlock and allowOtherPool to use it.
 *  Record: deployments/base-sepolia.json. ASP poster is the solver wallet. */
export const BASE_SEPOLIA_DEPLOYMENT = {
  chainId: 84532n,
  pool: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27" as Hex,
  deployBlock: 72085444n,
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Hex,
  treeDepth: 20,
} as const;

/** Elysium testnet (99801), Kinetiq's Arbitrum Orbit L2 settling to HyperEVM.
 *  Asset id 1 is native HYPE here; asset id 2 is MockUSDC (no canonical USDC on
 *  Elysium testnet, not a CCTP domain — mock, no value). */
export const ELYSIUM_TESTNET: Chain = defineChain({
  id: 99801, name: "Elysium testnet", nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://testnet-rpc.elysium.kinetiq.xyz"] } },
  blockExplorers: { default: { name: "Elysium testnet explorer", url: "https://elysium.kinetiq.xyz/testnet-explorer" } },
  testnet: true,
});

/** Elysium testnet deployment (NOT FOR PRODUCTION), 15 Dec 2026. Separate anonymity
 *  set: pass pool/chainId/fromBlock and allowOtherPool to use it. ASP poster is the
 *  solver wallet. Record: deployments/elysium-testnet.json. */
export const ELYSIUM_TESTNET_DEPLOYMENT = {
  chainId: 99801n,
  pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex,
  deployBlock: 36435780n,
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2" as Hex,
  treeDepth: 20,
} as const;

/** BNB Smart Chain testnet (97). Asset id 1 is native tBNB; asset id 2 is MockUSDC
 *  (no canonical USDC on BNB testnet, CCTP does not serve BNB Chain — mock, no value). */
export const BNB_TESTNET: Chain = defineChain({
  id: 97, name: "BNB Smart Chain testnet", nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: { default: { http: ["https://bsc-testnet-rpc.publicnode.com"] } },
  blockExplorers: { default: { name: "BscScan testnet", url: "https://testnet.bscscan.com" } },
  testnet: true,
});

/** BNB testnet deployment (NOT FOR PRODUCTION), 16 Dec 2026. Separate anonymity
 *  set: pass pool/chainId/fromBlock and allowOtherPool to use it. ASP poster is the
 *  solver wallet. Record: deployments/bnb-testnet.json. */
export const BNB_TESTNET_DEPLOYMENT = {
  chainId: 97n,
  pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex,
  deployBlock: 148706406n,
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2" as Hex,
  treeDepth: 20,
} as const;

/** Celo Sepolia testnet (11142220). Asset id 1 is native CELO; asset id 2 is
 *  USDC (real Celo Sepolia testnet USDC, 6 decimals — counted like Base). */
export const CELO_SEPOLIA: Chain = defineChain({
  id: 11142220, name: "Celo Sepolia testnet", nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
  rpcUrls: { default: { http: ["https://forno.celo-sepolia.celo-testnet.org"] } },
  blockExplorers: { default: { name: "Celo Sepolia Blockscout", url: "https://celo-sepolia.blockscout.com" } },
  testnet: true,
});

/** Celo Sepolia deployment (NOT FOR PRODUCTION). Separate anonymity set:
 *  pass pool/chainId/fromBlock and allowOtherPool to use it. ASP poster is
 *  the solver wallet. Deployed 2026-12-18 at block 44304227; record:
 *  deployments/celo-sepolia.json. */
export const CELO_SEPOLIA_DEPLOYMENT = {
  chainId: 11142220n,
  pool: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45" as Hex,
  deployBlock: 44304227n,
  usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E" as Hex,
  treeDepth: 20,
} as const;

export function publicClient(rpc?: string, chain: Chain = ATLANTIC_2): PublicClient {
  return createPublicClient({ chain, transport: http(rpc ?? chain.rpcUrls.default.http[0]) }) as PublicClient;
}

const EV = {
  pending: parseAbiItem("event DepositPending(uint256 indexed id, address indexed depositor, uint256 assetId, uint256 amount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
  // 12-input pools only; legacy pools never emit it (count defaults to 2).
  pendingCount: parseAbiItem("event DepositOutputCount(uint256 indexed id, uint256 outputCount)"),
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
  const ev: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [], depositOutputCounts: new Map() };
  for (let a = fromBlock; a <= latest; a += chunk) {
    const b = a + chunk - 1n > latest ? latest : a + chunk - 1n;
    const logs = await client.getLogs({ address: pool, events: Object.values(EV), fromBlock: a, toBlock: b, strict: true });
    for (const l of logs as any[]) {
      const x = l.args;
      switch (l.eventName) {
        case "DepositPending":
          ev.deposits.push({ id: x.id, depositor: x.depositor, assetId: x.assetId, amount: x.amount, c0: BigInt(x.commitment0), c1: BigInt(x.commitment1), enc0: from0x(x.encryptedOutput0), enc1: from0x(x.encryptedOutput1) });
          break;
        case "DepositOutputCount": {
          const d = ev.deposits.find((y) => y.id === x.id);
          if (d) d.outputCount = x.outputCount;
          else ev.depositOutputCounts?.set(x.id, x.outputCount);
          break;
        }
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
  for (const d of ev.deposits) {
    if (d.outputCount === undefined) d.outputCount = ev.depositOutputCounts?.get(d.id);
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

/** Contract call arguments (proof, args, ext) for shield/transact/emergencyExit.
 *  outputCount is included only for 12-input pools; legacy TxArgs has no such field. */
export function callArgs(t: ProvedTx) {
  return [
    { a: t.proof.a, b: t.proof.b, c: t.proof.c },
    {
      root: h32(t.publicSignals[0]),
      nullifiers: [h32(t.nullifiers[0]), h32(t.nullifiers[1])], commitments: [h32(t.commitments[0]), h32(t.commitments[1])],
      extAmount: t.extAmount, fee: t.fee, publicAssetId: t.publicAssetId,
      ...(t.outputCount === undefined ? {} : { outputCount: BigInt(t.outputCount) }),
    },
    { recipient: t.ext.recipient as Hex, relayer: t.ext.relayer as Hex, encryptedOutput0: t.ext.encryptedOutput0Hex, encryptedOutput1: t.ext.encryptedOutput1Hex },
  ] as const;
}

/** Pool ABI matching the tx's circuit generation. Legacy deployed pools are
 *  11-input (BATIN_POOL_ABI); new depth-27 pools are 12-input with
 *  outputCount/emergencyExit (BATIN_POOL_ABI_V2). Mixing them reverts on
 *  selector mismatch, so submitters must route through here. */
export function poolAbiFor(t: ProvedTx) {
  return t.outputCount === undefined ? BATIN_POOL_ABI : BATIN_POOL_ABI_V2;
}

/** Pool function a proved tx must be submitted to. */
export function poolFunctionName(t: ProvedTx): "shield" | "transact" | "emergencyExit" {
  if (t.kind === "shield") return "shield";
  if (t.kind === "exit" || t.outputCount === 0) return "emergencyExit";
  return "transact";
}
