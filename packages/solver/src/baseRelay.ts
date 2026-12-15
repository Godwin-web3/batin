// Pool relay sponsor + ASP approver (testnet prototype).
//
// Base Sepolia is a full origin pool, not just a claim destination: a private
// Base balance is useless if sending from it needs Base ETH the holder never
// had. So the solver sponsors submission of proved transactions the holder
// proves on their device with fee 0 and relayer = solver address, and this
// endpoint submits that exact proved transaction to the pool, paying the gas.
// Sponsored shapes (publicAssetId 2 = USDC, fee 0, relayer = solver):
//   extAmount == 0  private transfer / claim-link creation / claim; the
//                   recipient must be the zero address (nothing leaves the pool)
//   extAmount < 0   USDC unshield to a valid non-zero recipient
// Shields (extAmount > 0, deposits) are NEVER sponsored: depositing needs the
// depositor's own wallet (they are moving public USDC in), and sponsoring
// them would let anyone drain the gas float with self-deposits. Recipient,
// amount and fee are bound in the proof, so the sponsor cannot redirect
// anything; it learns recipient/amount/timing for unshields, like any relayer.
// The call is simulated first so a doomed proof costs no gas. Self-submit
// with your own gas remains possible for anyone who has it. Rate limited by
// the server.
//
// The same class also ASP-approves deposits on its pool: the ASP poster is
// the solver wallet, so a depositor re-supplies the deposit id + its two
// commitments and approveDeposit() runs the exact gate the Sei web route
// runs (deposit PENDING + commitments hash match, re-checked on-chain by
// BatinPool.approve). Already-approved is reported, not an error, so clients
// can retry safely.
//
// One instance per pool. Defaults are Base Sepolia; pass {chain, pool,
// rpcUrl, label} for another testnet pool (Elysium, see below). Testnet only.

import {
  createPublicClient, createWalletClient, defineChain, http,
  type Chain, type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, BATIN_POOL_ABI, callArgs, provedTxFromJSON,
  type ProvedTx,
} from "../../sdk/src/index.ts";
import { SolverError } from "./errors.ts";
import { approveDeposits, type ApprovalItem } from "./aspApprove.ts";

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS_RE = /^0x0{40}$/i;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

/** Elysium testnet pool (second relay instance, enabled by ELYSIUM_RELAY=1). */
export const ELYSIUM_CHAIN_ID = 99801;
export const ELYSIUM_POOL = "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" as Hex;
export const ELYSIUM_RPC_URL = "https://testnet-rpc.elysium.kinetiq.xyz";
export const elysiumChain: Chain = defineChain({
  id: ELYSIUM_CHAIN_ID,
  name: "Elysium testnet",
  // Placeholder for viem's chain shape; the symbol/decimals are never read by
  // the relay (gas is estimated and paid in the chain's native token by RPC).
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [ELYSIUM_RPC_URL] } },
  testnet: true,
});

/**
 * Pure gate: is this proved tx sponsorable for `relayer`? Private sends
 * (extAmount == 0, zero recipient) and USDC unshields (extAmount < 0,
 * non-zero recipient) at fee 0 naming the solver as relayer. Never shields.
 */
export function checkBaseSponsored(tx: ProvedTx, relayer: string): void {
  if (tx.extAmount > 0n) {
    throw new SolverError(
      "SHIELD_NOT_SPONSORED",
      "Shields (deposits) are never sponsored; only private sends and USDC withdrawals are.",
      422,
    );
  }
  // Private sends carry publicAssetId 0 (ASSET_NONE — nothing public moves;
  // SDK planPay/planClaim). Unshields name the public asset leaving: USDC (2).
  if (tx.extAmount === 0n) {
    if (tx.publicAssetId !== 0n) {
      throw new SolverError("NOT_PRIVATE_SEND", "Private sends (extAmount 0) must carry publicAssetId 0.", 422);
    }
  } else if (tx.publicAssetId !== 2n) {
    throw new SolverError("NOT_USDC", "Only USDC withdrawals are sponsored.", 422);
  }
  if (tx.fee !== 0n) throw new SolverError("FEE_NOT_ZERO", "Sponsored transactions must carry fee 0.", 422);
  const recipient = tx.ext?.recipient ?? "";
  if (tx.extAmount === 0n) {
    if (!ZERO_ADDRESS_RE.test(recipient)) {
      throw new SolverError("BAD_RECIPIENT", "Private sends (extAmount 0) must name the zero address as recipient.", 422);
    }
  } else if (!EVM_ADDRESS_RE.test(recipient) || ZERO_ADDRESS_RE.test(recipient)) {
    throw new SolverError("BAD_RECIPIENT", "Recipient must be a non-zero address.", 422);
  }
  if ((tx.ext?.relayer ?? "").toLowerCase() !== relayer.toLowerCase()) {
    throw new SolverError("WRONG_RELAYER", "This proof names a different relayer.", 422);
  }
}

/** Back-compat alias: the gate used to cover unshields only; it now also
 *  covers private sends (extAmount == 0). Same function, wider gate. */
export const checkBaseUnshield = checkBaseSponsored;

/**
 * Validates an ASP-approve request: id is a numeric string, commitments are
 * exactly two 32-byte hex strings (leaf order, as in the DepositPending
 * event). Throws SolverError (422) on anything else, before any RPC.
 */
export function parseApproveDepositInput(id: unknown, commitments: unknown): ApprovalItem {
  if (typeof id !== "string" || !/^[0-9]+$/.test(id) || BigInt(id) >= 2n ** 256n) {
    throw new SolverError("BAD_DEPOSIT_ID", "Deposit id must be a numeric string.", 422);
  }
  if (
    !Array.isArray(commitments) || commitments.length !== 2 ||
    !commitments.every((c) => typeof c === "string" && BYTES32_RE.test(c))
  ) {
    throw new SolverError(
      "BAD_COMMITMENTS",
      "Commitments must be two 32-byte hex strings (0x + 64 hex chars), in leaf order.",
      422,
    );
  }
  return { id: BigInt(id), c0: commitments[0] as Hex, c1: commitments[1] as Hex };
}

export interface BaseRelayOptions {
  /** Solver wallet key: relay submitter and pool ASP poster. Never logged. */
  evmPrivateKey: string;
  /** Pool chain. Default: Base Sepolia. */
  chain?: Chain;
  /** BatinPool address on that chain. Default: Base Sepolia deployment. */
  pool?: Hex;
  /** RPC URL. Default: the chain's default RPC. */
  rpcUrl?: string;
  /** Legacy alias for rpcUrl (Base Sepolia wiring). */
  baseRpcUrl?: string;
  /** Human label for info()/errors. Default: the chain name. */
  label?: string;
  /** Injectable for tests. Defaults to the real ASP approval helper. */
  approveDeposits?: typeof approveDeposits;
}

export class BaseRelay {
  readonly relayer: Hex;
  readonly pool: Hex;
  readonly chainId: number;
  readonly label: string;
  #account: ReturnType<typeof privateKeyToAccount>;
  #privateKey: Hex;
  #chain: Chain;
  #rpcUrl: string;
  #approve: typeof approveDeposits;

  constructor(opts: BaseRelayOptions) {
    this.#account = privateKeyToAccount(opts.evmPrivateKey as Hex);
    this.#privateKey = opts.evmPrivateKey as Hex;
    this.relayer = this.#account.address;
    this.#chain = opts.chain ?? BASE_SEPOLIA;
    this.chainId = this.#chain.id;
    this.pool = opts.pool ?? BASE_SEPOLIA_DEPLOYMENT.pool;
    if (!EVM_ADDRESS_RE.test(this.pool)) throw new Error(`invalid pool address: ${this.pool}`);
    this.label = opts.label ?? this.#chain.name;
    this.#rpcUrl = opts.rpcUrl || opts.baseRpcUrl || this.#chain.rpcUrls.default.http[0];
    this.#approve = opts.approveDeposits ?? approveDeposits;
  }

  info() {
    return {
      relayer: this.relayer,
      chainId: this.chainId,
      pool: this.pool,
      label: this.label,
      fee: "0",
      publicAssetId: 2,
      testnetOnly: true,
      capabilities: {
        privateSend: true, // extAmount == 0: transfer / claim-link / claim
        unshield: true, // extAmount < 0: USDC withdrawal
        aspApprove: true, // POST approve for pending deposits
        shield: false, // deposits are never sponsored
      },
      note:
        `Batin sponsors ${this.label} gas on testnet for private sends (extAmount 0) ` +
        "and USDC withdrawals (extAmount < 0) proved with fee 0 naming the solver as relayer, " +
        "and ASP-approves pending deposits. Shields are never sponsored. " +
        "The proof binds recipient and amount.",
    };
  }

  /** Simulate, then submit. Returns the tx hash; the caller waits for the receipt. */
  async transact(body: unknown): Promise<{ hash: Hex }> {
    let tx: ProvedTx;
    try {
      tx = provedTxFromJSON(body);
    } catch {
      throw new SolverError("BAD_TX", "That is not a proved Batin transaction.", 422);
    }
    checkBaseSponsored(tx, this.relayer);
    const pub = createPublicClient({
      chain: this.#chain, transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    }) as PublicClient;
    let request: unknown;
    try {
      ({ request } = await pub.simulateContract({
        address: this.pool, abi: BATIN_POOL_ABI, functionName: "transact",
        args: callArgs(tx) as any, account: this.#account,
      }));
    } catch (e: any) {
      throw new SolverError("SIMULATION_FAILED", `The ${this.label} pool would reject this transaction: ${String(e?.shortMessage ?? e?.message ?? e).slice(0, 200)}`, 422);
    }
    const wallet = createWalletClient({
      account: this.#account, chain: this.#chain,
      transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    });
    const hash = await wallet.writeContract({ ...(request as any), account: this.#account, chain: this.#chain });
    return { hash };
  }

  /**
   * ASP-approves one pending deposit on this relay's pool. `id` is the
   * numeric-string deposit id, `commitments` its two 32-byte commitments in
   * leaf order (both re-supplied by the depositor; the stored hash is checked
   * before sending and again on-chain). Idempotent: an already-approved
   * deposit returns { hash: null, alreadyApproved: true } instead of an
   * error, so clients may retry freely.
   */
  async approveDeposit(
    id: unknown,
    commitments: unknown,
  ): Promise<{ hash: Hex | null; alreadyApproved: boolean; id: string }> {
    const item = parseApproveDepositInput(id, commitments);
    try {
      const hash = await this.#approve({
        pool: this.pool,
        privateKey: this.#privateKey,
        items: [item],
        rpcUrl: this.#rpcUrl,
        chain: this.#chain,
        chainId: this.chainId,
      });
      return { hash, alreadyApproved: false, id: item.id.toString() };
    } catch (e: any) {
      const message = String(e?.message ?? e);
      // approveDeposits gates on checkApproval() before sending; its
      // AlreadyApproved verdict is the idempotent-retry case, not a failure.
      if (/^AlreadyApproved:/.test(message)) {
        return { hash: null, alreadyApproved: true, id: item.id.toString() };
      }
      if (/^NotPending:/.test(message)) {
        throw new SolverError("DEPOSIT_NOT_PENDING", message.replace(/^NotPending:\s*/, ""), 422);
      }
      if (/^CommitmentsMismatch:/.test(message)) {
        throw new SolverError("COMMITMENTS_MISMATCH", message.replace(/^CommitmentsMismatch:\s*/, ""), 422);
      }
      throw new SolverError(
        "ASP_APPROVE_FAILED",
        `ASP approval failed on ${this.label}: ${message.slice(0, 200)}`,
        502,
      );
    }
  }
}
