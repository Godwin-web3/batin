// Stellar pool relay sponsor + ASP approver (testnet). Mirror of baseRelay:
// browser proves on-device (fee 0, relayer = solver Stellar relayer),
// solver submits paying XLM. Sponsored: extAmount==0 private transfer/link/
// claim (publicAssetId 0, no recipient), extAmount<0 unshield USDC/XLM to
// G.../C... recipient. Shields never sponsored (depositor submits own).
// ASP approve: separate ASP key, commitments re-checked against pool events.
import {
  resolveStellarConfig, type StellarConfig,
} from "../../sdk/src/stellar/config.ts";
import { StellarPoolClient, type StellarKeypair } from "../../sdk/src/stellar/pool.ts";
import { fetchStellarPoolEvents } from "../../sdk/src/stellar/events.ts";
import {
  stellarProvedTxFromJSON, type StellarRelayTx,
} from "../../sdk/src/stellar/relay.ts";
import { SolverError } from "./errors.ts";

export function checkStellarSponsored(tx: StellarRelayTx, relayer: string): void {
  const p = tx.built.plan;
  if (p.extAmount > 0n)
    throw new SolverError("SHIELD_NOT_SPONSORED", "Shields are never sponsored; only private sends and withdrawals are.", 422);
  if (p.fee !== 0n)
    throw new SolverError("FEE_NOT_ZERO", "Sponsored transactions must carry fee 0.", 422);
  if (p.relayer !== relayer)
    throw new SolverError("WRONG_RELAYER", "This proof names a different relayer.", 422);
  if (p.extAmount === 0n) {
    if (p.publicAssetId !== 0n)
      throw new SolverError("NOT_PRIVATE_SEND", "Private sends (extAmount 0) must carry publicAssetId 0.", 422);
    if (p.recipient !== null)
      throw new SolverError("BAD_RECIPIENT", "Private sends must name no recipient.", 422);
  } else {
    if (p.publicAssetId !== 1n && p.publicAssetId !== 2n)
      throw new SolverError("BAD_ASSET", "Only XLM (1) / USDC (2) withdrawals are sponsored.", 422);
    if (!p.recipient)
      throw new SolverError("BAD_RECIPIENT", "Withdrawals need a Stellar recipient.", 422);
  }
}

export class StellarRelay {
  readonly relayer: string;
  readonly aspPoster: string;
  readonly pool: string;
  #relayerKp: StellarKeypair;
  #aspKp: StellarKeypair;
  #client: StellarPoolClient;
  #cfg: StellarConfig;
  #inFlight = new Set<string>();
  #sponsoredDay = "";
  #sponsoredToday = 0;
  static MAX_SPONSORED_PER_DAY = 200;

  constructor(opts: {
    relayerKp: StellarKeypair; aspKp: StellarKeypair;
    rpcUrl?: string; poolId?: string; client?: StellarPoolClient;
  }) {
    if (opts.relayerKp.publicKey() === opts.aspKp.publicKey())
      throw new Error("Stellar relayer and ASP poster must be separate accounts");
    this.#relayerKp = opts.relayerKp;
    this.#aspKp = opts.aspKp;
    this.relayer = opts.relayerKp.publicKey();
    this.aspPoster = opts.aspKp.publicKey();
    this.#cfg = resolveStellarConfig({
      ...(opts.rpcUrl ? { rpcUrl: opts.rpcUrl } : {}),
      ...(opts.poolId ? { pool: opts.poolId } : {}),
    });
    this.pool = this.#cfg.pool;
    this.#client = opts.client ?? new StellarPoolClient(this.#cfg);
  }

  info() {
    return {
      relayer: this.relayer, aspPoster: this.aspPoster, pool: this.pool,
      network: "stellar-testnet", fee: "0", testnetOnly: true,
      capabilities: { privateSend: true, unshield: true, aspApprove: true, shield: false },
      note: "Batin sponsors Stellar testnet XLM fees for private sends and withdrawals proved fee-0 naming the solver relayer, and ASP-approves pending deposits with a separate key. Shields are never sponsored. The proof binds recipient and amount.",
    };
  }

  async transact(body: unknown): Promise<{ hash: string; ledger: number | null }> {
    let tx: StellarRelayTx;
    try { tx = stellarProvedTxFromJSON(body); }
    catch { throw new SolverError("BAD_TX", "That is not a proved Batin Stellar transaction.", 422); }
    checkStellarSponsored(tx, this.relayer);
    const day = new Date().toISOString().slice(0, 10);
    if (this.#sponsoredDay !== day) { this.#sponsoredDay = day; this.#sponsoredToday = 0; }
    if (this.#sponsoredToday >= StellarRelay.MAX_SPONSORED_PER_DAY)
      throw new SolverError("SPONSOR_BUDGET", "Today's sponsored Stellar transfers are used up.", 429);
    const nfs = tx.built.witness.nullifiers.map((n) => n.toString());
    if (nfs.some((n) => this.#inFlight.has(n)))
      throw new SolverError("NULLIFIER_IN_FLIGHT", "That transaction is already being submitted.", 409);
    nfs.forEach((n) => this.#inFlight.add(n));
    this.#sponsoredToday++;
    try {
      const r = await this.#client.transact(this.#relayerKp, tx.built, tx.proved, "pool transact (sponsored)");
      return { hash: r.hash, ledger: r.ledger };
    } catch (e) {
      this.#sponsoredToday--;
      throw new SolverError("STELLAR_RELAY_FAILED",
        `The Stellar pool would reject this transaction: ${String((e as Error)?.message ?? e).slice(0, 220)}`, 422);
    } finally {
      nfs.forEach((n) => this.#inFlight.delete(n));
    }
  }

  /** ASP-approve one pending deposit. Idempotent for already-approved. */
  async approveDeposit(id: unknown, commitments: unknown):
    Promise<{ hash: string | null; alreadyApproved: boolean; id: string }> {
    if (typeof id !== "string" || !/^\d+$/.test(id))
      throw new SolverError("BAD_DEPOSIT_ID", "Deposit id must be a numeric string.", 422);
    if (!Array.isArray(commitments) || commitments.length !== 2 ||
        !commitments.every((c) => typeof c === "string" && /^\d+$/.test(c)))
      throw new SolverError("BAD_COMMITMENTS", "Commitments must be two decimal strings, in leaf order.", 422);
    const depositId = BigInt(id);
    const want = commitments.map(BigInt) as [bigint, bigint];
    const ev = await fetchStellarPoolEvents(this.#cfg, this.#client.rpc, {});
    if (ev.approved.some((a) => a.id === depositId))
      return { hash: null, alreadyApproved: true, id };
    const dep = ev.deposits.find((d) => d.id === depositId);
    if (!dep) throw new SolverError("DEPOSIT_NOT_FOUND", "That deposit is not in the Stellar pool events yet.", 422);
    if (dep.c0 !== want[0] || dep.c1 !== want[1])
      throw new SolverError("COMMITMENTS_MISMATCH", "Commitments do not match the deposit event.", 422);
    if (ev.refunded.some((r) => r.id === depositId))
      throw new SolverError("DEPOSIT_NOT_PENDING", "That deposit was refunded.", 422);
    try {
      const r = await this.#client.approve(this.#aspKp, [depositId], [want]);
      return { hash: r.hash, alreadyApproved: false, id };
    } catch (e) {
      throw new SolverError("ASP_APPROVE_FAILED",
        `ASP approval failed on Stellar: ${String((e as Error)?.message ?? e).slice(0, 220)}`, 502);
    }
  }
}
