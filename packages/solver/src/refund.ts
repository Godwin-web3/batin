// Auto-refund of an unpayable Sei claim (audit H4). TESTNET ONLY.
//
// When reserved inventory cannot pay a claim-seen quote, the receiver's
// Sei note must not strand in the solver's one-time address. The solver
// holds that note's keys (invoiceKeys(seed, ref)), so it can send the
// full amountIn back privately on Sei:
//   - private modes: payAddress to the receiver's batin1 destination;
//   - public mode: unshield to the destination EVM address on Sei (same
//     address format; funds return on Sei, labelled in the quote error).
// Submission goes through the relayer with fee 0 when possible, else the
// solver's CCTP key submits directly (leaf fee + gas from its float).
// Intent is persisted BEFORE submission; a crash with intent but no hash
// parks (the note's spent state is checked on resume: spent + no hash =
// ambiguous, never re-send; unspent = safe to retry).
import {
  createPublicClient, createWalletClient, http, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  ATLANTIC_2, ASSET_USDC, BATIN_POOL_ABI, BatinWallet, DEPLOYMENT,
  PoolEventCache, callArgs, decodeAddress, relayerSubmitter,
  type Prover,
} from "../../sdk/src/index.ts";
import { invoiceKeys } from "../../sdk/src/invoice.ts";
import { quoteRef } from "./seiWatcher.ts";
import { readLeafFeeWei, transactValue } from "./leafFee.ts";
import type { Quote, RefundAdapter } from "./types.ts";

export interface SeiRefundOptions {
  seed: Uint8Array;
  /** Direct-submit key (CCTP role) for leaf fee + gas when the relayer
   *  will not take a fee-0 transfer. Never logged. */
  evmPrivateKey?: Hex | null;
  seiRpcUrl: string;
  relayerUrl: string;
  prover: Prover;
  receiptTimeoutMs?: number;
  log?: (msg: string) => void;
}

export class SeiRefundExecutor implements RefundAdapter {
  #o: SeiRefundOptions;
  #cache: PoolEventCache | null = null;
  constructor(o: SeiRefundOptions) { this.#o = o; }

  async refund(
    quote: Quote,
    onStage: (patch: Partial<NonNullable<Quote["refund"]>>) => void | Promise<void>,
  ): Promise<{ txHash: string }> {
    const log = this.#o.log ?? ((m: string) => console.log(new Date().toISOString(), m));
    if (quote.refund?.stage === "done" && quote.refund.txHash) {
      return { txHash: quote.refund.txHash };
    }
    const sei = createPublicClient({
      chain: ATLANTIC_2, transport: http(this.#o.seiRpcUrl, { timeout: 30_000, retryCount: 2 }),
    });
    const me = invoiceKeys(this.#o.seed, quote.invoiceRef ?? quoteRef(quote.id));
    this.#cache ??= (await PoolEventCache.loadArchive(sei as never).catch(() => null)) ?? new PoolEventCache();
    const wallet = new BatinWallet(me, {
      client: sei as never, prover: this.#o.prover, cache: this.#cache,
    });
    await wallet.sync();
    const amount = BigInt(quote.amountIn);
    const note = wallet.state!.notes.find(
      (n) => n.kind === "note" && n.note.tokenId === ASSET_USDC && n.note.amount === amount && !n.spent,
    );
    if (!note) {
      // No unspent note: either the refund already landed (hash recorded)
      // or the outcome is ambiguous. Never re-send.
      if (quote.refund?.txHash) return { txHash: quote.refund.txHash };
      throw new Error(
        `refund: one-time note of ${amount} not found unspent for quote ${quote.id}; parked for reconciliation`,
      );
    }
    const mode = quote.mode ?? "public";
    const tx = mode === "public"
      ? await wallet.unshield(ASSET_USDC, amount, quote.destinationAddress as Hex)
      : await wallet.payAddress(ASSET_USDC, amount, decodeAddress(quote.destinationAddress));
    await onStage({ stage: "intent", at: new Date().toISOString() });
    let hash: Hex;
    try {
      ({ hash } = await relayerSubmitter(this.#o.relayerUrl)(tx));
    } catch (relayerErr) {
      if (!this.#o.evmPrivateKey) throw relayerErr;
      log(`refund ${quote.id}: relayer refused (${(relayerErr as Error).message}); direct submit`);
      const account = privateKeyToAccount(this.#o.evmPrivateKey);
      const leafFeeWei = transactValue("transact", await readLeafFeeWei(sei as never, DEPLOYMENT.pool));
      const w = createWalletClient({ account, chain: ATLANTIC_2, transport: http(this.#o.seiRpcUrl) });
      hash = await w.writeContract({
        address: DEPLOYMENT.pool, abi: BATIN_POOL_ABI, functionName: "transact",
        args: callArgs(tx) as never, value: leafFeeWei,
      } as never);
    }
    await onStage({ stage: "sent", txHash: hash });
    const rc = await sei.waitForTransactionReceipt({
      hash, timeout: this.#o.receiptTimeoutMs ?? 120_000,
    });
    if (rc.status !== "success") throw new Error(`refund tx reverted: ${hash}`);
    log(`refund ${quote.id}: returned ${amount} USDC on Sei (${hash})`);
    return { txHash: hash };
  }
}

/** Demo/test refund: records intent, pretends success. */
export class MockRefundAdapter implements RefundAdapter {
  calls = 0;
  async refund(
    _quote: Quote,
    onStage: (patch: Partial<NonNullable<Quote["refund"]>>) => void | Promise<void>,
  ): Promise<{ txHash: string }> {
    this.calls += 1;
    const txHash = "0x" + "f1".repeat(32);
    await onStage({ stage: "intent", at: new Date().toISOString() });
    await onStage({ stage: "sent", txHash });
    return { txHash };
  }
}
