// viem glue: fetch BatinPool events, read state, submit transactions.
// Default deployment is Sei Atlantic-2 (1328). Base Sepolia (84532) below is the phase-1
// private-Base-claiming testnet pool: a SEPARATE anonymity set, never the default. Clients
// must opt in explicitly (pool + chainId + allowOtherPool) to touch it.
import { createPublicClient, http, defineChain, parseAbiItem, type Chain, type PublicClient, type Hex } from "viem";
import { BATIN_POOL_ABI, BATIN_POOL_ABI_V2, BATIN_POOL_ABI_V3 } from "./abi.ts";
import { from0x } from "./bytes.ts";
import type { PoolEvents } from "./scan.ts";
import { MAX_ARCHIVE_EVENTS, MAX_POOL_LEAVES } from "./constants.ts";
import type { ProvedTx } from "./tx.ts";

export const ATLANTIC_2: Chain = defineChain({
  id: 1328, name: "Sei Atlantic-2 (testnet)", nativeCurrency: { name: "SEI", symbol: "SEI", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-rpc-testnet.sei-apis.com"] } },
  testnet: true,
});

/** Atlantic-2 deployment (NOT FOR PRODUCTION). Redeployed 2026-12-24:
 *  depth-27 multi-asset pool (native SEI id 1, USDC id 2), instant shield,
 *  no ASP — same circuit/verifier generation as Base Sepolia. One pool:
 *  every client joins this set. The 27 Nov depth-20 pool
 *  0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D is legacy: notes there do
 *  not move; they stay exitable from that pool (see LEGACY_DEPLOYMENTS). */
export const DEPLOYMENT = {
  chainId: 1328n,
  pool: "0x5c21f349Ce0C2e3156aAc55a094B84789d46F673" as Hex,
  deployBlock: 291722173n,
  usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED" as Hex,
  verifier: "0xabe9158801C1FD7C4D4e550c2A44DB324EBb92Cb" as Hex,
  escrowFactoryUsdc: "0x3a80A5ed68f886A32f1ead4F00D8a80Af4150A9B" as Hex,
  poseidon5: "0xd87c6a7530d172f84053fd8e78be031523c3749b" as Hex,
  treeDepth: 27,
} as const;

/** Legacy depth-20 pools superseded by the 2026-12-24 redeploy. Kept so
 *  clients can still sync + emergency-exit old notes; never deposit here.
 *  Each is a separate, frozen anonymity set. */
export const LEGACY_DEPLOYMENTS = {
  sei: { chainId: 1328n, pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D" as Hex, deployBlock: 286080094n, treeDepth: 20 },
  elysium: { chainId: 99801n, pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex, deployBlock: 36435780n, treeDepth: 20 },
  bnb: { chainId: 97n, pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex, deployBlock: 148706406n, treeDepth: 20 },
  celo: { chainId: 11142220n, pool: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45" as Hex, deployBlock: 44304227n, treeDepth: 20 },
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

/** Base Sepolia deployment (NOT FOR PRODUCTION), redeployed 21 Dec 2026:
 *  depth-27 multi-asset pool (native ETH id 1, USDC id 2, MockUSDG id 3),
 *  instant shield, no ASP. Separate anonymity set from DEPLOYMENT: pass
 *  pool/chainId/fromBlock, depth 27, variableOutputs and allowOtherPool.
 *  Record: deployments/base-sepolia.json. The 15 Dec depth-20 pool
 *  0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27 is superseded (old-shield
 *  rescue only). */
export const BASE_SEPOLIA_DEPLOYMENT = {
  chainId: 84532n,
  pool: "0xCbdDF68bb92B75e094533de26b0e287b9fB435BF" as Hex,
  deployBlock: 74840287n,
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Hex,
  mockUsdg: "0xE7fC362c1389BfbA9c799E312f31F2F746a53361" as Hex,
  verifier: "0x5248725894242467dE2e81acff983C37D0fE5C8E" as Hex,
  cctpWrapper: "0x3aeA3E8a51e4A8724c7aC6dbAEaB12Be4e8Bdf28" as Hex,
  poseidon5: "0xc479ABfb05501EBAdC2B11973Da8360641e98cd2" as Hex,
  escrowFactoryUsdc: "0xe631891AFb78EB35d3a3261c07D944B69aA5CBa5" as Hex,
  escrowFactoryUsdg: "0x2627bA4E8CeFcC2DDBA44d18aFeB177f500345ee" as Hex,
  treeDepth: 27,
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

/** Elysium testnet deployment (NOT FOR PRODUCTION), redeployed 2026-12-24:
 *  depth-27 multi-asset pool (native HYPE id 1, MockUSDC id 2), instant
 *  shield, no ASP. Separate anonymity set: pass pool/chainId/fromBlock,
 *  depth 27, variableOutputs and allowOtherPool. Legacy depth-20 pool in
 *  LEGACY_DEPLOYMENTS. Record: deployments/elysium-testnet.json. */
export const ELYSIUM_TESTNET_DEPLOYMENT = {
  chainId: 99801n,
  pool: "0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e" as Hex,
  deployBlock: 38018803n,
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2" as Hex,
  verifier: "0xB98fC3CbE461A0f2Fbb6a2F11E812A2FA3973a94" as Hex,
  escrowFactoryUsdc: "0xC24E1B0963979b309faaA05F3B28E238E86cab47" as Hex,
  poseidon5: "0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b" as Hex,
  treeDepth: 27,
} as const;

/** BNB Smart Chain testnet (97). Asset id 1 is native tBNB; asset id 2 is MockUSDC
 *  (no canonical USDC on BNB testnet, CCTP does not serve BNB Chain — mock, no value). */
export const BNB_TESTNET: Chain = defineChain({
  id: 97, name: "BNB Smart Chain testnet", nativeCurrency: { name: "tBNB", symbol: "tBNB", decimals: 18 },
  rpcUrls: { default: { http: ["https://bsc-testnet-rpc.publicnode.com"] } },
  blockExplorers: { default: { name: "BscScan testnet", url: "https://testnet.bscscan.com" } },
  testnet: true,
});

/** BNB testnet deployment (NOT FOR PRODUCTION), redeployed 2026-12-24:
 *  depth-27 multi-asset pool (native tBNB id 1, MockUSDC id 2), instant
 *  shield, no ASP. Separate anonymity set: pass pool/chainId/fromBlock,
 *  depth 27, variableOutputs and allowOtherPool. Legacy depth-20 pool in
 *  LEGACY_DEPLOYMENTS. Record: deployments/bnb-testnet.json. */
export const BNB_TESTNET_DEPLOYMENT = {
  chainId: 97n,
  pool: "0xd8048a234ad66586c70Fd71dCAe04049217e2330" as Hex,
  deployBlock: 150343371n,
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2" as Hex,
  verifier: "0xAcA1Ba3c300BC8a464f7b1E6511821BB9cea5cEe" as Hex,
  escrowFactoryUsdc: "0x8b3fF82D02C976FD1929e91249cF88419BA2120A" as Hex,
  poseidon5: "0x2ef273470de68ca8642112b82c61e61dbf8eccf4" as Hex,
  treeDepth: 27,
} as const;

/** Celo Sepolia testnet (11142220). Asset id 1 is native CELO; asset id 2 is
 *  USDC (real Celo Sepolia testnet USDC, 6 decimals — counted like Base). */
export const CELO_SEPOLIA: Chain = defineChain({
  id: 11142220, name: "Celo Sepolia testnet", nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 },
  rpcUrls: { default: { http: ["https://forno.celo-sepolia.celo-testnet.org"] } },
  blockExplorers: { default: { name: "Celo Sepolia Blockscout", url: "https://celo-sepolia.blockscout.com" } },
  testnet: true,
});

/** Celo Sepolia deployment (NOT FOR PRODUCTION), redeployed 2026-12-24:
 *  depth-27 multi-asset pool (native CELO id 1, real USDC id 2), instant
 *  shield, no ASP. Separate anonymity set: pass pool/chainId/fromBlock,
 *  depth 27, variableOutputs and allowOtherPool. Legacy depth-20 pool in
 *  LEGACY_DEPLOYMENTS. Record: deployments/celo-sepolia.json. */
export const CELO_SEPOLIA_DEPLOYMENT = {
  chainId: 11142220n,
  pool: "0xcDDFf1160357Ae8980364844A2a90bD7e875843c" as Hex,
  deployBlock: 44837591n,
  usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E" as Hex,
  verifier: "0xC28D17C4Eb14358E6c3fE7a2e4141d92BB1D8c71" as Hex,
  escrowFactoryUsdc: "0xC06160e86f8a48893ae69a298Ad492E5103e8662" as Hex,
  poseidon5: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f" as Hex,
  treeDepth: 27,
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
  // Instant-shield pools (no ASP): leaves insert in the shield tx itself.
  shielded: parseAbiItem("event Shielded(address indexed depositor, uint256 indexed assetId, uint256 amount, uint256 firstLeafIndex, uint256 outputCount, bytes32 commitment0, bytes32 commitment1, bytes encryptedOutput0, bytes encryptedOutput1)"),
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
  const ev: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [], nullifierBlocks: new Map(), depositOutputCounts: new Map() };
  // Bounded RPC pages (Duke B-04): a dense range returning more than one
  // page of logs is subdivided by block range instead of refused; the
  // accumulated validated total may exceed the page cap.
  const getPage = async (a: bigint, b: bigint): Promise<any[]> => {
    const logs = await client.getLogs({ address: pool, events: Object.values(EV), fromBlock: a, toBlock: b, strict: true });
    if (logs.length > MAX_ARCHIVE_EVENTS && a < b) {
      const mid = a + (b - a) / 2n;
      return [...await getPage(a, mid), ...await getPage(mid + 1n, b)];
    }
    return logs as any[];
  };
  for (let a = fromBlock; a <= latest; a += chunk) {
    const b = a + chunk - 1n > latest ? latest : a + chunk - 1n;
    const logs = await getPage(a, b);
    for (const l of logs as any[]) {
      const x = l.args;
      switch (l.eventName) {
        case "DepositPending":
          ev.deposits.push({ id: x.id, depositor: x.depositor, assetId: x.assetId, amount: x.amount, c0: BigInt(x.commitment0), c1: BigInt(x.commitment1), enc0: from0x(x.encryptedOutput0), enc1: from0x(x.encryptedOutput1), block: l.blockNumber });
          break;
        case "DepositOutputCount": {
          const d = ev.deposits.find((y) => y.id === x.id);
          if (d) d.outputCount = x.outputCount;
          else ev.depositOutputCounts?.set(x.id, x.outputCount);
          break;
        }
        case "Shielded":
          // Represented as an instantly-approved deposit keyed by its first
          // leaf index (instant pools have no deposit id / pending state).
          ev.deposits.push({ id: x.firstLeafIndex, depositor: x.depositor, assetId: x.assetId, amount: x.amount, c0: BigInt(x.commitment0), c1: BigInt(x.commitment1), enc0: from0x(x.encryptedOutput0), enc1: from0x(x.encryptedOutput1), outputCount: x.outputCount, block: l.blockNumber, instant: true });
          ev.approved.push({ id: x.firstLeafIndex, firstLeafIndex: x.firstLeafIndex, block: l.blockNumber });
          break;
        case "DepositApproved":
          ev.approved.push({ id: x.id, firstLeafIndex: x.firstLeafIndex, block: l.blockNumber });
          break;
        case "DepositRefunded":
          ev.refunded.push({ id: x.id, block: l.blockNumber });
          break;
        case "NewCommitment": {
          const leafIndex = Number(x.leafIndex);
          if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= MAX_POOL_LEAVES)
            throw new Error(`leaf index ${x.leafIndex} out of bounds: refusing (archive bound)`);
          ev.commitments.push({ cm: BigInt(x.commitment), leafIndex, enc: from0x(x.encryptedOutput), block: l.blockNumber });
        }
          break;
        case "NewNullifier":
          ev.nullifiers.push(BigInt(x.nullifier));
          ev.nullifierBlocks!.set(BigInt(x.nullifier), l.blockNumber);
          break;
      }
    }
  }
  for (const d of ev.deposits) {
    if (d.outputCount === undefined) d.outputCount = ev.depositOutputCounts?.get(d.id);
  }
  return ev;
}

/** Swept events from one of the receiver's own EscrowShield contracts, for
 *  garbage-ciphertext note recovery in scan (Dave #11). Merge the result
 *  into PoolEvents.escrowSweeps before scanning. The escrow's asset id is
 *  read from the contract so a sweep can never be mislabelled by the caller. */
export async function fetchEscrowSweeps(
  client: PublicClient, escrow: Hex, fromBlock: bigint, chunk = 2000n, toBlock?: bigint,
): Promise<NonNullable<PoolEvents["escrowSweeps"]>> {
  const assetId = (await client.readContract({
    address: escrow,
    abi: [parseAbiItem("function assetId() view returns (uint256)")],
    functionName: "assetId",
  })) as bigint;
  const swept = parseAbiItem("event Swept(address indexed sweeper, uint256 netAmount, uint256 fee, uint256 firstLeafIndex, uint256 blinding)");
  const latest = toBlock ?? (await client.getBlockNumber());
  const out: NonNullable<PoolEvents["escrowSweeps"]> = [];
  for (let a = fromBlock; a <= latest; a += chunk) {
    const b = a + chunk - 1n > latest ? latest : a + chunk - 1n;
    const logs = await client.getLogs({ address: escrow, event: swept, fromBlock: a, toBlock: b, strict: true });
    for (const l of logs as any[]) {
      out.push({ leafIndex: Number(l.args.firstLeafIndex), assetId, amount: l.args.netAmount, blinding: l.args.blinding });
    }
  }
  return out;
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

/** Pool ABI matching the tx's circuit/contract generation. Legacy deployed
 *  pools are 11-input (BATIN_POOL_ABI); depth-27 instant-shield pools are
 *  12-input (BATIN_POOL_ABI_V2); shared multi-asset pools are generation 3
 *  (BATIN_POOL_ABI_V3: asset allowlist views, indexed assetId events;
 *  shield/transact/emergencyExit selectors unchanged from V2). Generation
 *  is a property of the target pool, not the proof, so callers targeting a
 *  multi-asset pool must pass generation 3 explicitly — defaulting keeps
 *  existing submitters on their current pools. */
export function poolAbiFor(t: ProvedTx, generation: 1 | 2 | 3 = 2) {
  if (t.outputCount === undefined) return BATIN_POOL_ABI;
  return generation === 3 ? BATIN_POOL_ABI_V3 : BATIN_POOL_ABI_V2;
}

/** Robinhood Chain testnet (46630), Arbitrum Orbit L2. The dollar asset is
 *  USDG (id 3), not USDC. Batin gen-3 depth-27 pool deployed 2026-12-21 at
 *  0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca (instant shield, no ASP;
 *  native ETH id 1 + MockUSDG 0x6A57A748771f2d499E4B499B51075feB382218A2
 *  id 3; deployments/robinhood-testnet.json). Solver relay:
 *  ROBINHOOD_RELAY=1. Mainnet (4663) uses verified Paxos USDG. */
export const ROBINHOOD_TESTNET: Chain = defineChain({
  id: 46630, name: "Robinhood Chain testnet", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.testnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Robinhood Chain testnet explorer", url: "https://explorer.testnet.chain.robinhood.com" } },
  testnet: true,
});

/** Robinhood Chain mainnet (4663). USDG id 3; see MAINNET_ASSET_TOKENS. */
export const ROBINHOOD_MAINNET: Chain = defineChain({
  id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Robinhood Chain explorer", url: "https://robinhoodchain.blockscout.com" } },
});

/** Pool function a proved tx must be submitted to. */
export function poolFunctionName(t: ProvedTx): "shield" | "transact" | "emergencyExit" {
  if (t.kind === "shield") return "shield";
  if (t.kind === "exit" || t.outputCount === 0) return "emergencyExit";
  return "transact";
}
