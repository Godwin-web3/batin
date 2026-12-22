// Private-Bnb leg: Sei USDC link -> private MockUSDC balance on Bnb
// testnet. TESTNET ONLY, unaudited, single-party trusted setup.
//
// Bnb is NOT a CCTP domain and has no canonical USDC on testnet, so this
// route cannot burn/mint like private-base/private-stellar. It is the v1
// solver-inventory model: the receiver claims the Sei note into the solver's
// one-time address, then the solver shields MockUSDC (public mint, no value)
// straight to the receiver's batin1 address in the Bnb pool and ASP-
// approves the deposit. Fee 0 on testnet. Trust: after the Sei claim the
// solver is trusted to complete the BNB shield; there is no on-chain
// refund if it does not. The shield deposit itself is public (amount +
// timing link the two sides); the note hides the receiver from everyone
// except the solver, who knows the batin1 address it paid.
import {
  createWalletClient, http, parseAbi, decodeEventLog,
  type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  BatinWallet, BATIN_POOL_ABI, callArgs, decodeAddress, deriveKeys,
  BNB_TESTNET, BNB_TESTNET_DEPLOYMENT, publicClient,
  type Prover,
} from "../../sdk/src/index.ts";
import { approveDeposits } from "./aspApprove.ts";
import { readLeafFeeWei, shieldValue } from "./leafFee.ts";
import { bnbChain, BNB_POOL } from "./baseRelay.ts";
import type { BnbState, PrivateBnbAdapter, Quote } from "./types.ts";

export const BNB_TRUST_DISCLOSURE =
  "Testnet only, unaudited. BNB Chain has no CCTP and no real USDC on testnet: " +
  "this pays MockUSDC (no value) from the Batin solver's inventory, NOT a " +
  "bridge burn/mint. After your Sei claim, the solver is trusted to shield " +
  "the MockUSDC to your private BNB balance and approve it; there is no " +
  "on-chain refund if it does not. The Bnb shield deposit is public, so " +
  "amount and timing can link the two sides; the note hides you from " +
  "everyone except the solver, which knows the address it paid. The solver " +
  "never learns the sender and the claim-link secret never leaves your device.";

const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function mint(address,uint256)",
]);

export interface PrivateBnbOptions {
  seed: Uint8Array;
  evmPrivateKey: Hex; // inventory role key: shield-from-inventory only
  aspPrivateKey?: Hex; // ASP role key: legacy-pool approve only; defaults to inventory key (legacy)
  rpcUrl?: string;
  prover: Prover;
  /** Receipt wait cap. Serverless ticks pass a short value; a timeout
   *  after the shielding intent parks the quote (never blind-retries). */
  receiptTimeoutMs?: number;
}

export class PrivateBnbExecutor implements PrivateBnbAdapter {
  /** MockUSDC is freely mintable: reservation is accounting, not scarcity. */
  mintableInventory = true;
  #o: PrivateBnbOptions;
  #pub: PublicClient;
  constructor(o: PrivateBnbOptions) {
    this.#o = o;
    this.#pub = publicClient(o.rpcUrl ?? BNB_TESTNET.rpcUrls.default.http[0], BNB_TESTNET);
  }

  async quoteFee(input: { receiverBatinAddress: string; amountIn: string }) {
    decodeAddress(input.receiverBatinAddress); // throws on a bad batin1 address
    return {
      fee: "0",
      payoutAmount: input.amountIn,
      trustDisclosure: BNB_TRUST_DISCLOSURE,
    };
  }

  info(): Record<string, unknown> {
    return {
      privateBnbAvailable: true,
      network: "bnb-testnet",
      chainId: 97,
      pool: BNB_POOL,
      asset: "MockUSDC (testnet, no value)",
      route: "solver-inventory (no CCTP on BNB)",
      trustDisclosure: BNB_TRUST_DISCLOSURE,
    };
  }

  async execute(
    quote: Quote,
    onStage: (patch: Partial<BnbState>) => void | Promise<void>,
  ): Promise<{ txHash: string }> {
    const st: BnbState = quote.bnb ?? {
      stage: "quoted", depositId: null, commitments: null,
      txs: { mint: null, shield: null, aspApprove: null }, intent: null,
    };
    const account = privateKeyToAccount(this.#o.evmPrivateKey);
    const walletClient = createWalletClient({
      account, chain: bnbChain,
      transport: http(this.#o.rpcUrl ?? BNB_TESTNET.rpcUrls.default.http[0]),
    });
    const amount = BigInt(quote.payoutAmount);
    const mock = BNB_TESTNET_DEPLOYMENT.usdc;

    if (!st.txs.shield) {
      if (st.intent?.stage === "shielding") {
        // Crash after intent, no hash: a shield may or may not have landed.
        // Never blind-retry (double-pay risk); park for reconciliation.
        throw new Error("Bnb shield intent recorded with no tx hash; manual reconciliation required.");
      }
      // Top up public MockUSDC (free public mint, no value).
      const bal = (await this.#pub.readContract({
        address: mock, abi: ERC20, functionName: "balanceOf", args: [account.address],
      })) as bigint;
      if (bal < amount) {
        await onStage({ stage: "minting", intent: { stage: "minting", at: new Date().toISOString() } });
        const mh = await walletClient.writeContract({
          address: mock, abi: ERC20, functionName: "mint", args: [account.address, amount - bal],
        });
        const mrc = await this.#pub.waitForTransactionReceipt({ hash: mh, timeout: this.#o.receiptTimeoutMs ?? 120_000 });
        if (mrc.status !== "success") throw new Error(`MockUSDC mint reverted: ${mh}`);
        st.txs.mint = mh;
        await onStage({ stage: "minted", txs: { ...st.txs }, intent: null });
      }
      const allowance = (await this.#pub.readContract({
        address: mock, abi: ERC20, functionName: "allowance", args: [account.address, BNB_POOL],
      })) as bigint;
      if (allowance < amount) {
        const ah = await walletClient.writeContract({
          address: mock, abi: ERC20, functionName: "approve", args: [BNB_POOL, amount],
        });
        const arc = await this.#pub.waitForTransactionReceipt({ hash: ah, timeout: this.#o.receiptTimeoutMs ?? 120_000 });
        if (arc.status !== "success") throw new Error(`MockUSDC approve reverted: ${ah}`);
      }
      // Leaf fee read from the pool before the shielding intent is
      // recorded, so a failed read stays cleanly retryable.
      const leafFeeWei = await readLeafFeeWei(this.#pub, BNB_POOL);
      // Prove shieldTo(receiver) with the solver seed wallet on Bnb.
      const keys = deriveKeys(this.#o.seed);
      const w = new BatinWallet(keys, {
        client: this.#pub, prover: this.#o.prover, pool: BNB_POOL,
        chainId: 97n, fromBlock: BNB_TESTNET_DEPLOYMENT.deployBlock,
        allowOtherPool: true, useArchive: false, logChunk: 2000n,
      });
      await w.sync();
      const tx = await w.shieldTo(2n, amount, decodeAddress(quote.destinationAddress));
      const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;
      st.commitments = [h32(tx.commitments[0]), h32(tx.commitments[1])];
      await onStage({
        stage: "shielding", commitments: st.commitments,
        intent: { stage: "shielding", at: new Date().toISOString() },
      });
      const hash = await walletClient.writeContract({
        address: BNB_POOL, abi: BATIN_POOL_ABI, functionName: "shield",
        args: callArgs(tx) as any, value: shieldValue(2n, amount, leafFeeWei),
      });
      const rc = await this.#pub.waitForTransactionReceipt({ hash, timeout: this.#o.receiptTimeoutMs ?? 120_000 });
      if (rc.status !== "success") {
        const e = new Error(`Bnb shield reverted: ${hash}`) as Error & { definiteFailure?: boolean };
        e.definiteFailure = true;
        throw e;
      }
      let id = -1n;
      for (const l of rc.logs) {
        try {
          const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
          if (d.eventName === "DepositPending") id = d.args.id;
        } catch {}
      }
      if (id < 0n) throw new Error(`Bnb shield landed but deposit id unreadable: ${hash}`);
      st.txs.shield = hash;
      st.depositId = id.toString();
      await onStage({ stage: "shielded", txs: { ...st.txs }, depositId: st.depositId, intent: null });
    }

    if (!st.txs.aspApprove) {
      if (!st.depositId || !st.commitments) throw new Error("Bnb state missing deposit/commitments for ASP approve.");
      await onStage({ stage: "approving" });
      const hash = await approveDeposits({
        pool: BNB_POOL,
        privateKey: this.#o.aspPrivateKey ?? this.#o.evmPrivateKey,
        items: [{ id: BigInt(st.depositId), c0: st.commitments[0] as Hex, c1: st.commitments[1] as Hex }],
        chain: bnbChain, chainId: 97,
        rpcUrl: this.#o.rpcUrl ?? BNB_TESTNET.rpcUrls.default.http[0],
      });
      st.txs.aspApprove = hash;
      await onStage({ stage: "approved", txs: { ...st.txs } });
    }
    return { txHash: st.txs.aspApprove ?? st.txs.shield! };
  }
}

/** Demo/test adapter: fee 0, fake tx hash. */
export class MockPrivateBnbAdapter implements PrivateBnbAdapter {
  mintableInventory = true;
  async quoteFee(input: { amountIn: string }) {
    return { fee: "0", payoutAmount: input.amountIn, trustDisclosure: BNB_TRUST_DISCLOSURE };
  }
  async execute(_q: Quote, onStage: (patch: Partial<BnbState>) => void): Promise<{ txHash: string }> {
    const shield = "0x" + "e1".repeat(32);
    const aspApprove = "0x" + "e2".repeat(32);
    await onStage({ stage: "shielded", depositId: "0", txs: { mint: null, shield, aspApprove: null }, intent: null });
    await onStage({ stage: "approved", txs: { mint: null, shield, aspApprove } });
    return { txHash: aspApprove };
  }
  info(): Record<string, unknown> {
    return { privateBnbAvailable: true, network: "bnb-testnet", demo: true };
  }
}
