// Private-Celo leg: Sei USDC link -> private USDC balance on Celo
// Sepolia testnet. TESTNET ONLY, unaudited, single-party trusted setup.
//
// This route does not burn/mint like private-base/private-stellar. It is
// the v1 solver-inventory model (shape mirroring private-bnb, asset
// unlike it): the receiver claims the Sei note into the solver's
// one-time address, then the solver shields real Celo Sepolia testnet
// USDC (6 decimals, counted like Base) from its own inventory straight
// to the receiver's batin1 address in the Celo pool and ASP-approves
// the deposit. Fee 0 on testnet. There is NO mint top-up: the solver
// wallet must already hold the USDC. Quotes are refused when its USDC
// balance is below the claim; if inventory runs out between quote and
// payout the quote parks for manual reconciliation (never a blind
// retry, never a silent fail after the Sei claim was taken). Trust:
// after the Sei claim the solver is trusted to complete the Celo
// shield; there is no on-chain refund if it does not. The shield
// deposit itself is public (amount + timing link the two sides); the
// note hides the receiver from everyone except the solver, who knows
// the batin1 address it paid.
// Pool deployed 2026-12-18 at block 44304227 (SDK deployBlock set).
import {
  createWalletClient, http, parseAbi, decodeEventLog,
  type Hex, type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  BatinWallet, BATIN_POOL_ABI, callArgs, decodeAddress, deriveKeys,
  CELO_SEPOLIA, CELO_SEPOLIA_DEPLOYMENT, publicClient,
  type Prover,
} from "../../sdk/src/index.ts";
import { approveDeposits } from "./aspApprove.ts";
import { readLeafFeeWei, shieldValue } from "./leafFee.ts";
import { SolverError } from "./errors.ts";
import { celoChain, CELO_POOL } from "./baseRelay.ts";
import type { CeloState, PrivateCeloAdapter, Quote } from "./types.ts";

export const CELO_TRUST_DISCLOSURE =
  "Testnet only, unaudited. This Celo Sepolia route pays real Celo " +
  "Sepolia testnet USDC from the Batin solver's inventory, NOT a " +
  "bridge burn/mint. After your Sei claim, the solver is trusted to shield " +
  "the USDC to your private Celo balance and approve it; there is no " +
  "on-chain refund if it does not. The Celo shield deposit is public, so " +
  "amount and timing can link the two sides; the note hides you from " +
  "everyone except the solver, which knows the address it paid. The solver " +
  "never learns the sender and the claim-link secret never leaves your device.";

// Real Celo Sepolia USDC: balance/allowance/approve only. No mint —
// inventory is funded by the operator, never topped up by this code.
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);

export interface PrivateCeloOptions {
  seed: Uint8Array;
  evmPrivateKey: Hex; // inventory role key: shield-from-inventory only
  aspPrivateKey?: Hex; // ASP role key: legacy-pool approve only; defaults to inventory key (legacy)
  rpcUrl?: string;
  prover: Prover;
  /** Injectable for tests. Defaults to a real Celo Sepolia client. */
  publicClient?: PublicClient;
  /** Receipt wait cap (serverless ticks pass a short value). */
  receiptTimeoutMs?: number;
}

export class PrivateCeloExecutor implements PrivateCeloAdapter {
  #o: PrivateCeloOptions;
  #pub: PublicClient;
  constructor(o: PrivateCeloOptions) {
    this.#o = o;
    this.#pub = o.publicClient ?? publicClient(o.rpcUrl ?? CELO_SEPOLIA.rpcUrls.default.http[0], CELO_SEPOLIA);
  }

  /** Live inventory balance for durable reservation reconciliation (H4). */
  async inventoryBalance(): Promise<bigint> { return this.#usdcBalance(); }

  /** Solver wallet's live Celo Sepolia USDC balance (6-dec base units). */
  async #usdcBalance(): Promise<bigint> {
    const account = privateKeyToAccount(this.#o.evmPrivateKey);
    return (await this.#pub.readContract({
      address: CELO_SEPOLIA_DEPLOYMENT.usdc, abi: ERC20,
      functionName: "balanceOf", args: [account.address],
    })) as bigint;
  }

  async quoteFee(input: { receiverBatinAddress: string; amountIn: string }) {
    decodeAddress(input.receiverBatinAddress); // throws on a bad batin1 address
    // No mint top-up exists, so only quote what inventory can pay. This
    // is a point-in-time check, not a reservation: concurrent quotes can
    // still overcommit, and execute() re-checks before shielding.
    const amount = BigInt(input.amountIn);
    const balance = await this.#usdcBalance();
    if (balance < amount) {
      throw new SolverError(
        "INSUFFICIENT_INVENTORY",
        "The solver does not currently hold enough USDC on Celo Sepolia for this claim.",
        503,
      );
    }
    return {
      fee: "0",
      payoutAmount: input.amountIn,
      trustDisclosure: CELO_TRUST_DISCLOSURE,
    };
  }

  info(): Record<string, unknown> {
    return {
      privateCeloAvailable: true,
      network: "celo-sepolia",
      chainId: 11142220,
      pool: CELO_POOL,
      asset: "USDC",
      usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E",
      route: "solver-inventory (real testnet USDC, no bridge burn/mint)",
      trustDisclosure: CELO_TRUST_DISCLOSURE,
    };
  }

  async execute(
    quote: Quote,
    onStage: (patch: Partial<CeloState>) => void | Promise<void>,
  ): Promise<{ txHash: string }> {
    const st: CeloState = quote.celo ?? {
      stage: "quoted", depositId: null, commitments: null,
      txs: { mint: null, shield: null, aspApprove: null }, intent: null,
    };
    const account = privateKeyToAccount(this.#o.evmPrivateKey);
    const walletClient = createWalletClient({
      account, chain: celoChain,
      transport: http(this.#o.rpcUrl ?? CELO_SEPOLIA.rpcUrls.default.http[0]),
    });
    const amount = BigInt(quote.payoutAmount);
    const usdc = CELO_SEPOLIA_DEPLOYMENT.usdc;

    if (!st.txs.shield) {
      if (st.intent?.stage === "shielding") {
        // Crash after intent, no hash: a shield may or may not have landed.
        // Never blind-retry (double-pay risk); park for reconciliation.
        throw new Error("Celo shield intent recorded with no tx hash; manual reconciliation required.");
      }
      // Inventory re-check: no mint top-up, so an underfunded solver
      // cannot shield. Throw WITHOUT definiteFailure: the Sei claim was
      // already taken, so the quote parks in needsReconciliation for
      // the operator to fund inventory and resume, instead of failing
      // the receiver outright with no refund path.
      const balance = await this.#usdcBalance();
      if (balance < amount) {
        // Unpayable before any shield intent: solver auto-refunds the Sei
        // claim when a refund adapter is configured, else parks (H4).
        const e = new Error(
          `Celo solver USDC inventory insufficient: holds ${balance} base units, ` +
          `needs ${amount}; manual reconciliation required (fund the solver ` +
          `wallet with Celo Sepolia USDC, then restart to resume).`,
        ) as Error & { unpayable?: boolean; code?: string };
        e.unpayable = true;
        e.code = "INSUFFICIENT_INVENTORY";
        throw e;
      }
      const allowance = (await this.#pub.readContract({
        address: usdc, abi: ERC20, functionName: "allowance", args: [account.address, CELO_POOL],
      })) as bigint;
      if (allowance < amount) {
        const ah = await walletClient.writeContract({
          address: usdc, abi: ERC20, functionName: "approve", args: [CELO_POOL, amount],
        });
        const arc = await this.#pub.waitForTransactionReceipt({ hash: ah, timeout: this.#o.receiptTimeoutMs ?? 120_000 });
        if (arc.status !== "success") throw new Error(`USDC approve reverted: ${ah}`);
      }
      // Leaf fee read from the pool before the shielding intent is
      // recorded, so a failed read stays cleanly retryable.
      const leafFeeWei = await readLeafFeeWei(this.#pub, CELO_POOL);
      // Prove shieldTo(receiver) with the solver seed wallet on Celo.
      const keys = deriveKeys(this.#o.seed);
      const w = new BatinWallet(keys, {
        client: this.#pub, prover: this.#o.prover, pool: CELO_POOL,
        chainId: 11142220n, fromBlock: CELO_SEPOLIA_DEPLOYMENT.deployBlock,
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
        address: CELO_POOL, abi: BATIN_POOL_ABI, functionName: "shield",
        args: callArgs(tx) as any, value: shieldValue(2n, amount, leafFeeWei),
      });
      const rc = await this.#pub.waitForTransactionReceipt({ hash, timeout: this.#o.receiptTimeoutMs ?? 120_000 });
      if (rc.status !== "success") {
        const e = new Error(`Celo shield reverted: ${hash}`) as Error & { definiteFailure?: boolean };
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
      if (id < 0n) throw new Error(`Celo shield landed but deposit id unreadable: ${hash}`);
      st.txs.shield = hash;
      st.depositId = id.toString();
      await onStage({ stage: "shielded", txs: { ...st.txs }, depositId: st.depositId, intent: null });
    }

    if (!st.txs.aspApprove) {
      if (!st.depositId || !st.commitments) throw new Error("Celo state missing deposit/commitments for ASP approve.");
      await onStage({ stage: "approving" });
      const hash = await approveDeposits({
        pool: CELO_POOL,
        privateKey: this.#o.aspPrivateKey ?? this.#o.evmPrivateKey,
        items: [{ id: BigInt(st.depositId), c0: st.commitments[0] as Hex, c1: st.commitments[1] as Hex }],
        chain: celoChain, chainId: 11142220,
        rpcUrl: this.#o.rpcUrl ?? CELO_SEPOLIA.rpcUrls.default.http[0],
      });
      st.txs.aspApprove = hash;
      await onStage({ stage: "approved", txs: { ...st.txs } });
    }
    return { txHash: st.txs.aspApprove ?? st.txs.shield! };
  }
}

/** Demo/test adapter: fee 0, fake tx hash. */
export class MockPrivateCeloAdapter implements PrivateCeloAdapter {
  /** Pretend inventory for demo/tests; override in tests for scarcity. */
  balance = 10_000_000_000n;
  async inventoryBalance(): Promise<bigint> { return this.balance; }
  async quoteFee(input: { amountIn: string }) {
    return { fee: "0", payoutAmount: input.amountIn, trustDisclosure: CELO_TRUST_DISCLOSURE };
  }
  async execute(_q: Quote, onStage: (patch: Partial<CeloState>) => void): Promise<{ txHash: string }> {
    const shield = "0x" + "e1".repeat(32);
    const aspApprove = "0x" + "e2".repeat(32);
    await onStage({ stage: "shielded", depositId: "0", txs: { mint: null, shield, aspApprove: null }, intent: null });
    await onStage({ stage: "approved", txs: { mint: null, shield, aspApprove } });
    return { txHash: aspApprove };
  }
  info(): Record<string, unknown> {
    return { privateCeloAvailable: true, network: "celo-sepolia", demo: true };
  }
}
