// Serverless cross-chain quotes core: env planning + the lease/CAS
// orchestration around the solver state machine. No server-only / Blob
// imports here so tests can drive it with an in-memory store and fake
// adapters; serverless-quotes.ts wires the real Blob store and adapters.
//
// Money-safety model (testnet only, unaudited):
// - One writer at a time: quote creation and ticks hold the same lease.
//   Reads hydrate fresh and never write.
// - The ledger is one CAS document. The Solver awaits durable persist
//   before issuing a quote, before the `paying` transition, and at every
//   adapter stage/intent patch and payout broadcast hash. A function
//   killed mid-payout therefore leaves `paying` (+ hash/intent) behind;
//   recovery reconciles or parks — it never blind-repays.
// - Ticks are bounded (budget + max payouts + max watcher scans) and
//   adapters carry short timeouts, so a tick parks/resumes instead of
//   running past the function limit. Drivers: opportunistic tick on
//   quote reads, a rate-limited nudge, and a daily cron backstop.
import { Solver, publicQuote } from "../../../../packages/solver/src/solver.ts";
import { Ledger } from "../../../../packages/solver/src/ledger.ts";
import { loadConfig, type SolverConfig } from "../../../../packages/solver/src/config.ts";
import { SolverError } from "../../../../packages/solver/src/errors.ts";
import type {
  LedgerData, Quote, QuoteMode, SeiWatcher,
} from "../../../../packages/solver/src/types.ts";
import {
  resolveRoleKey, duplicateRoleProblems, isProductionEnv, keyRolesHealth,
  seedSeparationHealth, type KeyRolesHealth,
} from "./key-separation-core.ts";

export { SolverError, publicQuote };
export type { Quote, QuoteMode, SolverConfig };

// ---------------------------------------------------------------- env plan

export type QuoteModeName = QuoteMode;

export interface ModeGate {
  enabled: boolean;
  /** Why the mode is off (env names only, never values), or null when on. */
  reason: string | null;
}

export interface QuotesEnvPlan {
  /** Env handed to the solver's loadConfig (BATIN_SOLVER_* translated). */
  configEnv: Record<string, string | undefined>;
  /** Core env still missing before serverless quotes can run at all. */
  coreMissing: string[];
  configured: boolean;
  modes: Record<QuoteModeName, ModeGate>;
  /** Chains with INVENTORY_<chainId> set (public payout enablement). */
  inventoryChains: number[];
  /** Public role addresses + separation problems (health). */
  keyRoles: KeyRolesHealth;
}

const ROLE_ENV: Record<string, [string, string]> = {
  // role -> [BATIN_SOLVER_* name, solver config name]
  payout: ["BATIN_SOLVER_PAYOUT_KEY", "SOLVER_PAYOUT_PRIVATE_KEY"],
  cctp: ["BATIN_SOLVER_CCTP_KEY", "SOLVER_CCTP_PRIVATE_KEY"],
  asp: ["BATIN_SOLVER_ASP_KEY", "SOLVER_ASP_PRIVATE_KEY"],
  relay: ["BATIN_SOLVER_RELAY_KEY", "SOLVER_RELAY_PRIVATE_KEY"],
  inventory: ["BATIN_SOLVER_INVENTORY_KEY", "SOLVER_INVENTORY_PRIVATE_KEY"],
};

const PASSTHROUGH = [
  "FEE_BPS", "FEE_MIN_USDC", "MIN_CLAIM_USDC", "MAX_CLAIM_USDC",
  "QUOTE_TTL_SECONDS", "RATE_LIMIT_PER_MINUTE", "SEI_RPC_URL",
  "MAX_ACTIVE_QUOTES_PER_CLIENT", "MAX_ACTIVE_QUOTES_GLOBAL", "MAX_RESERVED_PER_CLIENT_USDC",
  "QUOTE_CREATION_WINDOW_SECONDS", "QUOTE_CREATION_BUDGET_GLOBAL", "QUOTE_CREATION_BUDGET_PER_CLIENT",
  "TERMINAL_QUOTE_RETENTION_SECONDS", "MAX_TERMINAL_QUOTES",
  "PRIVATE_BASE", "PRIVATE_STELLAR", "PRIVATE_ELYSIUM", "PRIVATE_BNB", "PRIVATE_CELO",
  "CCTP_WRAPPER_ADDRESS", "CCTP_FEE_CAP_USDC", "IRIS_URL", "SPONSOR_URL", "RELAYER_URL",
  "ELYSIUM_RPC_URL", "BNB_RPC_URL", "CELO_RPC_URL",
  "STELLAR_RPC_URL", "STELLAR_HORIZON_URL", "STELLAR_POOL_ID", "STELLAR_FORWARDER_ID",
  "STELLAR_RELAYER_SECRET", "STELLAR_ASP_SECRET",
  "STELLAR_SERVICE_FEE_USDC", "STELLAR_MIN_CLAIM_USDC", "STELLAR_MAX_CLAIM_USDC",
  "SOLVER_REQUIRE_SPLIT_KEYS", "SOLVER_RESCUE_ADDRESS", "SOLVER_EVM_PRIVATE_KEY",
];

const on = (v: string | undefined) => v === "1" || v?.toLowerCase() === "true";

/**
 * Translate deployment env into solver config env and decide, honestly,
 * which quote modes can run serverless. Core needs: HMAC secret, solver
 * seed, payout role key (or legacy single key), and the durable state
 * store. Private modes additionally need their PRIVATE_* flag plus the
 * role keys their adapter signs with; anything missing gates the mode
 * off with the reason, never a silent fallback to another key/mode.
 */
export function planQuotesEnv(
  env: Record<string, string | undefined>,
  opts: { stateConfigured: boolean },
): QuotesEnvPlan {
  const configEnv: Record<string, string | undefined> = {};
  for (const name of PASSTHROUGH) if (env[name]) configEnv[name] = env[name];
  for (const name of Object.keys(env)) {
    if (/^(INVENTORY|RPC)_\d+$/.test(name) && env[name]) configEnv[name] = env[name];
  }
  configEnv.SOLVER_HMAC_SECRET = env.SOLVER_HMAC_SECRET || env.BATIN_SOLVER_HMAC_SECRET || undefined;
  configEnv.SOLVER_SEED_HEX = env.BATIN_SOLVER_SEED_HEX || env.SOLVER_SEED_HEX || undefined;
  const roleKey: Record<string, boolean> = {};
  for (const [role, [batinName, solverName]] of Object.entries(ROLE_ENV)) {
    const value = env[batinName] || env[solverName] || undefined;
    if (value) configEnv[solverName] = value;
    roleKey[role] = Boolean(value);
  }
  // Serverless quotes are never demo/mock: real watcher, real payout
  // adapter, no worker timer (ticks drive everything).
  configEnv.DEMO_MODE = undefined;
  configEnv.PAYOUT_MODE = "evm";
  configEnv.SEI_WATCHER = "sdk";
  configEnv.WORKER_INTERVAL_MS = "0";
  configEnv.SOLVER_SEED_FILE = undefined;

  const production = isProductionEnv(env);
  // Production fail-closed (audit H2): legacy shared key satisfies no
  // role, duplicate role addresses disable quotes, seed reuse disables
  // quotes. Outside production the migration fallback is unchanged.
  const legacy = Boolean(env.SOLVER_EVM_PRIVATE_KEY) && !production;
  if (production) {
    configEnv.SOLVER_EVM_PRIVATE_KEY = undefined;
    configEnv.SOLVER_REQUIRE_SPLIT_KEYS = "1";
    configEnv.BATIN_ENV = "production";
    // Custody/prover seeds pass through for separation checking in the
    // solver config; quotes themselves only load the quote seed.
    configEnv.SOLVER_CUSTODY_SEED_HEX =
      env.BATIN_SOLVER_CUSTODY_SEED_HEX || env.SOLVER_CUSTODY_SEED_HEX || undefined;
    configEnv.SOLVER_PROVER_SEED_HEX =
      env.BATIN_SOLVER_PROVER_SEED_HEX || env.SOLVER_PROVER_SEED_HEX || undefined;
    configEnv.SOLVER_CUSTODY_SEED_LEGACY_HEX =
      env.BATIN_SOLVER_CUSTODY_SEED_LEGACY_HEX || env.SOLVER_CUSTODY_SEED_LEGACY_HEX || undefined;
  }
  const resolvedRoles: Record<string, ReturnType<typeof resolveRoleKey>> = {};
  for (const [role, [batinName, solverName]] of Object.entries(ROLE_ENV)) {
    resolvedRoles[role] = resolveRoleKey(env, [batinName, solverName], []);
  }
  resolvedRoles.sweeper = resolveRoleKey(
    env, ["BATIN_SOLVER_SWEEPER_KEY", "SOLVER_SWEEPER_PRIVATE_KEY"], []);
  const duplicateProblems = production ? duplicateRoleProblems(resolvedRoles) : [];
  const seedProblems = production
    ? seedSeparationHealth(env).problems.filter((p) => p.includes("equals"))
    : [];
  const coreMissing: string[] = [];
  if (!configEnv.SOLVER_HMAC_SECRET) coreMissing.push("SOLVER_HMAC_SECRET");
  if (!configEnv.SOLVER_SEED_HEX) coreMissing.push("BATIN_SOLVER_SEED_HEX");
  if (!roleKey.payout && !legacy) coreMissing.push("BATIN_SOLVER_PAYOUT_KEY");
  for (const p of duplicateProblems) coreMissing.push(`split keys: ${p.problem}`);
  for (const p of seedProblems) coreMissing.push(`seed separation: ${p}`);
  if (!opts.stateConfigured) {
    coreMissing.push("BATIN_SOLVER_STATE_BLOB_TOKEN (or BATIN_BACKUP_BLOB_TOKEN / BLOB_READ_WRITE_TOKEN)");
  }
  const configured = coreMissing.length === 0;

  const gate = (flag: string, needs: [boolean, string][]): ModeGate => {
    if (!configured) return { enabled: false, reason: `serverless quotes not configured (missing ${coreMissing.join(", ")})` };
    if (!on(env[flag])) return { enabled: false, reason: `${flag} is not set` };
    const missing = needs.filter(([ok]) => !ok).map(([, name]) => name);
    if (missing.length) return { enabled: false, reason: `missing ${missing.join(", ")}` };
    return { enabled: true, reason: null };
  };
  const cctp: [boolean, string] = [roleKey.cctp || legacy, "BATIN_SOLVER_CCTP_KEY"];
  const inventory: [boolean, string] = [roleKey.inventory || legacy, "BATIN_SOLVER_INVENTORY_KEY"];
  const asp: [boolean, string] = [roleKey.asp || legacy, "BATIN_SOLVER_ASP_KEY"];

  const inventoryChains = Object.keys(configEnv)
    .filter((n) => /^INVENTORY_\d+$/.test(n))
    .map((n) => Number(n.slice("INVENTORY_".length)))
    .sort((a, b) => a - b);

  return {
    configEnv,
    coreMissing,
    configured,
    inventoryChains,
    keyRoles: keyRolesHealth(env),
    modes: {
      public: configured
        ? { enabled: true, reason: null }
        : { enabled: false, reason: `serverless quotes not configured (missing ${coreMissing.join(", ")})` },
      "private-base": gate("PRIVATE_BASE", [cctp]),
      "private-stellar": gate("PRIVATE_STELLAR", [
        cctp,
        [Boolean(env.STELLAR_RELAYER_SECRET), "STELLAR_RELAYER_SECRET"],
        [Boolean(env.STELLAR_ASP_SECRET), "STELLAR_ASP_SECRET"],
      ]),
      "private-elysium": gate("PRIVATE_ELYSIUM", [inventory, asp]),
      "private-bnb": gate("PRIVATE_BNB", [inventory, asp]),
      "private-celo": gate("PRIVATE_CELO", [inventory, asp]),
    },
  };
}

export function loadQuotesConfig(plan: QuotesEnvPlan): SolverConfig {
  return loadConfig(plan.configEnv);
}

// ------------------------------------------------------------------- store

export interface LeaseHandle { owner: string; fence: number; expiresAt: number }
export interface QuotesStateStore {
  read(): Promise<{ data: LedgerData; etag: string } | null>;
  /** CAS write. etag undefined = create-only. Throws on conflict. */
  write(data: LedgerData, etag?: string): Promise<string>;
  acquireLease(ttlMs: number): Promise<string | LeaseHandle | null>;
  releaseLease(owner: string, fence?: number): Promise<void>;
  renewLease?(owner: string, fence: number, ttlMs: number): Promise<boolean>;
  assertLease?(owner: string, fence: number): Promise<boolean>;
}

export interface QuotesRuntime {
  solver: Solver;
  watcher: SeiWatcher & {
    pollOnce?: (opts: { maxQuotes?: number; deadlineMs?: number }) => Promise<number>;
  };
}

export interface TickSummary {
  ran: boolean;
  reason: string | null;
  source: string;
  scanned: number;
  processed: number;
  expired: number;
  claimSeen: number;
  paid: number;
  parked: number;
  remaining: { quoted: number; claimSeen: number; paying: number };
  durationMs: number;
  error: string | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function isConflict(err: unknown): boolean {
  const e = err as Error | null;
  return Boolean(e && (e.name === "StateConflictError" || /changed concurrently/.test(e.message ?? "")));
}

export interface CreateQuoteInput {
  chainId: number;
  destinationAddress?: string;
  amount: string;
  assetId?: number;
  mode?: QuoteMode;
  batinAddress?: string;
  idempotencyKey?: string | null;
  clientKey?: string | null;
}

export class QuotesService {
  #store: QuotesStateStore;
  #config: SolverConfig;
  #makeRuntime: (ledger: Ledger) => QuotesRuntime;
  #leaseTtlMs: number;
  lastTick: TickSummary | null = null;

  constructor(deps: {
    store: QuotesStateStore;
    config: SolverConfig;
    makeRuntime: (ledger: Ledger) => QuotesRuntime;
    leaseTtlMs?: number;
  }) {
    this.#store = deps.store;
    this.#config = deps.config;
    this.#makeRuntime = deps.makeRuntime;
    // Lease is renewed while held and fenced on every persist (H1);
    // TTL only bounds how long a killed holder blocks takeover.
    this.#leaseTtlMs = deps.leaseTtlMs ?? 30_000;
  }

  async #hydrate(
    readOnly = false, guard?: () => Promise<void>,
  ): Promise<{ ledger: Ledger; runtime: QuotesRuntime }> {
    const doc = await this.#store.read();
    let etag = doc?.etag;
    const ledger = new Ledger("serverless://quotes-ledger", this.#config.inventory, {
      data: doc?.data ?? null,
      readOnly,
      persist: async (snapshot) => {
        // Fencing check on EVERY durable write: intent/paying/hash
        // persists gate the next money step, so a lost lease stops the
        // holder before it can send again (H1).
        if (guard) await guard();
        etag = await this.#store.write(snapshot, etag);
      },
    });
    return { ledger, runtime: this.#makeRuntime(ledger) };
  }

  async #acquire(waitMs: number): Promise<LeaseHandle | null> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const got = await this.#store.acquireLease(this.#leaseTtlMs);
      if (got) {
        return typeof got === "string"
          ? { owner: got, fence: 0, expiresAt: Date.now() + this.#leaseTtlMs } : got;
      }
      if (Date.now() >= deadline) return null;
      await sleep(250);
    }
  }

  /** Run fn under a renewed, fenced lease. Renewal failure marks the
   *  lease lost; the guard then throws before the next persist/money
   *  step. Returns fn's result; always releases. */
  async #withLease<T>(lease: LeaseHandle, fn: (guard: () => Promise<void>) => Promise<T>): Promise<T> {
    let lost = false;
    const renewMs = Math.max(1_000, Math.floor(this.#leaseTtlMs / 3));
    const timer = this.#store.renewLease ? setInterval(() => {
      this.#store.renewLease!(lease.owner, lease.fence, this.#leaseTtlMs)
        .then((ok) => { if (!ok) lost = true; })
        .catch(() => { lost = true; });
    }, renewMs) : null;
    timer?.unref?.();
    const guard = async () => {
      if (lost) throw new SolverError("LEASE_LOST", "Solver writer lease lost; stopping before the next money step.", 503);
      if (this.#store.assertLease
        && !(await this.#store.assertLease(lease.owner, lease.fence))) {
        lost = true;
        throw new SolverError("LEASE_LOST", "Solver writer lease lost (fence moved on); stopping before the next money step.", 503);
      }
    };
    try {
      return await fn(guard);
    } finally {
      if (timer) clearInterval(timer);
      await this.#store.releaseLease(lease.owner, lease.fence).catch(() => {});
    }
  }

  /**
   * Create a quote under the writer lease. Waits briefly for a running
   * tick; a CAS conflict before issuance retries on fresh state (the
   * quote was never returned, so nobody can have claimed into it yet).
   * Idempotency-Key replay is handled by the Solver state machine.
   */
  async createQuote(input: CreateQuoteInput, opts: { waitMs?: number } = {}): Promise<Quote> {
    // Validate BEFORE the lease (H3): bad requests never starve ticks.
    const pre = await this.#hydrate(true);
    pre.runtime.solver.validateQuoteInput(input);
    const lease = await this.#acquire(opts.waitMs ?? 25_000);
    if (!lease) {
      throw new SolverError(
        "QUOTES_BUSY",
        "The solver is busy settling another claim. Retry in a few seconds (same Idempotency-Key is safe).",
        503,
      );
    }
    return this.#withLease(lease, async (guard) => {
      for (let attempt = 0; ; attempt++) {
        try {
          const { ledger, runtime } = await this.#hydrate(false, guard);
          const quote = await runtime.solver.createQuote(input);
          await ledger.persist();
          return quote;
        } catch (err) {
          if (isConflict(err) && attempt < 2) continue;
          throw err;
        }
      }
    });
  }

  /** Read one quote. With tickBudgetMs, first drives a bounded tick so a
   *  polling receiver sees claim detection / payout progress; if another
   *  tick holds the lease, returns current state immediately. */
  async getQuote(id: string, opts: { tickBudgetMs?: number } = {}): Promise<Quote | null> {
    const first = await this.#hydrate(true);
    const quote = first.runtime.solver.getQuote(id);
    if (!quote) return null;
    const terminal = quote.status === "paid" || quote.status === "failed" || quote.status === "expired";
    if (terminal || !opts.tickBudgetMs) return quote;
    await this.tick({ budgetMs: opts.tickBudgetMs, maxPayouts: 2, source: "quote-read" })
      .catch(() => null);
    const fresh = await this.#hydrate(true);
    return fresh.runtime.solver.getQuote(id) ?? quote;
  }

  async listChains(): Promise<Record<string, unknown>> {
    const { runtime } = await this.#hydrate(true);
    const s = runtime.solver;
    return {
      chains: s.listChains(),
      stellar: s.privateStellarAdapter?.info?.() ?? null,
      elysium: s.privateElysiumAdapter?.info?.() ?? null,
      bnb: s.privateBnbAdapter?.info?.() ?? null,
      celo: s.privateCeloAdapter?.info?.() ?? null,
    };
  }

  /**
   * One bounded payout-worker tick: reconcile/resume `paying`, pay due
   * claim_seen quotes, poll the Sei watcher once for quoted claims, pay
   * newly-seen claims — all inside the budget, under the writer lease.
   * Ambiguous payouts park in `paying` (existing state machine); a later
   * tick reconciles by tx hash / stage state, never by re-paying.
   */
  async tick(opts: {
    budgetMs?: number;
    maxPayouts?: number;
    maxScans?: number;
    waitMs?: number;
    source?: string;
  } = {}): Promise<TickSummary> {
    const started = Date.now();
    const budgetMs = Math.min(opts.budgetMs ?? 40_000, 50_000);
    const deadline = started + budgetMs;
    const maxPayouts = opts.maxPayouts ?? 3;
    const summary: TickSummary = {
      ran: false, reason: null, source: opts.source ?? "tick",
      scanned: 0, processed: 0, expired: 0, claimSeen: 0, paid: 0, parked: 0,
      remaining: { quoted: 0, claimSeen: 0, paying: 0 },
      durationMs: 0, error: null,
    };
    const lease = await this.#acquire(opts.waitMs ?? 0);
    if (!lease) {
      summary.reason = "lease-busy";
      summary.durationMs = Date.now() - started;
      return summary;
    }
    try {
      await this.#withLease(lease, async (guard) => {
      const { ledger, runtime } = await this.#hydrate(false, guard);
      const solver = runtime.solver;
      const before = countByStatus(ledger.data);
      // Reconcile paying + register quoted watchers; payouts are driven
      // explicitly below so the budget bound holds.
      await solver.recover({ process: false });
      // Due payouts first (half the budget), then watcher poll, then any
      // claims the poll just saw, with whatever budget remains.
      let processed = await solver.processPending({
        maxQuotes: maxPayouts,
        deadlineMs: started + budgetMs / 2,
      });
      if (Date.now() < deadline && runtime.watcher.pollOnce) {
        summary.scanned = await runtime.watcher.pollOnce({
          maxQuotes: opts.maxScans ?? 20,
          deadlineMs: started + (budgetMs * 3) / 4,
        });
        await ledger.persist();
      }
      if (processed < maxPayouts && Date.now() < deadline) {
        processed += await solver.processPending({
          maxQuotes: maxPayouts - processed,
          deadlineMs: deadline,
        });
      }
      solver.sweepExpired();
      await ledger.persist();
      const after = countByStatus(ledger.data);
      summary.ran = true;
      summary.processed = processed;
      summary.expired = Math.max(0, after.expired - before.expired);
      summary.claimSeen = Math.max(0, (after.claim_seen + after.paying + after.paid)
        - (before.claim_seen + before.paying + before.paid));
      summary.paid = Math.max(0, after.paid - before.paid);
      summary.parked = Object.values(ledger.data.quotes)
        .filter((q) => q.status === "paying" && q.needsReconciliation).length;
      summary.remaining = {
        quoted: after.quoted, claimSeen: after.claim_seen, paying: after.paying,
      };
      });
    } catch (err) {
      summary.error = isConflict(err)
        ? "state-conflict: another writer won; tick aborted without acting on stale state"
        : String((err as Error)?.message ?? err).slice(0, 300);
      summary.reason = isConflict(err) ? "state-conflict" : "error";
    } finally {
      summary.durationMs = Date.now() - started;
      if (summary.ran || summary.error) this.lastTick = summary;
    }
    return summary;
  }
}

function countByStatus(data: LedgerData): Record<Quote["status"], number> {
  const counts: Record<Quote["status"], number> = {
    quoted: 0, claim_seen: 0, paying: 0, paid: 0, failed: 0, expired: 0,
  };
  for (const q of Object.values(data.quotes)) counts[q.status] += 1;
  return counts;
}
