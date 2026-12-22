// Private-Elysium leg: Sei USDC link -> private MockUSDC balance on Elysium
// testnet. TESTNET ONLY, unaudited, single-party trusted setup.
//
// Elysium is NOT a CCTP domain and has no canonical USDC on testnet, so this
// route cannot burn/mint like private-base/private-stellar. It is the v1
// solver-inventory model: the receiver claims the Sei note into the solver's
// one-time address, then the solver shields MockUSDC (public mint, no value)
// straight to the receiver's batin1 address in the Elysium pool and ASP-
// approves the deposit. Fee 0 on testnet. Trust: after the Sei claim the
// solver is trusted to complete the Elysium shield; there is no on-chain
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
  ELYSIUM_TESTNET, ELYSIUM_TESTNET_DEPLOYMENT, publicClient,
  type Prover,
} from "../../sdk/src/index.ts";
import { approveDeposits } from "./aspApprove.ts";
import { readLeafFeeWei, shieldValue } from "./leafFee.ts";
import { elysiumChain, ELYSIUM_POOL } from "./baseRelay.ts";
import type { ElysiumState, PrivateElysiumAdapter, Quote } from "./types.ts";

export const ELYSIUM_TRUST_DISCLOSURE =
  "Testnet only, unaudited. Elysium has no CCTP and no real USDC on testnet: " +
  "this pays MockUSDC (no value) from the Batin solver's inventory, NOT a " +
  "bridge burn/mint. After your Sei claim, the solver is trusted to shield " +
  "the MockUSDC to your private Elysium balance and approve it; there is no " +
  "on-chain refund if it does not. The Elysium shield deposit is public, so " +
  "amount and timing can link the two sides; the note hides you from " +
  "everyone except the solver, which knows the address it paid. The solver " +
  "never learns the sender and the claim-link secret never leaves your device.";

const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function mint(address,uint256)",
]);

export interface PrivateElysiumOptions {
  seed: Uint8Array;
  evmPrivateKey: Hex; // inventory role key: shield-from-inventory only
  aspPrivateKey?: Hex; // ASP role key: legacy-pool approve only; defaults to inventory key (legacy)
  rpcUrl?: string;
  prover: Prover;
  /** Receipt wait cap. Serverless ticks pass a short value; a timeout
   *  after the shielding intent parks the quote (never blind-retries). */
  receiptTimeoutMs?: number;
}

export class PrivateElysiumExecutor implements PrivateElysiumAdapter {
  /** MockUSDC is freely mintable: reservation is accounting, not scarcity. */
  mintableInventory = true;
  #o: PrivateElysiumOptions;
  #pub: PublicClient;
  constructor(o: PrivateElysiumOptions) {
    this.#o = o;
    this.#pub = publicClient(o.rpcUrl ?? ELYSIUM_TESTNET.rpcUrls.default.http[0], ELYSIUM_TESTNET);
  }

  async quoteFee(input: { receiverBatinAddress: string; amountIn: string }) {
    decodeAddress(input.receiverBatinAddress); // throws on a bad batin1 address
    return {
      fee: "0",
      payoutAmount: input.amountIn,
      trustDisclosure: ELYSIUM_TRUST_DISCLOSURE,
    };
  }

  info(): Record<string, unknown> {
    return {
      privateElysiumAvailable: true,
      network: "elysium-testnet",
      chainId: 99801,
      pool: ELYSIUM_POOL,
      asset: "MockUSDC (testnet, no value)",
      route: "solver-inventory (no CCTP on Elysium)",
      trustDisclosure: ELYSIUM_TRUST_DISCLOSURE,
    };
  }

  async execute(
    quote: Quote,
    onStage: (patch: Partial<ElysiumState>) => void | Promise<void>,
  ): Promise<{ txHash: string }> {
    const st: ElysiumState = quote.elysium ?? {
      stage: "quoted", depositId: null, commitments: null,
      txs: { mint: null, shield: null, aspApprove: null }, intent: null,
    };
    const account = privateKeyToAccount(this.#o.evmPrivateKey);
    const walletClient = createWalletClient({
      account, chain: elysiumChain,
      transport: http(this.#o.rpcUrl ?? ELYSIUM_TESTNET.rpcUrls.default.http[0]),
    });
    const amount = BigInt(quote.payoutAmount);
    const mock = ELYSIUM_TESTNET_DEPLOYMENT.usdc;

    if (!st.txs.shield) {
      if (st.intent?.stage === "shielding") {
        // Crash after intent, no hash: a shield may or may not have landed.
        // Never blind-retry (double-pay risk); park for reconciliation.
        throw new Error("Elysium shield intent recorded with no tx hash; manual reconciliation required.");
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
        address: mock, abi: ERC20, functionName: "allowance", args: [account.address, ELYSIUM_POOL],
      })) as bigint;
      if (allowance < amount) {
        const ah = await walletClient.writeContract({
          address: mock, abi: ERC20, functionName: "approve", args: [ELYSIUM_POOL, amount],
        });
        const arc = await this.#pub.waitForTransactionReceipt({ hash: ah, timeout: this.#o.receiptTimeoutMs ?? 120_000 });
        if (arc.status !== "success") throw new Error(`MockUSDC approve reverted: ${ah}`);
      }
      // Leaf fee read from the pool before the shielding intent is
      // recorded, so a failed read stays cleanly retryable.
      const leafFeeWei = await readLeafFeeWei(this.#pub, ELYSIUM_POOL);
      // Prove shieldTo(receiver) with the solver seed wallet on Elysium.
      const keys = deriveKeys(this.#o.seed);
      const w = new BatinWallet(keys, {
        client: this.#pub, prover: this.#o.prover, pool: ELYSIUM_POOL,
        chainId: 99801n, fromBlock: ELYSIUM_TESTNET_DEPLOYMENT.deployBlock,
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
        address: ELYSIUM_POOL, abi: BATIN_POOL_ABI, functionName: "shield",
        args: callArgs(tx) as any, value: shieldValue(2n, amount, leafFeeWei),
      });
      const rc = await this.#pub.waitForTransactionReceipt({ hash, timeout: this.#o.receiptTimeoutMs ?? 120_000 });
      if (rc.status !== "success") {
        const e = new Error(`Elysium shield reverted: ${hash}`) as Error & { definiteFailure?: boolean };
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
      if (id < 0n) throw new Error(`Elysium shield landed but deposit id unreadable: ${hash}`);
      st.txs.shield = hash;
      st.depositId = id.toString();
      await onStage({ stage: "shielded", txs: { ...st.txs }, depositId: st.depositId, intent: null });
    }

    if (!st.txs.aspApprove) {
      if (!st.depositId || !st.commitments) throw new Error("Elysium state missing deposit/commitments for ASP approve.");
      await onStage({ stage: "approving" });
      const hash = await approveDeposits({
        pool: ELYSIUM_POOL,
        privateKey: this.#o.aspPrivateKey ?? this.#o.evmPrivateKey,
        items: [{ id: BigInt(st.depositId), c0: st.commitments[0] as Hex, c1: st.commitments[1] as Hex }],
        chain: elysiumChain, chainId: 99801,
        rpcUrl: this.#o.rpcUrl ?? ELYSIUM_TESTNET.rpcUrls.default.http[0],
      });
      st.txs.aspApprove = hash;
      await onStage({ stage: "approved", txs: { ...st.txs } });
    }
    return { txHash: st.txs.aspApprove ?? st.txs.shield! };
  }
}

/** Demo/test adapter: fee 0, fake tx hash. */
export class MockPrivateElysiumAdapter implements PrivateElysiumAdapter {
  mintableInventory = true;
  async quoteFee(input: { amountIn: string }) {
    return { fee: "0", payoutAmount: input.amountIn, trustDisclosure: ELYSIUM_TRUST_DISCLOSURE };
  }
  async execute(_q: Quote, onStage: (patch: Partial<ElysiumState>) => void): Promise<{ txHash: string }> {
    const shield = "0x" + "e1".repeat(32);
    const aspApprove = "0x" + "e2".repeat(32);
    await onStage({ stage: "shielded", depositId: "0", txs: { mint: null, shield, aspApprove: null }, intent: null });
    await onStage({ stage: "approved", txs: { mint: null, shield, aspApprove } });
    return { txHash: aspApprove };
  }
  info(): Record<string, unknown> {
    return { privateElysiumAvailable: true, network: "elysium-testnet", demo: true };
  }
}
