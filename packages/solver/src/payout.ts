// Payout adapters: how the solver sends USDC on the destination chain.
//
// Adapter contract (see PayoutAdapter in types.ts):
//   pay({ chainId, to, amount, idempotencyKey, onBroadcast })
//     amount is a base-unit integer string.
//     Resolves { txHash } once the transfer is confirmed.
//     Calls onBroadcast(txHash) as soon as a hash exists, so the solver can
//     persist it before confirmation (restart recovery depends on this).
//     Throws an error with `definiteFailure: true` only when the money
//     definitely did not move (bad chain, insufficient balance, reverted
//     tx, signer refused before broadcast). Any other throw is treated as
//     "unknown": the solver stays in `paying` and will not pay again.
//   getTxStatus(chainId, txHash)
//     Resolves "confirmed" | "reverted" | "pending" | "not_found".
//
// The idempotency key is the quote id. MockPayoutAdapter dedupes on it.
// A real EVM chain cannot dedupe, so for EvmPayoutAdapter the guarantee
// comes from the solver state machine: a quote in `paying`/`paid` is
// never paid again, and an ambiguous failure parks the quote for
// reconciliation instead of retrying blindly.

import { randomBytes } from "node:crypto";
import { chainById, type ChainConfig } from "./chains.ts";
import type { PayRequest, PayoutAdapter, TxStatus } from "./types.ts";

export class PayoutError extends Error {
  definiteFailure: boolean;
  constructor(message: string, opts: { definiteFailure?: boolean } = {}) {
    super(message);
    this.definiteFailure = Boolean(opts.definiteFailure);
  }
}

// ---------------------------------------------------------------------------
// Mock adapter for tests and demo mode. No chain, no money.
// ---------------------------------------------------------------------------

export type MockFailMode = "none" | "definite" | "unknown-after-broadcast" | "unknown-no-hash";

export class MockPayoutAdapter implements PayoutAdapter {
  failMode: MockFailMode;
  payments: Map<string, { txHash: string; chainId: number; to: string; amount: string }>;
  payCallCount: number;

  constructor(opts: { failMode?: MockFailMode } = {}) {
    this.failMode = opts.failMode ?? "none";
    this.payments = new Map(); // idempotencyKey -> payment
    this.payCallCount = 0;
  }

  async pay({ chainId, to, amount, idempotencyKey, onBroadcast }: PayRequest): Promise<{ txHash: string }> {
    this.payCallCount += 1;
    const existing = this.payments.get(idempotencyKey);
    if (existing) return { txHash: existing.txHash }; // idempotent replay

    if (this.failMode === "definite") {
      throw new PayoutError("Mock payout refused before broadcast.", { definiteFailure: true });
    }
    if (this.failMode === "unknown-no-hash") {
      // Simulates a crash/timeout where we cannot tell whether a tx was sent.
      throw new PayoutError("Mock payout outcome unknown, no tx hash recorded.");
    }

    const txHash = "0x" + randomBytes(32).toString("hex");
    this.payments.set(idempotencyKey, { txHash, chainId, to, amount: String(amount) });
    if (onBroadcast) await onBroadcast(txHash);

    if (this.failMode === "unknown-after-broadcast") {
      throw new PayoutError("Mock payout broadcast but confirmation unknown.");
    }
    return { txHash };
  }


  async getTxStatus(chainId: number, txHash: string): Promise<TxStatus> {
    for (const payment of this.payments.values()) {
      if (payment.txHash === txHash && payment.chainId === chainId) return "confirmed";
    }
    return "not_found";
  }
}

// ---------------------------------------------------------------------------
// Real EVM adapter: JSON-RPC reads built in, signing injected (evmSigner.ts
// provides the viem-backed signer used in production wiring).
//
// The injected signer is an async function:
//   signer({ chain, to, tokenAddress, amount, data, idempotencyKey }) -> txHash
// where `data` is ready-made ERC-20 transfer calldata. If signer.address is
// set, the adapter checks the USDC balance before asking it to sign.
// ---------------------------------------------------------------------------

export interface SignerRequest {
  chain: ChainConfig;
  to: string;
  tokenAddress: string;
  amount: string;
  data: string;
  idempotencyKey: string;
}

export type EvmSigner = ((req: SignerRequest) => Promise<string>) & { address?: string };

const TRANSFER_SELECTOR = "0xa9059cbb"; // transfer(address,uint256)
const BALANCE_OF_SELECTOR = "0x70a08231"; // balanceOf(address)

export function erc20TransferCalldata(to: string, amount: string | bigint): string {
  const addr = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const value = BigInt(amount).toString(16).padStart(64, "0");
  return TRANSFER_SELECTOR + addr + value;
}

interface JsonRpcResponse {
  result?: unknown;
  error?: { message?: string };
}

export class EvmPayoutAdapter implements PayoutAdapter {
  rpcUrls: Record<number, string>;
  signer: EvmSigner;
  fetchImpl: typeof fetch;
  pollMs: number;
  timeoutMs: number;
  rpcId: number;

  constructor(opts: {
    rpcUrls: Record<number, string>;
    signer: EvmSigner;
    fetchImpl?: typeof fetch;
    pollMs?: number;
    timeoutMs?: number;
  }) {
    if (typeof opts.signer !== "function") {
      throw new Error("EvmPayoutAdapter needs an injected signer function (see evmSigner.ts).");
    }
    this.rpcUrls = opts.rpcUrls;
    this.signer = opts.signer;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.pollMs = opts.pollMs ?? 3000;
    this.timeoutMs = opts.timeoutMs ?? 180000;
    this.rpcId = 0;
  }

  async #rpc(chainId: number, method: string, params: unknown[]): Promise<unknown> {
    const url = this.rpcUrls[chainId];
    if (!url) throw new PayoutError(`No RPC URL configured for chain ${chainId}.`, { definiteFailure: true });
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++this.rpcId, method, params }),
      });
    } catch (err) {
      throw new PayoutError(`RPC ${method} on chain ${chainId} unreachable: ${(err as Error).message}`);
    }
    const body = (await response.json().catch(() => null)) as JsonRpcResponse | null;
    if (!body || body.error) {
      throw new PayoutError(
        `RPC ${method} on chain ${chainId} failed: ${body?.error?.message ?? `HTTP ${response.status}`}`,
      );
    }
    return body.result;
  }

  async getChainId(chainId: number): Promise<number> {
    const hex = (await this.#rpc(chainId, "eth_chainId", [])) as string;
    return Number(BigInt(hex));
  }

  async getUsdcBalance(chainId: number, address: string): Promise<bigint> {
    const chain = chainById(chainId);
    if (!chain) throw new PayoutError(`Unknown chain ${chainId}.`, { definiteFailure: true });
    const data = BALANCE_OF_SELECTOR + address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
    const result = (await this.#rpc(chainId, "eth_call", [{ to: chain.usdcAddress, data }, "latest"])) as string;
    return BigInt(result);
  }

  /** Live payout-wallet USDC balance for inventory reconciliation (H4). */
  async inventoryBalance(chainId: number): Promise<bigint> {
    if (!this.signer.address) throw new PayoutError("Payout signer has no address; cannot reconcile inventory.");
    return this.getUsdcBalance(chainId, this.signer.address);
  }

  async getTxStatus(chainId: number, txHash: string): Promise<TxStatus> {
    const receipt = (await this.#rpc(chainId, "eth_getTransactionReceipt", [txHash])) as {
      status?: string;
    } | null;
    if (!receipt) return "pending";
    return receipt.status === "0x1" ? "confirmed" : "reverted";
  }

  async pay({ chainId, to, amount, idempotencyKey, onBroadcast }: PayRequest): Promise<{ txHash: string }> {
    const chain = chainById(chainId);
    if (!chain) throw new PayoutError(`Unknown chain ${chainId}.`, { definiteFailure: true });

    const actualChainId = await this.getChainId(chainId);
    if (actualChainId !== chainId) {
      throw new PayoutError(
        `RPC for ${chain.name} reports chain id ${actualChainId}, expected ${chainId}. Refusing to pay.`,
        { definiteFailure: true },
      );
    }

    if (this.signer.address) {
      const balance = await this.getUsdcBalance(chainId, this.signer.address);
      if (balance < BigInt(amount)) {
        throw new PayoutError(
          `Solver wallet holds ${balance} USDC base units on ${chain.name}, payout needs ${amount}.`,
          { definiteFailure: true },
        );
      }
    }

    const data = erc20TransferCalldata(to, amount);
    let txHash: string;
    try {
      txHash = await this.signer({
        chain,
        to,
        tokenAddress: chain.usdcAddress,
        amount: String(amount),
        data,
        idempotencyKey,
      });
    } catch (err) {
      // A signer that throws before returning a hash is assumed not to have
      // broadcast, unless it explicitly says the outcome is unknown.
      const e = err as Error & { outcomeUnknown?: boolean };
      if (e && e.outcomeUnknown) throw new PayoutError(`Signer outcome unknown: ${e.message}`);
      throw new PayoutError(`Signer refused or failed before broadcast: ${e.message}`, {
        definiteFailure: true,
      });
    }
    if (typeof txHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
      throw new PayoutError("Signer returned no valid tx hash; outcome unknown.");
    }
    if (onBroadcast) await onBroadcast(txHash);

    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      const status = await this.getTxStatus(chainId, txHash);
      if (status === "confirmed") return { txHash };
      if (status === "reverted") {
        throw new PayoutError(`Payout tx ${txHash} reverted on ${chain.name}; funds did not move.`, {
          definiteFailure: true,
        });
      }
      if (Date.now() > deadline) {
        throw new PayoutError(`Payout tx ${txHash} not confirmed within ${this.timeoutMs}ms; outcome unknown.`);
      }
      await new Promise((resolve) => setTimeout(resolve, this.pollMs));
    }
  }
}
