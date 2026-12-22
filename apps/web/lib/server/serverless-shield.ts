// Zero-cost serverless shield-address watcher/sweep: registration, the
// sweep tick and receipts run inside Vercel functions with durable state
// (solver-state.ts), so no solver process/tunnel is needed for
// shield addresses. Same ShieldAddresses class the solver process uses,
// hydrated state -> /tmp for one bounded operation and persisted back
// with CAS + three-way merge (serverless-shield-core.ts explains why a
// wrapper, not an async-store refactor).
//
// Scheduling (Vercel Hobby cron is daily-only): the daily cron route is
// only a backstop. Real latency comes from (a) an opportunistic bounded
// tick after API requests (relay/health/shield/checkout, via after()),
// and (b) a rate-limited public nudge (POST /api/solver/shield-tick)
// the app can call after showing a shield address. A CAS lease makes
// ticks single-writer; a CAS claim throttles tick frequency globally.
// Every money step re-checks on-chain balance/state before acting, so
// an overlapped or repeated tick cannot double-sweep: a drained escrow
// reads below the minimum next cycle.
//
// Env (names only, never logged):
//   BATIN_SOLVER_SWEEPER_KEY   sweeper role key. Production fail-closed
//                              (audit H2): no relay/legacy fallback, and
//                              sweeper address must differ from relay/ASP.
//                              Non-production fallback: relay key, then
//                              SOLVER_SWEEPER_PRIVATE_KEY / legacy.
//   BATIN_SOLVER_CUSTODY_SEED_HEX  custody seed: Sei/Stellar shield
//                              operator derivation. Production requires
//                              it, distinct from quote + prover seeds.
//   BATIN_SOLVER_PROVER_SEED_HEX   prover seed: shield proving wallet.
//   BATIN_SOLVER_CUSTODY_SEED_LEGACY_HEX  previous custody seed,
//                              sweep-only during rotation.
//   BATIN_SOLVER_SEED_HEX      quote seed (fallback SOLVER_SEED_HEX);
//                              non-production custody/prover fallback.
//   STELLAR_ASP_SECRET         optional; without it Stellar shield
//                              addresses report unavailable
//   SOLVER_RECEIPTS_SECRET     required in production (checkout paid
//                              detection reads receipts server-to-server)
//   ESCROW_REGISTRY_JSON       optional per-chain escrow override
//   *_RPC_URL                  optional per-chain RPC overrides
//   state store env            see solver-state.ts
// Unconfigured -> every entry point returns null and the solver proxy
// route keeps its previous behaviour (SOLVER_URL proxy or 404).
import "server-only";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as StellarSdk from "@stellar/stellar-sdk";
import { ShieldAddresses, parseEscrowRegistry } from "../../../../packages/solver/src/shieldAddress.ts";
import { ShieldRequester } from "../../../../packages/solver/src/shieldRequest.ts";
import { SolverError } from "../../../../packages/solver/src/errors.ts";
import { serverlessRelay } from "./serverless-relay.ts";
import {
  readState, mutateState, acquireLeaseFenced, renewLease, assertLease,
  releaseLease, solverStateConfigured,
} from "./solver-state.ts";
import {
  emptyShieldState, emptyShieldMeta, normalizeShieldState, mergeShieldState, shieldStateEqual,
  parseHexKey, parseSeedHex, secretEqual, tickDue, type ShieldStateDoc,
} from "./serverless-shield-core.ts";
import {
  resolveRoleKey, duplicateRoleProblems, isProductionEnv, seedSeparationHealth,
} from "./key-separation-core.ts";

export { SolverError, secretEqual };

const STATE_NAME = "shield-addresses";
const TICK_NAME = "shield-tick";
const LEASE_NAME = "shield";

interface ShieldConfig {
  sweeperKey: `0x${string}`;
  /** Custody seed (Sei/Stellar operator derivation). */
  seed: Uint8Array;
  legacyCustodySeed: Uint8Array | null;
  /** Prover seed (shield proving wallet). */
  proverSeed: Uint8Array;
  stellarAsp: unknown | null;
  escrowRegistry: ReturnType<typeof parseEscrowRegistry>;
  rpcs: Record<string, string>;
}

function config(): ShieldConfig | null {
  const production = isProductionEnv(process.env);
  const sweeper = resolveRoleKey(
    process.env,
    ["BATIN_SOLVER_SWEEPER_KEY", "SOLVER_SWEEPER_PRIVATE_KEY"],
    ["BATIN_SOLVER_RELAY_KEY", "SOLVER_EVM_PRIVATE_KEY"],
  );
  const sweeperKey = sweeper.key;
  const quoteSeed = parseSeedHex(process.env.BATIN_SOLVER_SEED_HEX)
    ?? parseSeedHex(process.env.SOLVER_SEED_HEX);
  const custodySeed = parseSeedHex(process.env.BATIN_SOLVER_CUSTODY_SEED_HEX)
    ?? parseSeedHex(process.env.SOLVER_CUSTODY_SEED_HEX);
  const proverSeedEnv = parseSeedHex(process.env.BATIN_SOLVER_PROVER_SEED_HEX)
    ?? parseSeedHex(process.env.SOLVER_PROVER_SEED_HEX);
  const legacyCustodySeed = parseSeedHex(process.env.BATIN_SOLVER_CUSTODY_SEED_LEGACY_HEX)
    ?? parseSeedHex(process.env.SOLVER_CUSTODY_SEED_LEGACY_HEX);
  if (production) {
    // Fail closed: own sweeper key distinct from relay/ASP, separate
    // custody + prover seeds distinct from quote seed and each other.
    const relay = resolveRoleKey(process.env,
      ["BATIN_SOLVER_RELAY_KEY", "SOLVER_RELAY_PRIVATE_KEY", "SOLVER_RELAY_KEY"], []);
    const asp = resolveRoleKey(process.env,
      ["BATIN_SOLVER_ASP_KEY", "SOLVER_ASP_PRIVATE_KEY", "SOLVER_ASP_KEY"], []);
    const problems = duplicateRoleProblems({ sweeper, relay, asp });
    if (!sweeperKey || problems.length > 0) {
      console.error(`serverless shield disabled (production key separation): ${
        problems[0]?.problem ?? "sweeper role has no own key (legacy/relay fallback refused)"}`);
      return null;
    }
    const seedHealth = seedSeparationHealth(process.env);
    if (!custodySeed || !proverSeedEnv || seedHealth.problems.length > 0) {
      console.error(`serverless shield disabled (production seed separation): ${
        seedHealth.problems[0] ?? "custody/prover seed missing"}`);
      return null;
    }
  }
  const seed = custodySeed ?? quoteSeed;
  const proverSeed = proverSeedEnv ?? quoteSeed ?? seed;
  if (!sweeperKey || !seed || !proverSeed || !solverStateConfigured()) return null;
  // Receipts are how checkout detects payment; in production refuse to
  // run half-configured (watcher sweeping, detection silently off).
  if (production && !process.env.SOLVER_RECEIPTS_SECRET?.trim()) return null;
  let stellarAsp: unknown | null = null;
  const stellarSecret = process.env.STELLAR_ASP_SECRET?.trim();
  if (stellarSecret) {
    try { stellarAsp = StellarSdk.Keypair.fromSecret(stellarSecret); }
    catch { console.error("serverless shield: STELLAR_ASP_SECRET is not a valid Stellar secret; Stellar shield addresses unavailable"); }
  }
  let escrowRegistry;
  try { escrowRegistry = parseEscrowRegistry(process.env.ESCROW_REGISTRY_JSON || null); }
  catch (e) { console.error("serverless shield: bad ESCROW_REGISTRY_JSON:", (e as Error).message); return null; }
  const rpc = (name: string, fallback: string) => process.env[name]?.trim() || fallback;
  return {
    sweeperKey, seed, legacyCustodySeed, proverSeed, stellarAsp, escrowRegistry,
    rpcs: {
      sei: rpc("SEI_RPC_URL", "https://evm-rpc-testnet.sei-apis.com"),
      base: rpc("BASE_SEPOLIA_RPC_URL", "https://base-sepolia-rpc.publicnode.com"),
      elysium: rpc("ELYSIUM_RPC_URL", "https://testnet-rpc.elysium.kinetiq.xyz"),
      bnb: rpc("BNB_RPC_URL", "https://bsc-testnet-rpc.publicnode.com"),
      celo: rpc("CELO_RPC_URL", "https://forno.celo-sepolia.celo-testnet.org"),
      robinhood: rpc("ROBINHOOD_RPC_URL", "https://rpc.testnet.chain.robinhood.com"),
    },
  };
}

export const shieldServerlessConfigured = (): boolean => config() !== null;

/** Booleans only — safe for the public health route. */
export function shieldServerlessStatus() {
  const c = config();
  return {
    shieldAddressAvailable: Boolean(c),
    shieldStellarAvailable: Boolean(c?.stellarAsp),
    shieldReceiptsAvailable: Boolean(c),
    seedSeparation: seedSeparationHealth(process.env),
  };
}

// --- lazy circuit prover -------------------------------------------------
// Circuit artifacts are served by this deployment (prepare-assets,
// hash-pinned). Fetch + verify + cache in /tmp on first prove, like the
// x402 seller; registration/receipts never pay this cost. Depth-20 and
// depth-27 sets are never mixed (ShieldRequester picks per pool depth).
const CIRCUITS = {
  depth20: {
    wasm: { path: "/circuit/joinsplit-e6b020ae70bc.wasm", sha256: "e6b020ae70bc3a12c5ec70653ef1f08f43b9d441d263fd39203d75d3c8770ee4" },
    zkey: { path: "/circuit/joinsplit-a1a6e0bc0bea.zkey", sha256: "a1a6e0bc0bea479075095c831d6eb08c01f0f7477ca14a2e0df55c1448f74d4a" },
  },
  depth27: {
    wasm: { path: "/circuit/depth27.wasm", sha256: "7c26260c970cf3f33cfdf66965ce172d0741ac68d779d6d24a8af7df1e387618" },
    zkey: { path: "/circuit/depth27.zkey", sha256: "150be03d53c9420ad632aaf8bf251d7bfc8f9b68bf6e72329d88ea8660a7faab" },
  },
} as const;

async function circuitFile(origin: string, f: { path: string; sha256: string }): Promise<string> {
  const p = path.join(os.tmpdir(), `batin-${f.sha256.slice(0, 12)}${path.extname(f.path)}`);
  if (fs.existsSync(p)) return p;
  const r = await fetch(origin + f.path, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`circuit ${f.path}: HTTP ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (createHash("sha256").update(b).digest("hex") !== f.sha256) throw new Error(`circuit ${f.path}: hash mismatch`);
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, b);
  fs.renameSync(tmp, p);
  return p;
}

function lazyProver(origin: string, depth: "depth20" | "depth27") {
  let ready: Promise<(input: Record<string, unknown>) => Promise<unknown>> | null = null;
  return (input: Record<string, unknown>) => {
    ready ??= (async () => {
      const [wasm, zkey] = await Promise.all([
        circuitFile(origin, CIRCUITS[depth].wasm),
        circuitFile(origin, CIRCUITS[depth].zkey),
      ]);
      const snarkjs: any = await import("snarkjs");
      return (i: Record<string, unknown>) => snarkjs.groth16.fullProve(i, wasm, zkey);
    })();
    return ready.then((prove) => prove(input));
  };
}

// --- hydrate / persist ---------------------------------------------------

interface Hydrated {
  svc: ShieldAddresses;
  dir: string;
  /** Persist latest snapshot if dirty; safe to call repeatedly. */
  flush: () => Promise<void>;
  cleanup: () => void;
}

async function hydrate(cfg: ShieldConfig, origin: string): Promise<Hydrated> {
  const stored = await readState<ShieldStateDoc>(STATE_NAME);
  let base = normalizeShieldState(stored?.data);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "batin-shield-"));
  const file = path.join(dir, "shield-addresses.json");
  fs.writeFileSync(file, JSON.stringify(base.entries), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "shield-pending-approvals.json"), JSON.stringify(base.pending), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "shield-receipts.json"), JSON.stringify(base.receipts), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "shield-meta.json"), JSON.stringify(base.meta ?? emptyShieldMeta()), { mode: 0o600 });

  const snapshot = (): ShieldStateDoc => normalizeShieldState({
    entries: JSON.parse(fs.readFileSync(file, "utf8")),
    pending: JSON.parse(fs.readFileSync(path.join(dir, "shield-pending-approvals.json"), "utf8")),
    receipts: JSON.parse(fs.readFileSync(path.join(dir, "shield-receipts.json"), "utf8")),
    meta: JSON.parse(fs.readFileSync(path.join(dir, "shield-meta.json"), "utf8")),
  });

  // Incremental persist: ShieldAddresses notifies after every file
  // write; coalesce to the latest snapshot behind one CAS chain so a
  // function killed mid-sweep has already stored earlier receipts /
  // pending entries. Errors surface on flush(), never inside the sweep.
  let dirty = false;
  let chain: Promise<void> = Promise.resolve();
  let lastError: unknown = null;
  const schedule = () => {
    dirty = true;
    chain = chain.then(async () => {
      if (!dirty) return;
      dirty = false;
      const local = snapshot();
      if (shieldStateEqual(local, base)) return;
      const merged = await mutateState<ShieldStateDoc>(STATE_NAME, emptyShieldState, (cur) => {
        const next = mergeShieldState(cur, base, local);
        return shieldStateEqual(next, normalizeShieldState(cur)) ? null : next;
      });
      base = normalizeShieldState(merged);
    }).catch((e) => { lastError = e; dirty = true; });
  };
  const flush = async () => {
    schedule();
    await chain;
    if (dirty) { // one retry after a transient CAS/store failure
      lastError = null;
      schedule();
      await chain;
    }
    if (lastError) throw lastError;
  };

  const prover = new ShieldRequester({
    seed: cfg.proverSeed,
    prover: lazyProver(origin, "depth20") as never,
    baseProver: lazyProver(origin, "depth27") as never,
    rpcs: cfg.rpcs,
  });
  const svc = new ShieldAddresses({
    file,
    evmPrivateKey: cfg.sweeperKey as never,
    seed: cfg.seed,
    legacyCustodySeed: cfg.legacyCustodySeed,
    proverSeed: cfg.proverSeed,
    prover,
    groth16: lazyProver(origin, "depth20") as never,
    stellarAsp: cfg.stellarAsp as never,
    escrowRegistry: cfg.escrowRegistry,
    rpcs: { robinhood: cfg.rpcs.robinhood },
    onStateChange: schedule,
    // Sweep intent durable before the sweep tx (H5 fencing/intent).
    onSweepIntent: async () => { await flush(); },
    approve: async (chainName, id, commitments) => {
      if (chainName === "sei") {
        // Same gate as the solver used, but this deployment's own ASP
        // route instead of a hard-coded production origin.
        const r = await fetch(`${origin}/api/asp/v1/approve`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: id.toString(), commitments }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!r.ok) throw new Error(`sei ASP approve ${r.status}: ${(await r.text()).slice(0, 200)}`);
        return;
      }
      const relay = serverlessRelay(`${chainName}-relay`);
      // No relay wired = approval cannot land; throw so the pending
      // entry persists and retries instead of looking approved.
      if (!relay) throw new Error(`no serverless relay for ${chainName}; ASP approval queued`);
      await relay.approveDeposit(id.toString(), commitments);
    },
  });
  return {
    svc, dir, flush,
    cleanup: () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} },
  };
}

// --- public operations ---------------------------------------------------
// Each returns null when unconfigured so routes fall back to the solver
// proxy unchanged.

export async function registerShieldAddress(body: unknown, origin: string) {
  const cfg = config();
  if (!cfg) return null;
  // Lease serialises registration-budget spends against sweep ticks.
  const lease = await acquireLeaseFenced(LEASE_NAME, 30_000);
  if (!lease) throw new SolverError("SHIELD_BUSY", "Shield registry is busy. Retry in a few seconds.", 503);
  const h = await hydrate(cfg, origin);
  try {
    const out = await h.svc.register(body);
    if (!(await assertLease(LEASE_NAME, lease.owner, lease.fence))) {
      throw new SolverError("LEASE_LOST", "Shield registry lease lost; retry registration.", 503);
    }
    await h.flush(); // not durable = not registered; client re-signs + retries
    return out;
  } finally {
    h.cleanup();
    await releaseLease(LEASE_NAME, lease.owner, lease.fence);
  }
}

export async function shieldReceipts(
  body: unknown, origin: string, opts: { serverSecretOk?: boolean } = {},
) {
  const cfg = config();
  if (!cfg) return null;
  const h = await hydrate(cfg, origin);
  try {
    // Read-only: no flush (constructor backfills stay in memory only).
    return h.svc.receipts(body, opts);
  } finally { h.cleanup(); }
}

export interface ShieldTickSummary {
  ok: boolean;
  skipped?: string;
  pendingTried?: number;
  pendingLeft?: number;
  jobsFound?: number;
  jobsRun?: number;
  jobsLeft?: number;
  entries?: number;
  durationMs: number;
}

/** Claim the global tick slot (CAS). force = cron backstop, still
 *  records lastAt so opportunistic ticks don't immediately re-run. */
async function claimTick(minIntervalMs: number, force: boolean): Promise<boolean> {
  const now = Date.now();
  let claimed = false;
  await mutateState<{ lastAt: number }>(TICK_NAME, () => ({ lastAt: 0 }), (cur) => {
    claimed = false; // fn may re-run after a CAS conflict
    if (!force && !tickDue(cur.lastAt, now, minIntervalMs)) return null;
    claimed = true;
    return { lastAt: now };
  });
  return claimed;
}

export async function runShieldTick(opts: {
  origin: string;
  /** cron = daily backstop (force), nudge = public, opportunistic = after API req */
  kind: "cron" | "nudge" | "opportunistic";
}): Promise<ShieldTickSummary | null> {
  const cfg = config();
  if (!cfg) return null;
  const started = Date.now();
  const minInterval = opts.kind === "nudge" ? 15_000 : 45_000;
  if (!(await claimTick(minInterval, opts.kind === "cron"))) {
    return { ok: true, skipped: "throttled", durationMs: Date.now() - started };
  }
  // Fenced lease with renewal (H1/H5): a holder that outlives its TTL
  // renews; a lost lease stops new sweep jobs via shouldStop.
  const lease = await acquireLeaseFenced(LEASE_NAME, 30_000);
  if (!lease) return { ok: true, skipped: "lease", durationMs: Date.now() - started };
  let leaseLost = false;
  const renewTimer = setInterval(() => {
    renewLease(LEASE_NAME, lease.owner, lease.fence, 30_000)
      .then((ok) => { if (!ok) leaseLost = true; })
      .catch(() => { leaseLost = true; });
  }, 10_000);
  renewTimer.unref?.();
  const h = await hydrate(cfg, opts.origin);
  try {
    const stats = await h.svc.sweepAll({
      // Start-deadline, not a kill switch: a sweep in flight finishes
      // (prove + tx), so leave headroom under the 60s function limit.
      budgetMs: opts.kind === "cron" ? 35_000 : 30_000,
      maxJobs: opts.kind === "cron" ? 4 : opts.kind === "nudge" ? 3 : 2,
      maxPending: 4,
      shouldStop: () => leaseLost,
    });
    await h.flush();
    const stored = await readState<ShieldStateDoc>(STATE_NAME).catch(() => null);
    return {
      ok: true, ...stats,
      entries: normalizeShieldState(stored?.data).entries.length,
      durationMs: Date.now() - started,
    };
  } finally {
    clearInterval(renewTimer);
    h.cleanup();
    await releaseLease(LEASE_NAME, lease.owner, lease.fence);
  }
}

const g = globalThis as any;
/** Opportunistic tick for after(): per-instance throttle first (cheap),
 *  global CAS claim inside runShieldTick second. Never throws. */
export function maybeShieldTick(origin: string): Promise<void> {
  const now = Date.now();
  if (now - (g.__batinShieldTickAt ?? 0) < 60_000) return Promise.resolve();
  g.__batinShieldTickAt = now;
  return runShieldTick({ origin, kind: "opportunistic" })
    .then(() => undefined)
    .catch((e) => console.error("serverless shield opportunistic tick:", (e as Error).message));
}
