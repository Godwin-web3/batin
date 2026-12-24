// Zero-cost serverless cross-chain quotes: POST /quotes, GET /quotes/:id
// and GET /chains run inside Vercel functions — no solver process, no
// tunnel. The quote ledger lives in the private Blob state store
// (solver-state.ts, CAS + lease); the payout worker is a bounded tick
// driven opportunistically by quote reads, a rate-limited nudge, and a
// daily cron backstop (Hobby cron is daily-only; see docs/serverless-quotes.md).
//
// Keys (env only, never logged/committed; testnet only):
//   SOLVER_HMAC_SECRET            quote HMAC signing
//   BATIN_SOLVER_SEED_HEX         32-byte Batin seed (one-time addresses)
//   BATIN_SOLVER_PAYOUT_KEY       destination USDC inventory transfers
//   BATIN_SOLVER_CCTP_KEY         Sei unshield + CCTP burn (private-base/stellar)
//   BATIN_SOLVER_INVENTORY_KEY    private-elysium/bnb/celo inventory shields
//   BATIN_SOLVER_ASP_KEY          legacy-pool ASP approve
//   STELLAR_RELAYER_SECRET / STELLAR_ASP_SECRET   private-stellar (separate)
// Legacy SOLVER_EVM_PRIVATE_KEY / SOLVER_<ROLE>_PRIVATE_KEY / SOLVER_SEED_HEX
// still work as fallbacks. Modes gate off honestly when their flag/keys are
// absent (health reports why); nothing silently reuses another role's key
// except the documented legacy single-key fallback.
import "server-only";
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import {
  planQuotesEnv, loadQuotesConfig, QuotesService,
  type ModeGate, type QuoteModeName, type TickSummary,
} from "./serverless-quotes-core.ts";
import {
  readState, writeState, acquireLeaseFenced, renewLease, assertLease,
  releaseLease, solverStateConfigured, solverStateSigningConfigured,
} from "./solver-state.ts";
import { Solver } from "../../../../packages/solver/src/solver.ts";
import type { Ledger } from "../../../../packages/solver/src/ledger.ts";
import type { LedgerData } from "../../../../packages/solver/src/types.ts";
import { EvmPayoutAdapter } from "../../../../packages/solver/src/payout.ts";
import { createViemSigner } from "../../../../packages/solver/src/evmSigner.ts";
import { assertKeySeparation, loadRoleKey, type KeyRole } from "../../../../packages/solver/src/keys.ts";
import {
  SeiPoolWatcher, SdkPoolScanner, ledgerWatcherStore, loadSolverSeed,
} from "../../../../packages/solver/src/seiWatcher.ts";
import {
  CctpPrivateBaseExecutor,
  CIRCUIT_WASM_SHA256, CIRCUIT_ZKEY_SHA256,
  BASE_CIRCUIT_WASM_SHA256, BASE_CIRCUIT_ZKEY_SHA256,
} from "../../../../packages/solver/src/cctp.ts";
import {
  PrivateStellarExecutor, loadStellarKeypair, makeStellarRouteAdapters,
} from "../../../../packages/solver/src/privateStellar.ts";
import { STELLAR_ROUTE_DEFAULTS } from "../../../../packages/solver/src/stellarRoute.ts";
import { PrivateElysiumExecutor } from "../../../../packages/solver/src/privateElysium.ts";
import { PrivateBnbExecutor } from "../../../../packages/solver/src/privateBnb.ts";
import { PrivateCeloExecutor } from "../../../../packages/solver/src/privateCelo.ts";
import { SeiRefundExecutor } from "../../../../packages/solver/src/refund.ts";

export { SolverError, publicQuote } from "./serverless-quotes-core.ts";
export type { TickSummary };

// ------------------------------------------------------------- lazy prover
// Circuit artifacts are public, content-hashed files served by this same
// deployment (prepare-assets). Fetch to /tmp on first prove, verify the
// sha256 pins from cctp.ts, cache per instance. A wrong/hostile origin
// cannot substitute a circuit: the hash check refuses it.

const CIRCUITS = {
  depth20: {
    wasm: { path: "/circuit/joinsplit-e6b020ae70bc.wasm", sha256: CIRCUIT_WASM_SHA256 },
    zkey: { path: "/circuit/joinsplit-a1a6e0bc0bea.zkey", sha256: CIRCUIT_ZKEY_SHA256 },
  },
  depth27: {
    wasm: { path: "/circuit/depth27.wasm", sha256: BASE_CIRCUIT_WASM_SHA256 },
    zkey: { path: "/circuit/depth27.zkey", sha256: BASE_CIRCUIT_ZKEY_SHA256 },
  },
} as const;

const g = globalThis as any;
g.__batinQuotesOrigin ??= null;

export function setQuotesOrigin(origin: string | null): void {
  if (!origin) return;
  try {
    const u = new URL(origin);
    if (u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) {
      g.__batinQuotesOrigin = u.origin;
    }
  } catch { /* keep previous */ }
}

function circuitOrigin(): string {
  const envOrigin = process.env.BATIN_CIRCUIT_ORIGIN?.trim()
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null)
    || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  const origin = envOrigin || g.__batinQuotesOrigin;
  if (!origin) throw new Error("circuit origin unknown: set BATIN_CIRCUIT_ORIGIN or call via the deployment origin");
  return origin.replace(/\/$/, "");
}

async function circuitFile(kind: keyof typeof CIRCUITS, part: "wasm" | "zkey"): Promise<string> {
  const f = CIRCUITS[kind][part];
  const p = `/tmp/batin-circuit-${f.sha256.slice(0, 12)}.${part}`;
  if (existsSync(p)) return p;
  const r = await fetch(circuitOrigin() + f.path);
  if (!r.ok) throw new Error(`circuit ${kind} ${part}: HTTP ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (createHash("sha256").update(b).digest("hex") !== f.sha256) {
    throw new Error(`circuit ${kind} ${part}: hash mismatch; refusing to prove`);
  }
  writeFileSync(p, b);
  return p;
}

function lazyProver(kind: keyof typeof CIRCUITS) {
  return async (input: Record<string, unknown>) => {
    const [wasm, zkey] = await Promise.all([circuitFile(kind, "wasm"), circuitFile(kind, "zkey")]);
    const snarkjs: any = (await import("snarkjs" as any)).default ?? (await import("snarkjs" as any));
    return snarkjs.groth16.fullProve(input, wasm, zkey);
  };
}

// ------------------------------------------------------------------ wiring

interface Built {
  plan: ReturnType<typeof planQuotesEnv>;
  service: QuotesService | null;
  modes: Record<QuoteModeName, ModeGate>;
  fatal: string | null;
}

function build(): Built {
  const plan = planQuotesEnv(process.env, { stateConfigured: solverStateConfigured() });
  const modes = { ...plan.modes };
  if (!plan.configured) return { plan, service: null, modes, fatal: null };
  try {
    const config = loadQuotesConfig(plan);
    const seed = loadSolverSeed({ solverSeedHex: config.solverSeedHex, solverSeedFile: null });

    // Key-separation gate for the roles these modes actually sign with.
    const roles = new Set<KeyRole>(["payout"]);
    if (modes["private-base"].enabled || modes["private-stellar"].enabled) roles.add("cctp");
    if (modes["private-elysium"].enabled || modes["private-bnb"].enabled || modes["private-celo"].enabled) {
      roles.add("inventory"); roles.add("asp");
    }
    assertKeySeparation(config.keys, [...roles]);

    const payoutAdapter = new EvmPayoutAdapter({
      rpcUrls: config.rpcUrls,
      signer: createViemSigner({ privateKey: loadRoleKey(config.keys, "payout"), rpcUrls: config.rpcUrls }),
      // Short confirmation wait: hash is persisted on broadcast, so a
      // timeout parks and recovery reconciles instead of blocking the tick.
      timeoutMs: 25_000, pollMs: 2_000,
    });
    const scanner = new SdkPoolScanner({ rpcUrl: config.seiRpcUrl, cachePath: null });
    const prover20 = lazyProver("depth20");
    const prover27 = lazyProver("depth27");

    // Per-mode adapter construction: a bad key/secret gates that mode off
    // with the reason instead of taking every quote mode down.
    const buildMode = <T>(mode: QuoteModeName, make: () => T): T | null => {
      if (!modes[mode].enabled) return null;
      try {
        return make();
      } catch (err) {
        modes[mode] = { enabled: false, reason: String((err as Error)?.message ?? err).slice(0, 200) };
        return null;
      }
    };

    const privateBaseAdapter = buildMode("private-base", () => new CctpPrivateBaseExecutor({
      seed,
      evmPrivateKey: loadRoleKey(config.keys, "cctp"),
      wrapper: config.cctpWrapperAddress,
      irisUrl: config.irisUrl,
      seiRpcUrl: config.seiRpcUrl,
      baseRpcUrl: config.rpcUrls[84532],
      sponsorUrl: config.sponsorUrl,
      relayerUrl: config.relayerUrl,
      feeCapUsdc: config.cctpFeeCapUsdc,
      prover: prover27,
      seiProver: prover20,
      pollMs: 2_000,
      forwardTimeoutMs: 15_000,
      receiptTimeoutMs: 25_000,
    }));

    const privateStellarAdapter = buildMode("private-stellar", () => {
      const relayerKp = loadStellarKeypair({
        secret: config.stellarRelayerSecret, keyFile: null,
        label: "Stellar relayer", envNames: ["STELLAR_RELAYER_SECRET"],
      });
      const aspKp = loadStellarKeypair({
        secret: config.stellarAspSecret, keyFile: null,
        label: "Stellar ASP poster", envNames: ["STELLAR_ASP_SECRET"],
      });
      if (relayerKp.publicKey() === aspKp.publicKey()) {
        throw new Error("STELLAR_RELAYER_SECRET and STELLAR_ASP_SECRET are the same account; they must be separate");
      }
      return new PrivateStellarExecutor({
        seed,
        adapters: makeStellarRouteAdapters({
          seed,
          evmPrivateKey: loadRoleKey(config.keys, "cctp"),
          irisUrl: config.irisUrl,
          seiRpcUrl: config.seiRpcUrl,
          stellarRpcUrl: config.stellarRpcUrl,
          stellarHorizonUrl: config.stellarHorizonUrl,
          poolId: config.stellarPoolId,
          forwarderId: config.stellarForwarderId,
          relayerKp, aspKp,
          prover: prover27,
          sponsorUrl: config.sponsorUrl,
          relayerUrl: config.relayerUrl,
          feeCapUsdc: config.cctpFeeCapUsdc,
          receiptTimeoutMs: 25_000,
        }),
        poolId: config.stellarPoolId,
        relayer: aspKp.publicKey(),
        aspPoster: aspKp.publicKey(),
        routeConfig: {
          ...STELLAR_ROUTE_DEFAULTS,
          minClaim6: BigInt(config.stellarMinClaimUsdc),
          maxClaim6: BigInt(config.stellarMaxClaimUsdc),
          serviceFee6: BigInt(config.stellarServiceFeeUsdc),
          feeCap6: BigInt(config.cctpFeeCapUsdc),
        },
        pollMs: 2_000,
        attestationTimeoutMs: 15_000,
      });
    });

    const privateElysiumAdapter = buildMode("private-elysium", () => new PrivateElysiumExecutor({
      seed,
      evmPrivateKey: loadRoleKey(config.keys, "inventory"),
      aspPrivateKey: loadRoleKey(config.keys, "asp"),
      rpcUrl: config.elysiumRpcUrl,
      prover: prover27,
      receiptTimeoutMs: 25_000,
    }));
    const privateBnbAdapter = buildMode("private-bnb", () => new PrivateBnbExecutor({
      seed,
      evmPrivateKey: loadRoleKey(config.keys, "inventory"),
      aspPrivateKey: loadRoleKey(config.keys, "asp"),
      rpcUrl: config.bnbRpcUrl,
      prover: prover27,
      receiptTimeoutMs: 25_000,
    }));
    const privateCeloAdapter = buildMode("private-celo", () => new PrivateCeloExecutor({
      seed,
      evmPrivateKey: loadRoleKey(config.keys, "inventory"),
      aspPrivateKey: loadRoleKey(config.keys, "asp"),
      rpcUrl: config.celoRpcUrl,
      prover: prover20,
      receiptTimeoutMs: 25_000,
    }));

    const service = new QuotesService({
      config,
      store: {
        read: () => readState<LedgerData>("quotes-ledger"),
        write: (data, etag) => writeState("quotes-ledger", data, etag),
        acquireLease: (ttlMs) => acquireLeaseFenced("quotes", ttlMs),
        releaseLease: (owner, fence) => releaseLease("quotes", owner, fence),
        renewLease: (owner, fence, ttlMs) => renewLease("quotes", owner, fence, ttlMs),
        assertLease: (owner, fence) => assertLease("quotes", owner, fence),
      },
      makeRuntime: (ledger: Ledger) => {
        const watcher = new SeiPoolWatcher({
          seed, scanner, store: ledgerWatcherStore(ledger), pollMs: 0,
        });
        const solver = new Solver({
          config, payoutAdapter, seiWatcher: watcher, ledger,
          refundAdapter: new SeiRefundExecutor({
            seed,
            evmPrivateKey: (() => { try { return loadRoleKey(config.keys, "cctp"); } catch { return null; } })(),
            seiRpcUrl: config.seiRpcUrl,
            relayerUrl: config.relayerUrl,
            prover: prover20,
            receiptTimeoutMs: 25_000,
          }),
          privateBaseAdapter, privateStellarAdapter,
          privateElysiumAdapter, privateBnbAdapter, privateCeloAdapter,
          autoProcess: false,
        });
        return { solver, watcher };
      },
    });
    return { plan, service, modes, fatal: null };
  } catch (err) {
    return {
      plan, service: null, modes,
      fatal: String((err as Error)?.message ?? err).slice(0, 300),
    };
  }
}

function built(): Built {
  // Env is fixed per function instance; adapters/scanner caches are the
  // point of keeping this around between warm requests.
  return (g.__batinServerlessQuotes ??= build());
}

export function serverlessQuotesConfigured(): boolean {
  return Boolean(built().service);
}

function requireService(): QuotesService {
  const b = built();
  if (!b.service) throw new Error(b.fatal ?? "serverless quotes are not configured");
  return b.service;
}

export async function createServerlessQuote(
  body: Record<string, unknown>,
  idempotencyKey: string | null,
  origin: string | null,
  clientKey: string | null = null,
) {
  setQuotesOrigin(origin);
  return requireService().createQuote({
    chainId: (body.chainId as number | undefined) ?? 0,
    destinationAddress: body.destinationAddress as string | undefined,
    amount: body.amount as string,
    assetId: body.assetId as number | undefined,
    mode: body.mode as never,
    batinAddress: body.batinAddress as string | undefined,
    idempotencyKey: idempotencyKey ?? (body.idempotencyKey as string | undefined) ?? null,
    clientKey,
  });
}

export async function getServerlessQuote(id: string, origin: string | null) {
  setQuotesOrigin(origin);
  // Polling drives settlement: bounded inline tick, then fresh state.
  return requireService().getQuote(id, { tickBudgetMs: 30_000 });
}

export async function listServerlessChains(origin: string | null) {
  setQuotesOrigin(origin);
  return requireService().listChains();
}

export async function tickServerlessQuotes(opts: {
  source: string;
  origin: string | null;
  budgetMs?: number;
}): Promise<TickSummary> {
  setQuotesOrigin(opts.origin);
  return requireService().tick({
    source: opts.source,
    budgetMs: opts.budgetMs ?? 45_000,
    maxPayouts: 3,
    maxScans: 20,
  });
}

/**
 * Opportunistic tick for after() on quote/chains requests: at most one
 * attempt per 10s per instance, lease-guarded globally, never throws.
 */
export function opportunisticTick(origin: string | null): Promise<void> {
  const now = Date.now();
  if (!serverlessQuotesConfigured()) return Promise.resolve();
  if (g.__batinQuotesTickInFlight || now - (g.__batinQuotesTickAt ?? 0) < 10_000) {
    return Promise.resolve();
  }
  g.__batinQuotesTickAt = now;
  g.__batinQuotesTickInFlight = true;
  return tickServerlessQuotes({ source: "opportunistic", origin, budgetMs: 40_000 })
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => { g.__batinQuotesTickInFlight = false; });
}

/** Truthful quotes health: config/mode gates + last tick on this instance. */
export function serverlessQuotesHealth() {
  const b = built();
  const m = b.modes;
  return {
    quotesServerless: Boolean(b.service),
    quotesConfigured: b.plan.configured,
    quotesMissing: b.plan.coreMissing,
    quotesFatal: b.fatal,
    quoteModes: m,
    publicPayoutAvailable: m.public.enabled,
    privateBaseAvailable: m["private-base"].enabled,
    privateStellarAvailable: m["private-stellar"].enabled,
    privateElysiumAvailable: m["private-elysium"].enabled,
    privateBnbAvailable: m["private-bnb"].enabled,
    privateCeloAvailable: m["private-celo"].enabled,
    inventoryChains: b.plan.inventoryChains,
    signedStateConfigured: solverStateSigningConfigured(),
    keyRoles: b.plan.keyRoles,
    lastTick: b.service?.lastTick ?? null,
  };
}
