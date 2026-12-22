// Relayer policy and rate limiting (pure, no chain access). TESTNET ONLY.
//
// Why rate limits: a valid zero-value private transfer can be proven with two dummy inputs, so a
// sponsor that pays gas for every valid proof can be drained (Spec 5, "sponsor abuse"). The
// circuit does not forbid this (no in0+in1>0 constraint), so the sponsor limits it off-chain:
//   - per-client token bucket for sponsored transfers (default 5 per hour, burst 5)
//   - a global daily cap on sponsored transfers (default 200/day) and a daily SEI gas budget
//   - paid unshields (fee >= minimum, paid in the unshielded asset) have a looser per-client limit
//   - duplicate nullifiers (in flight or already spent) are refused before any gas is spent
//   - every tx is simulated (eth_call) before sending, so reverts cost the sponsor nothing
// The client key is the TCP peer address; behind a proxy it must be replaced with an auth token.
import type { ProvedTx } from "../../sdk/src/tx.ts";

export interface RelayerConfig {
  relayer: string; // our address: must be ext.relayer (binds the tx to us; copies are useless, R3)
  chainId: bigint;
  pool: string;
  minUnshieldFee: Record<string, bigint>; // assetId -> min fee in base units
  sponsoredPerClientPerHour: number;
  paidPerClientPerHour: number;
  sponsoredPerDay: number;
  gasBudgetWeiPerDay: bigint;
}

export const DEFAULT_LIMITS = {
  sponsoredPerClientPerHour: 5,
  paidPerClientPerHour: 30,
  sponsoredPerDay: 200,
  gasBudgetWeiPerDay: 20n * 10n ** 18n, // 20 testnet SEI
};

export type PolicyResult = { ok: true; mode: "sponsored" | "paid" } | { ok: false; code: string; error: string };

const ZERO = "0x0000000000000000000000000000000000000000";
const eqAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function checkPolicy(tx: ProvedTx, cfg: RelayerConfig): PolicyResult {
  const no = (code: string, error: string): PolicyResult => ({ ok: false, code, error });
  if (tx.kind === "shield" || tx.extAmount > 0n) return no("NoShields", "shields must be submitted by the depositor");
  if (tx.publicSignals.length !== 11 && tx.publicSignals.length !== 12) return no("BadTx", "need 11 (legacy) or 12 (freeze) public signals");
  if (tx.publicSignals.length === 12 && tx.publicSignals[11] > 2n) return no("BadTx", "outputCount must be 0, 1 or 2");
  if (tx.publicSignals[8] !== cfg.chainId) return no("WrongChain", "chainId mismatch");
  if (tx.publicSignals[9] !== BigInt(cfg.pool)) return no("WrongPool", "pool mismatch");
  if (!eqAddr(tx.ext.relayer, cfg.relayer)) return no("RelayerMismatch", "ext.relayer must be this relayer's address");
  for (const h of [tx.ext.encryptedOutput0Hex, tx.ext.encryptedOutput1Hex]) {
    if (!/^0x[0-9a-fA-F]{226}$/.test(h)) return no("BadCiphertext", "ciphertexts must be 113 bytes");
  }
  if (tx.nullifiers[0] === tx.nullifiers[1]) return no("DuplicateNullifier", "duplicate nullifier");
  if (tx.publicAssetId === 0n) {
    if (tx.extAmount !== 0n || tx.fee !== 0n || !eqAddr(tx.ext.recipient, ZERO)) return no("BadKind", "private transfer must have extAmount=fee=0, recipient=0");
    return { ok: true, mode: "sponsored" };
  }
  const min = cfg.minUnshieldFee[tx.publicAssetId.toString()];
  if (min === undefined) return no("BadAsset", "unsupported asset");
  if (tx.extAmount >= 0n || eqAddr(tx.ext.recipient, ZERO)) return no("BadKind", "unshield needs extAmount<0 and a recipient");
  if (tx.fee < min) return no("FeeTooLow", `fee below minimum ${min}`);
  return { ok: true, mode: "paid" };
}

/** Token bucket per key. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  capacity: number;
  refillPerMs: number;
  now: () => number;
  constructor(capacity: number, perMs: number, now: () => number = Date.now) {
    this.capacity = capacity;
    this.refillPerMs = capacity / perMs;
    this.now = now;
  }
  take(key: string): boolean {
    const t = this.now();
    // Bound memory: an attacker minting keys must not grow this map forever.
    // Full buckets are indistinguishable from absent ones, so drop those.
    if (this.buckets.size > 10_000) {
      for (const [k, b] of this.buckets) {
        const refilled = Math.min(this.capacity, b.tokens + (t - b.at) * this.refillPerMs);
        if (refilled >= this.capacity) this.buckets.delete(k);
      }
    }
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: t };
    b.tokens = Math.min(this.capacity, b.tokens + (t - b.at) * this.refillPerMs);
    b.at = t;
    if (b.tokens < 1) {
      this.buckets.set(key, b);
      return false;
    }
    b.tokens -= 1;
    this.buckets.set(key, b);
    return true;
  }
  /** Give back a token taken for a send that never landed. */
  putBack(key: string): void {
    const b = this.buckets.get(key);
    if (!b) return;
    b.tokens = Math.min(this.capacity, b.tokens + 1);
    this.buckets.set(key, b);
  }
}

/** Fixed daily window counter (count and wei). A sponsored send reserves `hold` wei
 *  before any chain call, then settles to the real cost or releases the hold if it never sends.
 *  Checking only what was already spent let the last transaction walk past the cap. */
export class DailyBudget {
  day = -1;
  count = 0;
  wei = 0n;
  now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }
  private roll() {
    const d = Math.floor(this.now() / 86_400_000);
    if (d !== this.day) (this.day = d), (this.count = 0), (this.wei = 0n);
  }
  /** Hold one sponsored send. False when the count or the wei cap would be exceeded. */
  reserve(maxCount: number, maxWei: bigint, hold: bigint): boolean {
    this.roll();
    if (hold < 0n || this.count + 1 > maxCount || this.wei + hold > maxWei) return false;
    this.count++;
    this.wei += hold;
    return true;
  }
  /** The send landed. Replace the hold with the receipt cost. */
  settle(hold: bigint, actual: bigint) {
    this.wei += actual - hold;
    if (this.wei < 0n) this.wei = 0n;
  }
  /** The send never landed. */
  release(hold: bigint) {
    if (this.count > 0) this.count--;
    this.wei = this.wei >= hold ? this.wei - hold : 0n;
  }
}

/** Above a measured private transfer (~0.07 SEI) so the reservation covers the send. */
export const SPONSORED_GAS_HOLD_WEI = 150_000_000_000_000_000n; // 0.15 SEI
