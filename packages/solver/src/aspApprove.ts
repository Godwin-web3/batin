// ASP approval for a Batin pool whose ASP poster is the solver wallet (Base Sepolia by
// default; Elysium testnet via the chain/chainId options).
// TESTNET ONLY, unaudited, single-party trusted setup (see deployments/base-sepolia.json).
//
// On Sei, approval is triggered by the web app: POST /api/asp/v1/approve re-supplies a
// pending deposit's two commitments and the server (holding the ASP poster key) checks the
// on-chain record and calls BatinPool.approve (apps/web/app/api/asp/v1/approve/route.ts,
// apps/web/lib/server/chain.ts approveDeposits). For Base/Elysium the same flow is exposed
// by the solver process itself (POST /base-relay/approve, /elysium-relay/approve in
// server.ts, via BaseRelay.approveDeposit in baseRelay.ts), because the ASP poster is the
// solver wallet. The checks mirror the web route exactly: deposit must be PENDING and the
// re-supplied commitments must hash to the stored commitmentsHash; the contract re-checks
// both, so a bad request only wastes a call.
//
// The key is passed in by the caller (loaded from the solver wallet env file / secret
// store); it is never read from disk, logged, or committed here.

import {
  createPublicClient, createWalletClient, defineChain, encodeAbiParameters, http, keccak256,
  parseAbi, type Chain, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

export const BASE_SEPOLIA_CHAIN_ID = 84532;

export const baseSepoliaChain = defineChain({
  id: BASE_SEPOLIA_CHAIN_ID,
  name: "Base Sepolia (testnet)",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://sepolia.base.org"] } },
  testnet: true,
});

export const POOL_ASP_ABI = parseAbi([
  "function approve(uint256[] ids, bytes32[2][] commitments)",
  // 12-input pools (variable insertion): count bound into commitmentsHash.
  "function approve(uint256[] ids, bytes32[2][] commitments, uint256[] outputCounts)",
  "function deposits(uint256 id) view returns (bytes32 commitmentsHash, address depositor, uint8 assetId, uint8 state, uint80 amount)",
  "function aspPoster() view returns (address)",
]);

/** BatinPool.DepositState. */
export const DepositState = { None: 0, Pending: 1, Approved: 2, Refunded: 3 } as const;

export interface DepositRecord {
  commitmentsHash: Hex;
  depositor: Hex;
  assetId: number;
  state: number;
  amount: bigint;
}

export interface ApprovalItem {
  id: bigint;
  c0: Hex;
  c1: Hex;
  /** Leaves to insert (1 or 2) on 12-input pools; omit for legacy pools. */
  outputCount?: bigint;
}

export type ApprovalCheck =
  | { ok: true }
  | { ok: false; code: "AlreadyApproved" | "NotPending" | "CommitmentsMismatch"; error: string };

/** keccak256(abi.encode(c0, c1)) on legacy pools; 12-input pools bind the
 *  outputCount too: keccak256(abi.encode(c0, c1, outputCount)). */
export function commitmentsHash(c0: Hex, c1: Hex, outputCount?: bigint): Hex {
  if (outputCount === undefined) {
    return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [c0, c1]));
  }
  return keccak256(encodeAbiParameters(
    [{ type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }], [c0, c1, outputCount],
  ));
}

/** Same gate as the Sei /api/asp route, as a pure function so it is unit-testable. */
export function checkApproval(deposit: DepositRecord, item: ApprovalItem): ApprovalCheck {
  if (deposit.state === DepositState.Approved) {
    return { ok: false, code: "AlreadyApproved", error: `deposit ${item.id} is already approved` };
  }
  if (deposit.state !== DepositState.Pending) {
    return {
      ok: false, code: "NotPending",
      error: deposit.state === DepositState.Refunded
        ? `deposit ${item.id} was refunded`
        : `deposit ${item.id} does not exist`,
    };
  }
  if (commitmentsHash(item.c0, item.c1, item.outputCount).toLowerCase() !== deposit.commitmentsHash.toLowerCase()) {
    return { ok: false, code: "CommitmentsMismatch", error: `commitments do not match deposit ${item.id}` };
  }
  return { ok: true };
}

export interface ApproveOptions {
  pool: Hex;
  /** ASP poster key (the solver wallet on testnet). Loaded by the caller; never logged. */
  privateKey: Hex;
  items: ApprovalItem[];
  rpcUrl?: string;
  /** Expected chain id. Default: Base Sepolia (84532). The RPC must report
   *  exactly this chain or approval is refused before anything is sent. */
  chainId?: number;
  /** viem chain for the clients. Default: Base Sepolia, or a minimal testnet
   *  chain built from chainId + rpcUrl when only chainId is given. */
  chain?: Chain;
}

/**
 * Approves pending deposits on a Batin pool in one BatinPool.approve call.
 * Defaults to Base Sepolia; pass chainId (and usually chain) for another
 * testnet pool. Refuses to run when the RPC reports any other chain,
 * verifies every deposit first (pending + hash match), and verifies the
 * caller really is the pool's ASP poster before sending anything.
 * Returns the approval tx hash once mined successfully.
 */
export async function approveDeposits(opts: ApproveOptions): Promise<Hex> {
  if (opts.items.length === 0) throw new Error("nothing to approve");
  const expectedChainId = opts.chainId ?? opts.chain?.id ?? BASE_SEPOLIA_CHAIN_ID;
  if (opts.chain && opts.chain.id !== expectedChainId) {
    throw new Error(`chainId ${expectedChainId} does not match chain ${opts.chain.id}`);
  }
  const rpcUrl = opts.rpcUrl ?? opts.chain?.rpcUrls.default.http[0] ?? baseSepoliaChain.rpcUrls.default.http[0];
  const chain: Chain = opts.chain ?? (expectedChainId === BASE_SEPOLIA_CHAIN_ID
    ? baseSepoliaChain
    : defineChain({
        id: expectedChainId,
        name: `Chain ${expectedChainId} (testnet)`,
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
        testnet: true,
      }));
  const pub = createPublicClient({ chain, transport: http(rpcUrl) });
  const chainId = await pub.getChainId();
  if (chainId !== expectedChainId) {
    throw new Error(
      expectedChainId === BASE_SEPOLIA_CHAIN_ID
        ? `refusing to approve: RPC is chain ${chainId}, not Base Sepolia (${BASE_SEPOLIA_CHAIN_ID})`
        : `refusing to approve: RPC is chain ${chainId}, not expected chain ${expectedChainId}`,
    );
  }
  const account = privateKeyToAccount(opts.privateKey);
  const poster = await pub.readContract({ address: opts.pool, abi: POOL_ASP_ABI, functionName: "aspPoster" });
  if (poster.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error(`signer ${account.address} is not the pool ASP poster ${poster}`);
  }
  for (const item of opts.items) {
    // A deposit approved seconds after its shield tx can read as state None
    // on a load-balanced RPC that hasn't seen the block yet (Celo forno did
    // exactly this). Re-read a few times before declaring it missing.
    let d = await pub.readContract({
      address: opts.pool, abi: POOL_ASP_ABI, functionName: "deposits", args: [item.id],
    });
    for (let i = 0; i < 5 && Number(d[3]) === DepositState.None; i++) {
      await new Promise((r) => setTimeout(r, 3_000));
      d = await pub.readContract({
        address: opts.pool, abi: POOL_ASP_ABI, functionName: "deposits", args: [item.id],
      });
    }
    const deposit: DepositRecord = {
      commitmentsHash: d[0], depositor: d[1], assetId: Number(d[2]), state: Number(d[3]), amount: BigInt(d[4]),
    };
    const check = checkApproval(deposit, item);
    if (!check.ok) throw new Error(`${check.code}: ${check.error}`);
  }
  const wallet = createWalletClient({ chain, transport: http(rpcUrl), account });
  const variable = opts.items.some((i) => i.outputCount !== undefined);
  const { request } = await pub.simulateContract({
    address: opts.pool, abi: POOL_ASP_ABI, functionName: "approve", account,
    args: (variable
      ? [opts.items.map((i) => i.id), opts.items.map((i) => [i.c0, i.c1] as [Hex, Hex]),
         opts.items.map((i) => i.outputCount ?? 2n)]
      : [opts.items.map((i) => i.id), opts.items.map((i) => [i.c0, i.c1] as [Hex, Hex])]) as never,
  });
  const hash = await wallet.writeContract(request);
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`approve reverted: ${hash}`);
  return hash;
}

/** Base Sepolia only: approveDeposits pinned to chain 84532. Existing callers
 *  (CCTP executor) keep the exact pre-generalization behavior. */
export async function approveBaseSepoliaDeposits(
  opts: Omit<ApproveOptions, "chain" | "chainId">,
): Promise<Hex> {
  return approveDeposits({ ...opts, chain: baseSepoliaChain, chainId: BASE_SEPOLIA_CHAIN_ID });
}
