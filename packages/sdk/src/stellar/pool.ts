// Low-level Soroban pool client: simulate/invoke + views + submits.
// Signers are Stellar Keypairs (tx source = fee payer). Auth model:
//  - shield: depositor must be the tx source (its signature covers the call
//    and the SAC transfer sub-invocation, as proven in phase 1).
//  - transact: anyone may submit (the proof is the authorization); if a
//    relayer/fee is set, the relayer must authorize — supported when the
//    relayer is the tx source. Non-source Soroban auth-entry signing and a
//    sponsored-fee relayer service are future work (see README limits).
//  - approve: ASP poster must be the tx source. refund: depositor = source.
//  - cctp_shield: cctp_relayer only, no proof; pulls USDC SAC from caller.
import * as StellarSdk from "@stellar/stellar-sdk";
import { fromBE, toBE } from "../bytes.ts";
import { FIELD } from "../constants.ts";
import {
  localStellarBindingSignals, stellarExtDataHash, type StellarBindingSignals,
} from "./binding.ts";
import type { StellarConfig } from "./config.ts";
import type { StellarRpcEvents } from "./events.ts";
import type { StellarBuiltTx, StellarProvedTx } from "./joinsplit.ts";
import type { StellarRelayTx } from "./relay.ts";

const { rpc, TransactionBuilder, Operation, Address, xdr, nativeToScVal, scValToNative } = StellarSdk;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export type StellarKeypair = InstanceType<typeof StellarSdk.Keypair>;

/** The slice of Soroban RPC the pool client needs (injectable for tests).
 *  A real @stellar/stellar-sdk rpc.Server satisfies this. */
export interface StellarRpcServer extends StellarRpcEvents {
  getAccount(publicKey: string): Promise<unknown>;
  simulateTransaction(tx: unknown): Promise<unknown>;
  sendTransaction(tx: unknown): Promise<{ status: string; hash: string; errorResult?: unknown }>;
  getTransaction(hash: string): Promise<{ status: string; ledger?: number; returnValue?: unknown }>;
}

export const scBytes = (buf: Uint8Array): unknown => xdr.ScVal.scvBytes(buf as never);
export const scBytes32 = (v: bigint | Uint8Array): unknown => {
  const buf = typeof v === "bigint" ? toBE(v, 32) : v;
  if (buf.length !== 32) throw new RangeError(`BytesN<32> needs 32 bytes, got ${buf.length}`);
  return xdr.ScVal.scvBytes(buf as never);
};
export const scVec = (vals: unknown[]): unknown => xdr.ScVal.scvVec(vals as never);
export const scAddress = (s: string): unknown => Address.fromString(s).toScVal();
export const scOptAddress = (s: string | null | undefined): unknown =>
  (s ? scAddress(s) : xdr.ScVal.scvVoid());
export const scI128 = (v: bigint): unknown => nativeToScVal(BigInt(v), { type: "i128" });
export const scU64 = (v: bigint): unknown => nativeToScVal(BigInt(v), { type: "u64" });
export const scU32 = (v: bigint | number): unknown => nativeToScVal(Number(v), { type: "u32" });

function toField(v: unknown, what: string): bigint {
  const x = v instanceof Uint8Array ? fromBE(v) : BigInt(v as bigint);
  if (x < 0n || x >= FIELD) throw new RangeError(`${what}: signal not canonical (< r required)`);
  return x;
}

export interface StellarInvokeResult {
  hash: string;
  ledger: number | null;
  native: unknown;
}

export class StellarPoolClient {
  cfg: StellarConfig;
  rpc: StellarRpcServer;
  private bindingCache: StellarBindingSignals | null = null;

  constructor(cfg: StellarConfig, opts: { rpcServer?: StellarRpcServer } = {}) {
    this.cfg = cfg;
    this.rpc = opts.rpcServer ?? (new rpc.Server(cfg.rpcUrl) as unknown as StellarRpcServer);
  }

  async simulate(
    sourceKp: StellarKeypair | string, contractId: string, fn: string, args: unknown[] = [],
  ): Promise<unknown> {
    const account = await this.rpc.getAccount(typeof sourceKp === "string" ? sourceKp : sourceKp.publicKey());
    const tx = new TransactionBuilder(account as never,
      { fee: StellarSdk.BASE_FEE, networkPassphrase: this.cfg.networkPassphrase })
      .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args: args as never }))
      .setTimeout(120).build();
    const sim = await this.rpc.simulateTransaction(tx) as {
      error?: string; result?: { retval?: unknown };
    };
    if (rpc.Api.isSimulationError(sim as never)) {
      throw new Error(`simulate ${fn} on ${contractId}: ${sim.error}`);
    }
    return sim.result?.retval ? scValToNative(sim.result.retval as never) : undefined;
  }

  /** Simulate + assemble + sign (source) + submit + poll. Returns {hash, ledger, native}. */
  async invoke(
    sourceKp: StellarKeypair, contractId: string, fn: string,
    args: unknown[] = [], label: string = fn,
  ): Promise<StellarInvokeResult> {
    const account = await this.rpc.getAccount(sourceKp.publicKey());
    let tx = new TransactionBuilder(account as never,
      { fee: "1000000", networkPassphrase: this.cfg.networkPassphrase })
      .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args: args as never }))
      .setTimeout(180).build();
    const sim = await this.rpc.simulateTransaction(tx) as { error?: string };
    if (rpc.Api.isSimulationError(sim as never)) {
      throw new Error(`${label}: simulation failed: ${sim.error}`);
    }
    tx = rpc.assembleTransaction(tx, sim as never).build();
    tx.sign(sourceKp);
    const sent = await this.rpc.sendTransaction(tx);
    if (sent.status === "ERROR") {
      throw new Error(`${label}: send failed ${JSON.stringify(sent.errorResult)}`);
    }
    let got: { status: string; ledger?: number; returnValue?: unknown } | undefined;
    for (let i = 0; i < 60; i++) {
      got = await this.rpc.getTransaction(sent.hash);
      if (got.status !== "NOT_FOUND") break;
      await sleep(2000);
    }
    if (!got || got.status !== "SUCCESS") {
      throw new Error(`${label}: tx ${sent.hash} status ${got?.status}`);
    }
    return {
      hash: sent.hash, ledger: got.ledger ?? null,
      native: got.returnValue ? scValToNative(got.returnValue as never) : undefined,
    };
  }

  // ---- views (sourceKp only pays simulation; any funded account works) ----
  /** Contract binding_signals(), cross-checked against local derivation.
   *  Mismatch = wrong pool/passphrase config: refuse rather than prove garbage. */
  async bindingSignals(sourceKp: StellarKeypair | string): Promise<StellarBindingSignals> {
    if (this.bindingCache) return this.bindingCache;
    const local = localStellarBindingSignals(this.cfg.pool, this.cfg.networkPassphrase);
    const native = await this.simulate(sourceKp, this.cfg.pool, "binding_signals", []) as unknown[];
    const remote: StellarBindingSignals = {
      chainSignal: toField(native[0], "chainSignal"),
      poolSignal: toField(native[1], "poolSignal"),
      source: "contract",
    };
    if (remote.chainSignal !== local.chainSignal || remote.poolSignal !== local.poolSignal) {
      throw new Error("pool binding_signals() != local derivation — wrong pool or passphrase; refusing");
    }
    this.bindingCache = remote;
    return remote;
  }

  /** Local derivation without a network round-trip (scan-only use). */
  localBinding(): StellarBindingSignals {
    return localStellarBindingSignals(this.cfg.pool, this.cfg.networkPassphrase);
  }

  async assertExtDataHash(sourceKp: StellarKeypair | string, built: StellarBuiltTx): Promise<void> {
    const local = stellarExtDataHash(built.extData);
    const native = await this.simulate(sourceKp, this.cfg.pool, "ext_data_hash", [
      scOptAddress(built.extData.recipient), scOptAddress(built.extData.relayer),
      scBytes(built.ciphertexts[0]), scBytes(built.ciphertexts[1]),
    ]);
    if (toField(native, "extDataHash") !== local) {
      throw new Error("extDataHash mismatch vs pool view — refusing to submit");
    }
  }

  async nextIndex(sourceKp: StellarKeypair | string): Promise<bigint> {
    return BigInt(await this.simulate(sourceKp, this.cfg.pool, "next_index", []) as bigint);
  }
  async currentRoot(sourceKp: StellarKeypair | string): Promise<bigint> {
    return toField(await this.simulate(sourceKp, this.cfg.pool, "current_root", []), "root");
  }
  async isKnownRoot(sourceKp: StellarKeypair | string, root: bigint): Promise<boolean> {
    return Boolean(await this.simulate(sourceKp, this.cfg.pool, "is_known_root", [scBytes32(root)]));
  }
  async isSpent(sourceKp: StellarKeypair | string, nf: bigint): Promise<boolean> {
    return Boolean(await this.simulate(sourceKp, this.cfg.pool, "is_spent", [scBytes32(nf)]));
  }
  async config(sourceKp: StellarKeypair | string): Promise<unknown> {
    return this.simulate(sourceKp, this.cfg.pool, "config", []);
  }
  async depositState(sourceKp: StellarKeypair | string, id: bigint): Promise<number> {
    return Number(await this.simulate(sourceKp, this.cfg.pool, "deposit_state", [scU64(id)]));
  }
  async sacBalance(sourceKp: StellarKeypair | string, sacId: string, holder: string): Promise<bigint> {
    return BigInt(await this.simulate(sourceKp, sacId, "balance", [scAddress(holder)]) as bigint);
  }

  // ---- writes ----
  private proofArgs(built: StellarBuiltTx | StellarRelayTx["built"], proved: StellarProvedTx): unknown[] {
    const w = built.witness;
    const p = built.plan;
    return [
      scBytes(proved.proofA), scBytes(proved.proofB), scBytes(proved.proofC),
      scBytes32(w.root), scBytes32(w.nullifiers[0]), scBytes32(w.nullifiers[1]),
      scBytes32(w.commitments[0]), scBytes32(w.commitments[1]),
      scI128(p.extAmount), scI128(p.fee ?? 0n), scU32(p.publicAssetId),
      scOptAddress(p.recipient ?? null), scOptAddress(p.relayer ?? null),
      scBytes(built.ciphertexts[0]), scBytes(built.ciphertexts[1]),
    ];
  }

  /** Shield: signer = depositor (pays public SAC amount). Returns deposit id. */
  async shield(
    signerKp: StellarKeypair, built: StellarBuiltTx, proved: StellarProvedTx,
  ): Promise<StellarInvokeResult & { depositId: bigint | null }> {
    const r = await this.invoke(signerKp, this.cfg.pool, "shield",
      [scAddress(signerKp.publicKey()), ...this.proofArgs(built, proved)], "pool shield");
    return { ...r, depositId: r.native !== undefined ? BigInt(r.native as bigint) : null };
  }

  /** Private transfer / unshield / claim. Signer pays XLM fees only. */
  async transact(
    signerKp: StellarKeypair, built: StellarBuiltTx | StellarRelayTx["built"], proved: StellarProvedTx,
    label: string = "pool transact",
  ): Promise<StellarInvokeResult & { firstLeaf: bigint | null }> {
    if (built.plan.relayer && built.plan.relayer !== signerKp.publicKey()) {
      throw new Error("relayer must be the tx source (non-source auth-entry signing not yet supported)");
    }
    const r = await this.invoke(signerKp, this.cfg.pool, "transact",
      this.proofArgs(built, proved), label);
    return { ...r, firstLeaf: r.native !== undefined ? BigInt(r.native as bigint) : null };
  }

  /** ASP approve: signer = asp_poster; commitmentPairs from deposit_pending events. */
  async approve(
    signerKp: StellarKeypair, depositIds: bigint[], commitmentPairs: [bigint, bigint][],
  ): Promise<StellarInvokeResult & { firstLeaf: bigint | null }> {
    const flat = commitmentPairs.flat();
    const r = await this.invoke(signerKp, this.cfg.pool, "approve",
      [scAddress(signerKp.publicKey()), scVec(depositIds.map(scU64)),
       scVec(flat.map(scBytes32))], "pool approve (ASP)");
    return { ...r, firstLeaf: r.native !== undefined ? BigInt(r.native as bigint) : null };
  }

  /** cctp_shield: signer = cctp_relayer; no proof; pulls payout SAC from the
   *  relayer into a PENDING deposit. The pool does not verify the Circle
   *  attestation on-chain — callers must verify the message first. */
  async cctpShield(
    signerKp: StellarKeypair,
    args: { commitment0: bigint; commitment1: bigint; amount: bigint;
      messageHash: Uint8Array; enc0: Uint8Array; enc1: Uint8Array },
  ): Promise<StellarInvokeResult & { depositId: bigint | null }> {
    const r = await this.invoke(signerKp, this.cfg.pool, "cctp_shield", [
      scAddress(signerKp.publicKey()), scBytes32(args.commitment0), scBytes32(args.commitment1),
      scI128(args.amount), scBytes32(args.messageHash), scBytes(args.enc0), scBytes(args.enc1),
    ], "pool cctp_shield");
    return { ...r, depositId: r.native !== undefined ? BigInt(r.native as bigint) : null };
  }

  /** Refund a still-pending deposit; signer = original depositor. */
  async refund(signerKp: StellarKeypair, depositId: bigint): Promise<StellarInvokeResult> {
    return this.invoke(signerKp, this.cfg.pool, "refund",
      [scAddress(signerKp.publicKey()), scU64(depositId)], "pool refund");
  }
}
