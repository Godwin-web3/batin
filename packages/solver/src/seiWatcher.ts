// Sei-side watcher: detects the receiver's private claim landing in the
// solver's one-time Batin address on Sei Atlantic-2.
//
// How the one-time address works: the solver holds one 32-byte seed
// (SOLVER_SEED_HEX or SOLVER_SEED_FILE, never committed, never logged).
// Each quote gets its own receiving keys via the SDK's invoiceKeys(seed,
// ref) — the same derivation a merchant uses to give every invoice its own
// address. The ref is derived deterministically from the quote id (see
// quoteRef) and stored on the quote, so after a restart the watcher
// re-derives exactly the same keys and address. Addresses are unlinkable
// to each other and to the solver's main wallet.
//
// How detection works: the watcher periodically syncs BatinPool events
// (SDK PoolEventCache, incremental) and trial-decrypts them with each open
// quote's view key (SDK scanEvents). A note that decrypts to a quote's
// one-time keys, with tokenId = ASSET_USDC (2) and amount exactly equal to
// the quote amount, is the claim. The solver re-checks amount/token/state
// in handleClaimSeen before paying, so a watcher bug cannot overpay; but a
// watcher that fires without a real note would make the solver pay for
// nothing — this callback is the trust root of the whole flow, which is
// why scanEvents only accepts a note whose recomputed commitment matches
// the on-chain commitment.
//
// Races and restarts:
//   - Sender reclaim / double claim: the link note is spent by someone else
//     first, our note never arrives, the quote simply expires. No payout.
//   - Duplicate scans: note commitments/nullifiers already reported are
//     persisted in the ledger (watcher.seenCommitments) together with the
//     scan cursor (watcher.cursorBlock), and the quote state machine
//     refuses to pay a quote twice. Either guard alone stops a double pay.
//   - Amount/token mismatch: a real note to the one-time address that is
//     not exactly the quoted USDC amount fails the quote and releases the
//     inventory reservation. No payout. (Zero-amount padding notes are
//     ignored.)
//   - Late note after expiry: reported, solver expires the quote, no
//     payout. The note sits in the one-time address for manual handling.
//   - RPC outages: sync errors are logged and retried next poll; the
//     watcher never guesses.
//
// The claim-link secret never reaches the solver: the receiver's app claims
// privately into the one-time address, the watcher only sees the resulting
// note. The pool scan gives no tx hash for a commitment, so seiTxHash is
// null; the note commitment is the audit handle.

import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { invoiceKeys } from "../../sdk/src/invoice.ts";
import { encodeAddress, type AccountKeys } from "../../sdk/src/keys.ts";
import { ASSET_USDC } from "../../sdk/src/constants.ts";
import { DEPLOYMENT, publicClient } from "../../sdk/src/chain.ts";
import { PoolEventCache } from "../../sdk/src/cache.ts";
import { scanEvents } from "../../sdk/src/scan.ts";
import type { Ledger } from "./ledger.ts";
import type {
  ClaimSeenEvent,
  Quote,
  ReceivingAddress,
  SeiWatcher,
} from "./types.ts";

/**
 * Short invoice ref for a quote. invoiceKeys refs are capped at 24 chars
 * (SDK invoice.ts REF regex), so: "xc-" + first 16 hex chars of the quote
 * id = 19 chars, deterministic, 64 bits of uniqueness.
 */
export function quoteRef(quoteId: string): string {
  return "xc-" + quoteId.replace(/-/g, "").slice(0, 16).toLowerCase();
}

/** Loads the 32-byte solver seed from env hex or a file containing hex. Never logged. */
export function loadSolverSeed(opts: {
  solverSeedHex: string | null;
  solverSeedFile: string | null;
}): Uint8Array {
  let raw: string | null = null;
  if (opts.solverSeedHex) raw = opts.solverSeedHex.trim();
  else if (opts.solverSeedFile) raw = fs.readFileSync(opts.solverSeedFile, "utf8").trim();
  if (!raw) {
    throw new Error(
      "SEI_WATCHER=sdk needs SOLVER_SEED_HEX or SOLVER_SEED_FILE (32-byte solver seed, testnet only).",
    );
  }
  const hex = raw.startsWith("0x") ? raw.slice(2) : raw;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("Solver seed must be 32 bytes of hex. Refusing to start.");
  }
  return new Uint8Array(Buffer.from(hex, "hex"));
}

/** A note found by scanning the pool with one quote's one-time keys. */
export interface FoundNote {
  tokenId: bigint;
  amount: bigint;
  commitment: bigint;
  nullifier: bigint;
  spent: boolean;
  kind: "note" | "link";
}

/**
 * Narrow scan boundary so tests can inject mocked scan data instead of a
 * live chain. The real implementation is SdkPoolScanner below.
 */
export interface QuoteScanner {
  scan(keys: AccountKeys, quote?: Quote, opts?: { full?: boolean }): Promise<FoundNote[]>;
  /** Last Sei block included in the scan, for the persisted cursor. */
  cursorBlock?(): bigint | null;
}

/** Where the watcher persists its cursor + seen notes (the solver ledger). */
export interface WatcherStore {
  hasSeen(commitmentHex: string): boolean;
  markSeen(commitmentHex: string, nullifierHex: string): void;
  setCursor(block: string): void;
}

export function ledgerWatcherStore(ledger: Ledger): WatcherStore {
  return {
    hasSeen: (cm) => ledger.data.watcher.seenCommitments.includes(cm),
    markSeen: (cm, nf) => {
      if (!ledger.data.watcher.seenCommitments.includes(cm)) {
        ledger.data.watcher.seenCommitments.push(cm);
      }
      if (!ledger.data.watcher.seenNullifiers.includes(nf)) {
        ledger.data.watcher.seenNullifiers.push(nf);
      }
      ledger.save();
    },
    setCursor: (block) => {
      if (ledger.data.watcher.cursorBlock !== block) {
        ledger.data.watcher.cursorBlock = block;
        ledger.save();
      }
    },
  };
}

const hex32 = (x: bigint): string => "0x" + x.toString(16).padStart(64, "0");

interface WatchedQuote {
  quote: Quote;
  onClaimSeen: (claim: ClaimSeenEvent) => Promise<Quote>;
}

export class SeiPoolWatcher implements SeiWatcher {
  #seed: Uint8Array;
  #scanner: QuoteScanner;
  #store: WatcherStore;
  #pollMs: number;
  #log: (msg: string) => void;
  #watched = new Map<string, WatchedQuote>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #polling = false;

  constructor(opts: {
    seed: Uint8Array;
    scanner: QuoteScanner;
    store: WatcherStore;
    pollMs?: number;
    log?: (msg: string) => void;
  }) {
    if (opts.seed.length !== 32) throw new Error("Solver seed must be 32 bytes.");
    this.#seed = opts.seed;
    this.#scanner = opts.scanner;
    this.#store = opts.store;
    this.#pollMs = opts.pollMs ?? 5000;
    this.#log = opts.log ?? ((m) => console.log(new Date().toISOString(), m));
  }

  async createReceivingAddress(draft: { quoteId: string }): Promise<ReceivingAddress> {
    const ref = quoteRef(draft.quoteId);
    const keys = invoiceKeys(this.#seed, ref);
    return {
      address: encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub }),
      viewKeyRef: `invoice:${ref}`,
      isPlaceholder: false,
      ref,
    };
  }

  watchQuote(quote: Quote, onClaimSeen: (claim: ClaimSeenEvent) => Promise<Quote>): void {
    this.#watched.set(quote.id, { quote, onClaimSeen });
  }

  /** Payout-time on-chain re-verification: full scan with the quote's
   *  one-time keys; the exact note (amount/token, commitment when
   *  recorded) must exist. A tampered claim_seen record fails this. */
  async verifyClaim(quote: Quote): Promise<boolean> {
    if (!quote.seiClaim) return false;
    const ref = quote.invoiceRef ?? quoteRef(quote.id);
    const keys = invoiceKeys(this.#seed, ref);
    const notes = await this.#scanner.scan(keys, quote, { full: true });
    return notes.some((n) => n.kind === "note"
      && n.tokenId === ASSET_USDC
      && n.amount === BigInt(quote.amountIn)
      && (!quote.seiClaim!.noteCommitment
        || hex32(n.commitment) === quote.seiClaim!.noteCommitment.toLowerCase()));
  }

  start(): void {
    if (this.#timer || !this.#pollMs) return;
    // Poll once immediately so a claim that landed while we were down is
    // picked up without waiting a full interval.
    this.pollOnce().catch((e) => this.#log(`sei watcher poll failed: ${(e as Error).message}`));
    this.#timer = setInterval(() => {
      this.pollOnce().catch((e) => this.#log(`sei watcher poll failed: ${(e as Error).message}`));
    }, this.#pollMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /**
   * One sync + check of open quotes. Public so tests can drive it.
   * Bounded form (serverless tick): at most maxQuotes scans, and no new
   * scan starts after deadlineMs (epoch ms). Unscanned quotes stay watched
   * for the next tick; seen-marking only happens after the solver acted.
   */
  async pollOnce(opts: { maxQuotes?: number; deadlineMs?: number } = {}): Promise<number> {
    if (this.#polling) return 0;
    this.#polling = true;
    let scanned = 0;
    try {
      for (const [quoteId, watched] of [...this.#watched]) {
        if (opts.maxQuotes !== undefined && scanned >= opts.maxQuotes) break;
        if (opts.deadlineMs !== undefined && Date.now() >= opts.deadlineMs) break;
        const { quote } = watched;
        if (quote.status !== "quoted") {
          this.#watched.delete(quoteId);
          continue;
        }
        let notes: FoundNote[];
        try {
          const ref = quote.invoiceRef ?? quoteRef(quote.id);
          const keys = invoiceKeys(this.#seed, ref);
          notes = await this.#scanner.scan(keys, quote);
        } catch (err) {
          // RPC outage or incomplete event range: retry next poll, never guess.
          scanned += 1;
          this.#log(`sei watcher scan for quote ${quoteId} failed: ${(err as Error).message}`);
          continue;
        }
        scanned += 1;
        const cursor = this.#scanner.cursorBlock?.();
        if (cursor !== null && cursor !== undefined) this.#store.setCursor(cursor.toString());

        // Incoming payments only: ordinary notes (not outgoing link notes
        // we created), non-zero (padding outputs), not already reported.
        const fresh = notes.filter(
          (n) => n.kind === "note" && n.amount > 0n && !this.#store.hasSeen(hex32(n.commitment)),
        );
        if (fresh.length === 0) continue;

        // Prefer an exact match if several notes arrived; otherwise report
        // the first so the solver fails the quote on the mismatch.
        const match =
          fresh.find(
            (n) => n.tokenId === ASSET_USDC && n.amount === BigInt(quote.amountIn),
          ) ?? fresh[0];

        try {
          await watched.onClaimSeen({
            quoteId: quote.id,
            amount: match.amount.toString(),
            tokenId: match.tokenId.toString(),
            noteCommitment: hex32(match.commitment),
            seiTxHash: null,
            source: "sei-watcher",
          });
        } catch (err) {
          // Terminal solver decisions (mismatch, expired) land here; the
          // quote state already reflects them. Log and move on.
          this.#log(`sei watcher claim for quote ${quoteId}: ${(err as Error).message}`);
        }
        // Mark seen only after the solver has acted: if we crash between
        // seeing the note and the solver persisting claim_seen, the next
        // poll re-reports it and the state machine dedupes. Marking first
        // could lose a real claim forever.
        for (const n of fresh) this.#store.markSeen(hex32(n.commitment), hex32(n.nullifier));
        this.#watched.delete(quoteId);
      }
    } finally {
      this.#polling = false;
    }
    return scanned;
  }
}

/**
 * Real scanner: incremental BatinPool event sync via the SDK's
 * PoolEventCache + trial decryption via scanEvents. The event cache holds
 * public chain data only (no keys, no plaintext) and is persisted to
 * cachePath so restarts resume instead of re-reading the whole history;
 * the ledger separately records the cursor block and seen notes. On a cold
 * start it tries the Batin event archive (verified against an on-chain
 * root by the SDK) before falling back to a full RPC read from the deploy
 * block.
 */
export class SdkPoolScanner implements QuoteScanner {
  #rpcUrl: string;
  #cachePath: string | null;
  #cache: PoolEventCache | null = null;
  #lastSyncMs = 0;
  /** Per-quote incremental scan cursor: trial-decrypting every leaf for every
   *  open quote every poll saturated the solver CPU and slowed quotes/health
   *  to seconds. First scan per quote is full (restart-safe); after that only
   *  new leaves are tried. */
  #scannedUpTo = new Map<string, number>();
  #chainChecked = false;

  constructor(opts: { rpcUrl: string; cachePath?: string | null }) {
    this.#rpcUrl = opts.rpcUrl;
    this.#cachePath = opts.cachePath ?? null;
  }

  cursorBlock(): bigint | null {
    return this.#cache ? this.#cache.to : null;
  }

  async #sync(): Promise<PoolEventCache> {
    const client = publicClient(this.#rpcUrl);
    if (!this.#chainChecked) {
      const chainId = await client.getChainId();
      if (chainId !== 1328) {
        throw new Error(`Sei RPC reports chain ${chainId}; solver watcher is Atlantic-2 (1328) only.`);
      }
      this.#chainChecked = true;
    }
    if (!this.#cache) {
      this.#cache = this.#loadCacheFile();
      if (!this.#cache) {
        this.#cache =
          (await PoolEventCache.loadArchive(client).catch(() => null)) ?? new PoolEventCache();
      }
    }
    // Several quotes share one sync; don't hit the RPC per quote.
    if (Date.now() - this.#lastSyncMs < 2000 && this.#lastSyncMs !== 0) return this.#cache;
    await this.#cache.update(client);
    this.#lastSyncMs = Date.now();
    this.#saveCacheFile();
    return this.#cache;
  }

  #loadCacheFile(): PoolEventCache | null {
    if (!this.#cachePath) return null;
    try {
      if (!fs.existsSync(this.#cachePath)) return null;
      const cache = PoolEventCache.fromJSON(fs.readFileSync(this.#cachePath, "utf8"));
      // A cache for another pool is a different anonymity set; ignore it.
      if (cache.pool.toLowerCase() !== DEPLOYMENT.pool.toLowerCase()) return null;
      return cache;
    } catch {
      return null; // corrupt cache = cold start, never guess
    }
  }

  #saveCacheFile(): void {
    if (!this.#cachePath || !this.#cache) return;
    try {
      fs.mkdirSync(path.dirname(this.#cachePath), { recursive: true });
      const tmp = `${this.#cachePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, this.#cache.toJSON());
      fs.renameSync(tmp, this.#cachePath);
    } catch {
      // Cache persistence is an optimisation; the ledger cursor/seen set
      // are the safety state. A failed cache write only costs a resync.
    }
  }

  async scan(keys: AccountKeys, quote?: Quote, opts?: { full?: boolean }): Promise<FoundNote[]> {
    const cache = await this.#sync();
    const leafCount = cache.events.commitments.length;
    const from = quote && !opts?.full ? (this.#scannedUpTo.get(quote.id) ?? 0) : 0;
    if (quote && !opts?.full && from >= leafCount && this.#scannedUpTo.has(quote.id)) return [];
    // Trial decryption is CPU-heavy and synchronous; scan in small chunks and
    // yield between them so quote/health requests stay responsive while the
    // watcher works through open quotes.
    const notes = [];
    for (let start = from; start < leafCount; start += 2) {
      const part = scanEvents({ ...cache.events, deposits: [] }, keys, DEPLOYMENT.chainId, DEPLOYMENT.pool, start, start + 2);
      notes.push(...part.notes);
      if (start + 2 < leafCount) await new Promise((r) => setImmediate(r));
    }
    if (quote) this.#scannedUpTo.set(quote.id, leafCount);
    return notes.map((n) => ({
      tokenId: n.note.tokenId,
      amount: n.note.amount,
      commitment: n.commitment,
      nullifier: n.nullifier,
      spent: n.spent,
      kind: n.kind,
    }));
  }
}

// ---------------------------------------------------------------------------
// Mock watcher for demo mode and tests. Generates clearly labelled
// placeholder addresses and only "sees" a claim when the demo confirm
// endpoint simulates one. It must never be used with real funds.
// ---------------------------------------------------------------------------

export class MockSeiWatcher implements SeiWatcher {
  #callbacks = new Map<string, (claim: ClaimSeenEvent) => Promise<Quote>>();

  async createReceivingAddress(draft: { quoteId: string }): Promise<ReceivingAddress> {
    // Placeholder, NOT a real Batin address. The "demo" marker is deliberate
    // so nobody mistakes it for a claimable address.
    const suffix = randomBytes(24).toString("base64url");
    return {
      address: `batin1demo${suffix}`,
      viewKeyRef: `mock:${draft.quoteId}`,
      isPlaceholder: true,
      ref: null,
    };
  }

  watchQuote(quote: Quote, onClaimSeen: (claim: ClaimSeenEvent) => Promise<Quote>): void {
    this.#callbacks.set(quote.id, onClaimSeen);
  }

  // Demo/test only: simulate the Sei note arriving for a quote.
  async simulateClaim(
    quote: Quote,
    opts: { amount?: string; tokenId?: string } = {},
  ): Promise<void> {
    const onClaimSeen = this.#callbacks.get(quote.id);
    if (!onClaimSeen) throw new Error(`No watcher registered for quote ${quote.id}`);
    await onClaimSeen({
      quoteId: quote.id,
      amount: opts.amount ?? quote.amountIn,
      tokenId: opts.tokenId ?? "USDC",
      noteCommitment: "mock-commitment-" + randomBytes(8).toString("hex"),
      seiTxHash: null,
      source: "demo-simulated",
    });
  }

  stop(): void {
    this.#callbacks.clear();
  }
}
