// Base withdrawal sponsor (testnet prototype).
//
// A private Base balance is useless if withdrawing needs Base ETH the receiver
// never had. So the solver sponsors submission: the receiver proves an
// unshield on their device with fee 0 and relayer = solver address, and this
// endpoint submits that exact proved transaction to the Base Sepolia pool,
// paying the gas. Recipient, amount and fee are bound in the proof, so the
// sponsor cannot redirect anything; it learns recipient/amount/timing, like
// any relayer. Only USDC unshields (extAmount < 0, asset 2, fee 0) are
// sponsored — never shields, transfers or native-asset withdrawals — and the
// call is simulated first so a doomed proof costs no gas. Self-submit with
// your own Base ETH remains possible for anyone who has it; this is the
// minimal viable path for phone testers. Rate limited by the server.

import {
  createPublicClient, createWalletClient, http,
  type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  BASE_SEPOLIA, BASE_SEPOLIA_DEPLOYMENT, BATIN_POOL_ABI, callArgs, provedTxFromJSON,
  type ProvedTx,
} from "../../sdk/src/index.ts";
import { SolverError } from "./errors.ts";

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** Pure gate: is this proved tx a sponsorable Base USDC unshield for `relayer`? */
export function checkBaseUnshield(tx: ProvedTx, relayer: string): void {
  if (tx.extAmount >= 0n) throw new SolverError("NOT_UNSHIELD", "Only withdrawals (unshields) are sponsored.", 422);
  if (tx.publicAssetId !== 2n) throw new SolverError("NOT_USDC", "Only USDC withdrawals are sponsored.", 422);
  if (tx.fee !== 0n) throw new SolverError("FEE_NOT_ZERO", "Sponsored withdrawals must carry fee 0.", 422);
  if (!EVM_ADDRESS_RE.test(tx.ext.recipient) || /^0x0{40}$/i.test(tx.ext.recipient)) {
    throw new SolverError("BAD_RECIPIENT", "Recipient must be a non-zero Base address.", 422);
  }
  if (tx.ext.relayer.toLowerCase() !== relayer.toLowerCase()) {
    throw new SolverError("WRONG_RELAYER", "This proof names a different relayer.", 422);
  }
}

export class BaseRelay {
  readonly relayer: Hex;
  readonly pool: Hex = BASE_SEPOLIA_DEPLOYMENT.pool;
  #account: ReturnType<typeof privateKeyToAccount>;
  #rpcUrl: string;

  constructor(opts: { evmPrivateKey: string; baseRpcUrl?: string }) {
    this.#account = privateKeyToAccount(opts.evmPrivateKey as Hex);
    this.relayer = this.#account.address;
    this.#rpcUrl = opts.baseRpcUrl || "https://sepolia.base.org";
  }

  info() {
    return {
      relayer: this.relayer,
      chainId: 84532,
      pool: this.pool,
      fee: "0",
      testnetOnly: true,
      note: "Batin sponsors Base Sepolia withdrawal gas on testnet. The proof binds recipient and amount.",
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
    checkBaseUnshield(tx, this.relayer);
    const pub = createPublicClient({
      chain: BASE_SEPOLIA, transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    }) as PublicClient;
    let request: unknown;
    try {
      ({ request } = await pub.simulateContract({
        address: this.pool, abi: BATIN_POOL_ABI, functionName: "transact",
        args: callArgs(tx) as any, account: this.#account,
      }));
    } catch (e: any) {
      throw new SolverError("SIMULATION_FAILED", `The Base pool would reject this withdrawal: ${String(e?.shortMessage ?? e?.message ?? e).slice(0, 200)}`, 422);
    }
    const wallet = createWalletClient({
      account: this.#account, chain: BASE_SEPOLIA,
      transport: http(this.#rpcUrl, { timeout: 30_000, retryCount: 2 }),
    });
    const hash = await wallet.writeContract({ ...(request as any), account: this.#account, chain: BASE_SEPOLIA });
    return { hash };
  }
}
