// ASP approval for the Base Sepolia Batin pool (phase 1 of private Base claiming).
// TESTNET ONLY, unaudited, single-party trusted setup (see deployments/base-sepolia.json).
//
// On Sei, approval is triggered by the web app: POST /api/asp/v1/approve re-supplies a
// pending deposit's two commitments and the server (holding the ASP poster key) checks the
// on-chain record and calls BatinPool.approve (apps/web/app/api/asp/v1/approve/route.ts,
// apps/web/lib/server/chain.ts approveDeposits). There is no such HTTP service for Base yet,
// and phase 1 does not need one: the ASP poster is the solver wallet itself, so the solver
// process (or an operator script) approves directly with this helper. The checks mirror the
// web route exactly: deposit must be PENDING and the re-supplied commitments must hash to
// the stored commitmentsHash; the contract re-checks both, so a bad request only wastes a
// call. A later phase can wrap this in an HTTP route identical to the Sei one.
//
// The key is passed in by the caller (loaded from the solver wallet env file / secret
// store); it is never read from disk, logged, or committed here.

import {
  createPublicClient, createWalletClient, defineChain, encodeAbiParameters, http, keccak256,
  parseAbi, type Hex,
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
}

export type ApprovalCheck =
  | { ok: true }
  | { ok: false; code: "AlreadyApproved" | "NotPending" | "CommitmentsMismatch"; error: string };

/** keccak256(abi.encode(c0, c1)) — exactly what BatinPool stores per deposit. */
export function commitmentsHash(c0: Hex, c1: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [c0, c1]));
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
  if (commitmentsHash(item.c0, item.c1).toLowerCase() !== deposit.commitmentsHash.toLowerCase()) {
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
}

/**
 * Approves pending deposits on the Base Sepolia pool in one BatinPool.approve call.
 * Refuses to run on any other chain, verifies every deposit first (pending + hash match),
 * and verifies the caller really is the pool's ASP poster before sending anything.
 * Returns the approval tx hash once mined successfully.
 */
export async function approveBaseSepoliaDeposits(opts: ApproveOptions): Promise<Hex> {
  if (opts.items.length === 0) throw new Error("nothing to approve");
  const rpcUrl = opts.rpcUrl ?? baseSepoliaChain.rpcUrls.default.http[0];
  const pub = createPublicClient({ chain: baseSepoliaChain, transport: http(rpcUrl) });
  const chainId = await pub.getChainId();
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(`refusing to approve: RPC is chain ${chainId}, not Base Sepolia (${BASE_SEPOLIA_CHAIN_ID})`);
  }
  const account = privateKeyToAccount(opts.privateKey);
  const poster = await pub.readContract({ address: opts.pool, abi: POOL_ASP_ABI, functionName: "aspPoster" });
  if (poster.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error(`signer ${account.address} is not the pool ASP poster ${poster}`);
  }
  for (const item of opts.items) {
    const d = await pub.readContract({
      address: opts.pool, abi: POOL_ASP_ABI, functionName: "deposits", args: [item.id],
    });
    const deposit: DepositRecord = {
      commitmentsHash: d[0], depositor: d[1], assetId: Number(d[2]), state: Number(d[3]), amount: BigInt(d[4]),
    };
    const check = checkApproval(deposit, item);
    if (!check.ok) throw new Error(`${check.code}: ${check.error}`);
  }
  const wallet = createWalletClient({ chain: baseSepoliaChain, transport: http(rpcUrl), account });
  const { request } = await pub.simulateContract({
    address: opts.pool, abi: POOL_ASP_ABI, functionName: "approve", account,
    args: [opts.items.map((i) => i.id), opts.items.map((i) => [i.c0, i.c1] as [Hex, Hex])],
  });
  const hash = await wallet.writeContract(request);
  const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (receipt.status !== "success") throw new Error(`approve reverted: ${hash}`);
  return hash;
}
