// Background proving: start the ~12s proof while the user reviews, submit
// only if every bound field still matches what was proved.
//
// Safety contract:
// - A prepared proof is keyed by EVERY field the proof binds (kind, chain,
//   asset, amount, recipient, fee mode). Any change = different key = the
//   prepared proof can never be taken for the new payment.
// - take() consumes the proof exactly once, so a double tap cannot submit
//   the same proof twice through this path.
// - invalidate() (back / change / unmount / lock) drops the result even if
//   the worker is still proving; the late result is discarded, never kept.
//   The worker proof itself cannot be cancelled mid-flight, so a restarted
//   proof queues behind the discarded one — correctness first, speed second.
// - A failed background proof is remembered as an error state; confirm then
//   falls back to the normal foreground prove instead of submitting nothing.
// - Prepared proofs expire: roots stay valid on-chain, but notes can be
//   spent from another device, so an old prepared proof is re-proved rather
//   than trusted. The submit path also re-checks nullifiers on-chain.

export type PreparedState = "idle" | "preparing" | "ready" | "error";

/** Every field a background proof is bound to. Amounts/fees as decimal strings. */
export interface ProofBinding {
  kind: "send" | "link" | "withdraw";
  chain: string;
  asset: number;
  amount: string;
  /** Resolved recipient (batin1 address or public 0x address), lowercased. */
  to?: string;
  feeMode?: "exact" | "deducted";
  fee?: string;
}

export function bindingKey(b: ProofBinding): string {
  return [b.kind, b.chain, b.asset, b.amount, (b.to ?? "").toLowerCase(), b.feeMode ?? "", b.fee ?? ""].join("|");
}

/** How long a prepared proof may wait for the confirm tap before re-proving. */
export const PREPARED_TTL_MS = 10 * 60_000;

export class PreparedProof<T> {
  state: PreparedState = "idle";
  key: string | null = null;
  error: Error | null = null;
  startedAt = 0;
  readyAt = 0;
  private value: T | null = null;
  private promise: Promise<T> | null = null;
  private generation = 0;
  private listeners = new Set<() => void>();

  private ttlMs: number;
  private now: () => number;
  constructor(ttlMs = PREPARED_TTL_MS, now: () => number = Date.now) {
    this.ttlMs = ttlMs;
    this.now = now;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() { for (const fn of this.listeners) fn(); }

  private expired(): boolean {
    return this.state === "ready" && this.now() - this.readyAt > this.ttlMs;
  }

  /** Current state for a binding; a different key or an expired proof reads idle. */
  stateFor(key: string): PreparedState {
    if (this.key !== key) return "idle";
    if (this.expired()) return "idle";
    return this.state;
  }

  /**
   * Start proving for `key` if not already preparing/ready for it.
   * Starting for a new key invalidates the old proof first.
   */
  start(key: string, fn: () => Promise<T>): void {
    if (this.key === key && (this.state === "preparing" || (this.state === "ready" && !this.expired()))) return;
    const gen = ++this.generation;
    this.key = key;
    this.state = "preparing";
    this.error = null;
    this.value = null;
    this.startedAt = this.now();
    this.readyAt = 0;
    this.emit();
    this.promise = (async () => {
      try {
        const v = await fn();
        if (gen === this.generation) {
          this.value = v;
          this.state = "ready";
          this.readyAt = this.now();
          this.emit();
        }
        return v;
      } catch (e) {
        if (gen === this.generation) {
          this.state = "error";
          this.error = e instanceof Error ? e : new Error(String(e));
          this.emit();
        }
        throw e;
      }
    })();
    // The confirm path awaits this promise; until then an early rejection
    // must not surface as an unhandled rejection.
    this.promise.catch(() => {});
  }

  /** Drop any prepared/preparing proof. Late worker results are discarded. */
  invalidate(): void {
    if (this.state === "idle" && this.key === null) return;
    this.generation++;
    this.state = "idle";
    this.key = null;
    this.value = null;
    this.promise = null;
    this.error = null;
    this.emit();
  }

  /**
   * Consume the prepared proof for exactly this key, waiting for the
   * background prove if it is still running. Returns null when there is no
   * usable prepared proof (wrong key, expired, failed, invalidated) so the
   * caller falls back to proving in the foreground. Never returns a proof
   * bound to different fields, and never returns the same proof twice.
   */
  async take(key: string): Promise<T | null> {
    if (this.key !== key || this.state === "idle" || this.state === "error") return null;
    if (this.expired()) { this.invalidate(); return null; }
    const gen = this.generation;
    let v: T;
    try {
      v = this.state === "ready" && this.value !== null ? this.value : await this.promise!;
    } catch {
      return null; // background prove failed: caller proves in foreground
    }
    // Invalidated or superseded while we waited: never submit it.
    if (gen !== this.generation || this.key !== key) return null;
    if (this.now() - this.readyAt > this.ttlMs && this.readyAt !== 0) { this.invalidate(); return null; }
    this.invalidate();
    return v;
  }
}
