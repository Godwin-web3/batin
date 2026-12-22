// Solver HTTP service. Node built-ins only.
//
//   GET  /health                    service status
//   GET  /chains                    destination chains + live availability
//   POST /quotes                    create a signed quote (rate limited)
//   GET  /quotes/:id                quote status
//   POST /quotes/:id/confirm-claim  DEMO ONLY: simulate the Sei note arriving
//   GET  /base-relay/info           Base Sepolia relay: relayer/pool/capabilities
//   POST /base-relay/transact       sponsor a proved private send / USDC unshield
//   POST /base-relay/approve        ASP-approve a pending Base deposit {id, commitments}
//   GET|POST /elysium-relay/...     same three routes for Elysium testnet,
//                                   only when ELYSIUM_RELAY=1 (else 503)
//   GET|POST /celo-relay/...        same routes for Celo Sepolia testnet,
//                                   only when CELO_RELAY=1 (else 503)
//   GET|POST /robinhood-relay/...  info/transact/gas (+ approve reporting
//                                   instant/no-ASP) for Robinhood Chain
//                                   testnet, only when ROBINHOOD_RELAY=1
// Private-Stellar claiming is mode "private-stellar" on POST /quotes
// (PRIVATE_STELLAR=1, off by default); claim intake is the Sei watcher,
// never an open HTTP endpoint. Idempotency-Key header supported on quotes.
//
// The confirm-claim hook exists so the full flow can be exercised without
// the real Sei watcher. It is gated behind DEMO_MODE=1 and returns 403
// otherwise. Never enable demo mode anywhere near real funds: anyone could
// confirm a claim that never happened and get paid. buildSolver also
// refuses demo mode combined with real (evm) payouts.

import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { loadConfig, type SolverConfig } from "./config.ts";
import { Solver, publicQuote } from "./solver.ts";
import { MockPayoutAdapter, EvmPayoutAdapter } from "./payout.ts";
import { createViemSigner } from "./evmSigner.ts";
import { assertKeySeparation, loadRoleKey, type KeyRole } from "./keys.ts";
import { resolveSeeds } from "./seeds.ts";
import {
  MockSeiWatcher,
  SdkPoolScanner,
  SeiPoolWatcher,
  ledgerWatcherStore,
  loadSolverSeed,
} from "./seiWatcher.ts";
import { Ledger } from "./ledger.ts";
import { SolverError } from "./errors.ts";
import type {
  PayoutAdapter, PrivateBaseAdapter, PrivateStellarAdapter, PrivateElysiumAdapter, PrivateBnbAdapter, PrivateCeloAdapter, QuoteMode, SeiWatcher,
} from "./types.ts";
import {
  CctpPrivateBaseExecutor, MockPrivateBaseAdapter, createSnarkjsProver,
  BASE_CIRCUIT_WASM_SHA256, BASE_CIRCUIT_ZKEY_SHA256,
} from "./cctp.ts";

/** Depth-27 prover for the redeployed Base Sepolia pool. */
const baseProver = (config: SolverConfig) => createSnarkjsProver({
  wasmPath: config.baseCircuitWasmPath, zkeyPath: config.baseCircuitZkeyPath,
  wasmSha256: BASE_CIRCUIT_WASM_SHA256, zkeySha256: BASE_CIRCUIT_ZKEY_SHA256,
});
import {
  MockPrivateStellarAdapter, PrivateStellarExecutor,
  loadStellarKeypair, makeStellarRouteAdapters,
} from "./privateStellar.ts";
import { STELLAR_ROUTE_DEFAULTS } from "./stellarRoute.ts";
import { BaseRelay, ELYSIUM_POOL, elysiumChain, BNB_POOL, bnbChain, CELO_POOL, celoChain, ROBINHOOD_POOL, ROBINHOOD_MOCK_USDG, robinhoodChain } from "./baseRelay.ts";
import { StellarRelay } from "./stellarRelay.ts";
import { MockPrivateElysiumAdapter, PrivateElysiumExecutor } from "./privateElysium.ts";
import { MockPrivateBnbAdapter, PrivateBnbExecutor } from "./privateBnb.ts";
import { MockPrivateCeloAdapter, PrivateCeloExecutor } from "./privateCelo.ts";
import { ShieldRequester } from "./shieldRequest.ts";
import { ShieldAddresses, parseEscrowRegistry } from "./shieldAddress.ts";
import { MockRefundAdapter, SeiRefundExecutor } from "./refund.ts";
import path from "node:path";

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "access-control-allow-origin": "*",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

function sendError(res: http.ServerResponse, err: unknown): void {
  if (err instanceof SolverError) {
    sendJson(res, err.httpStatus, { error: { code: err.code, message: err.message } });
  } else {
    console.error(err);
    sendJson(res, 500, { error: { code: "INTERNAL", message: "Internal solver error." } });
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > 16384) throw new SolverError("BODY_TOO_LARGE", "Request body too large.", 413);
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new SolverError("BAD_JSON", "Request body must be valid JSON.");
  }
}

export function createSolverServer(opts: {
  config: SolverConfig;
  solver: Solver;
  /** Base Sepolia relay (private-send/unshield sponsor + ASP approver);
   *  null/absent = /base-relay/* answers 503. */
  baseRelay?: BaseRelay | null;
  /** Elysium testnet relay, same shape; null/absent = /elysium-relay/* 503. */
  elysiumRelay?: BaseRelay | null;
  bnbRelay?: BaseRelay | null;
  celoRelay?: BaseRelay | null;
  /** Robinhood Chain testnet relay (gen-3, no ASP); null/absent = 503. */
  robinhoodRelay?: BaseRelay | null;
  /** Stellar relay sponsor + ASP approver; null/absent = /stellar-relay/* 503. */
  stellarRelay?: StellarRelay | null;
  shieldRequester?: ShieldRequester | null;
  shieldAddresses?: ShieldAddresses | null;
}): http.Server {
  const { config, solver } = opts;
  const baseRelay = opts.baseRelay ?? null;
  const elysiumRelay = opts.elysiumRelay ?? null;
  const bnbRelay = opts.bnbRelay ?? null;
  const celoRelay = opts.celoRelay ?? null;
  const robinhoodRelay = opts.robinhoodRelay ?? null;
  const stellarRelay = opts.stellarRelay ?? null;
  const shieldRequester = opts.shieldRequester ?? null;
  const shieldAddresses = opts.shieldAddresses ?? null;
  const quoteHits = new Map<string, number[]>(); // ip -> timestamps (ms)
  // Behind the web proxy / a tunnel every request shares one socket peer, so
  // keying on remoteAddress alone let one attacker spend the whole bucket
  // and lock out every proxied user. Only trust forwarded headers when the
  // operator says a proxy that overwrites them is in front
  // (SOLVER_TRUST_FORWARDED_FOR=1); otherwise they are spoofable.
  function clientIp(req: http.IncomingMessage): string {
    if (process.env.SOLVER_TRUST_FORWARDED_FOR === "1") {
      const cf = req.headers["cf-connecting-ip"];
      if (typeof cf === "string" && cf.trim()) return cf.trim();
      const xf = req.headers["x-forwarded-for"];
      if (typeof xf === "string" && xf.trim()) return xf.split(",").pop()!.trim();
    }
    return req.socket.remoteAddress ?? "unknown";
  }
  function rateLimited(ip: string): boolean {
    const now = Date.now();
    const windowStart = now - 60000;
    const hits = (quoteHits.get(ip) ?? []).filter((t) => t > windowStart);
    hits.push(now);
    quoteHits.set(ip, hits);
    if (quoteHits.size > 10_000) {
      for (const [k, v] of quoteHits) if (!v.some((t) => t > windowStart)) quoteHits.delete(k);
    }
    return hits.length > config.rateLimitPerMinute;
  }
  function receiptsSecretOk(req: http.IncomingMessage): boolean {
    const want = process.env.SOLVER_RECEIPTS_SECRET;
    const got = req.headers["x-batin-receipts-secret"];
    if (!want || typeof got !== "string") return false;
    const a = Buffer.from(got), b = Buffer.from(want);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** One relay's three routes: GET info, POST transact, POST approve.
   *  transact/approve share the quote rate-limit bucket, as before.
   *  Returns true when the route belonged to this relay. */
  async function handleRelayRoute(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    route: string,
    prefix: string,
    relay: BaseRelay | null,
    disabledCode: string,
    disabledMessage: string,
  ): Promise<boolean> {
    const isInfo = req.method === "GET" && route === `${prefix}/info`;
    const isTransact = req.method === "POST" && route === `${prefix}/transact`;
    const isApprove = req.method === "POST" && route === `${prefix}/approve`;
    const isGas = req.method === "POST" && route === `${prefix}/gas`;
    if (!isInfo && !isTransact && !isApprove && !isGas) return false;
    if (!relay) throw new SolverError(disabledCode, disabledMessage, 503);
    if (isInfo) {
      sendJson(res, 200, relay.info());
      return true;
    }
    if (rateLimited(clientIp(req))) {
      throw new SolverError("RATE_LIMITED", "Too many requests. Wait a minute and try again.", 429);
    }
    const body = await readJsonBody(req);
    if (isTransact) {
      sendJson(res, 200, await relay.transact(body));
    } else if (isGas) {
      sendJson(res, 200, await relay.gas(body.address));
    } else {
      sendJson(res, 200, await relay.approveDeposit(body.id, body.commitments));
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const route = url.pathname;

      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type, idempotency-key",
        });
        return res.end();
      }

      if (req.method === "GET" && route === "/") {
        return sendJson(res, 200, {
          service: "batin-crosschain-solver",
          demoMode: config.demoMode,
          payoutMode: config.payoutMode,
          watcherMode: config.watcherMode,
          note: "Testnet only. Unaudited. Batin-operated solver; not trustless.",
        });
      }

      if (req.method === "GET" && route === "/health") {
        return sendJson(res, 200, {
          ok: true,
          service: "batin-crosschain-solver",
          demoMode: config.demoMode,
          payoutMode: config.payoutMode,
          watcherMode: config.watcherMode,
          chainsAvailable: solver.listChains().filter((c) => c.available).map((c) => c.chainId),
          privateBaseAvailable: solver.listChains().some((c) => c.privateBaseAvailable),
          privateStellarAvailable: Boolean(solver.privateStellarAdapter),
          privateElysiumAvailable: Boolean(solver.privateElysiumAdapter),
          elysium: solver.privateElysiumAdapter?.info?.() ?? null,
          privateBnbAvailable: Boolean(solver.privateBnbAdapter),
          bnb: solver.privateBnbAdapter?.info?.() ?? null,
          privateCeloAvailable: Boolean(solver.privateCeloAdapter),
          celo: solver.privateCeloAdapter?.info?.() ?? null,
          stellar: solver.privateStellarAdapter?.info?.() ?? null,
          baseRelayAvailable: Boolean(baseRelay),
          // Base is a full origin: private sends from Base are sponsored and
          // Base deposits ASP-approved whenever the Base relay is present.
          baseSendAvailable: Boolean(baseRelay),
          elysiumRelayAvailable: Boolean(elysiumRelay),
          elysiumSendAvailable: Boolean(elysiumRelay),
          bnbRelayAvailable: Boolean(bnbRelay),
          bnbSendAvailable: Boolean(bnbRelay),
          celoRelayAvailable: Boolean(celoRelay),
          celoSendAvailable: Boolean(celoRelay),
          robinhoodRelayAvailable: Boolean(robinhoodRelay),
          robinhoodSendAvailable: Boolean(robinhoodRelay),
          stellarRelayAvailable: Boolean(stellarRelay),
          stellarSendAvailable: Boolean(stellarRelay),
          keyRoles: keyRolesHealth(config),
          seedSeparation: {
            production: config.seeds.production,
            custodyConfigured: Boolean(config.seeds.custody.hex || config.seeds.custody.file),
            proverConfigured: Boolean(config.seeds.prover.hex || config.seeds.prover.file),
            legacyCustodyConfigured: Boolean(config.seeds.legacyCustody.hex || config.seeds.legacyCustody.file),
          },
          time: new Date().toISOString(),
        });
      }

      if (req.method === "GET" && route === "/chains") {
        return sendJson(res, 200, {
          chains: solver.listChains(),
          stellar: solver.privateStellarAdapter?.info?.() ?? null,
          elysium: solver.privateElysiumAdapter?.info?.() ?? null,
          bnb: solver.privateBnbAdapter?.info?.() ?? null,
          celo: solver.privateCeloAdapter?.info?.() ?? null,
        });
      }

      if (req.method === "POST" && route === "/quotes") {
        if (rateLimited(clientIp(req))) {
          throw new SolverError("RATE_LIMITED", "Too many quote requests. Wait a minute and try again.", 429);
        }
        const body = await readJsonBody(req);
        const quote = await solver.createQuote({
          chainId: (body.chainId as number | undefined) ?? 0,
          destinationAddress: body.destinationAddress as string | undefined,
          amount: body.amount as string,
          assetId: body.assetId as number | undefined,
          mode: body.mode as QuoteMode | undefined,
          batinAddress: body.batinAddress as string | undefined,
          idempotencyKey:
            (req.headers["idempotency-key"] as string | undefined) ??
            (body.idempotencyKey as string | undefined) ?? null,
          clientKey: clientIp(req),
        });
        return sendJson(res, 201, { quote: publicQuote(quote) });
      }

      const quoteMatch = route.match(/^\/quotes\/([0-9a-f-]{36})$/);
      if (req.method === "GET" && quoteMatch) {
        const quote = solver.getQuote(quoteMatch[1]);
        if (!quote) throw new SolverError("UNKNOWN_QUOTE", "Unknown quote.", 404);
        return sendJson(res, 200, { quote: publicQuote(quote) });
      }

      const confirmMatch = route.match(/^\/quotes\/([0-9a-f-]{36})\/confirm-claim$/);
      if (req.method === "POST" && confirmMatch) {
        if (!config.demoMode) {
          throw new SolverError(
            "DEMO_DISABLED",
            "Demo claim confirmation is disabled. In production the Sei watcher confirms claims.",
            403,
          );
        }
        const body = await readJsonBody(req);
        const quote = await solver.confirmClaimDemo(confirmMatch[1], {
          amount: body.amount as string | undefined,
          tokenId: body.tokenId as string | undefined,
          signature: body.signature as string | undefined,
        });
        return sendJson(res, 200, { quote: publicQuote(quote) });
      }

      if (await handleRelayRoute(
        req, res, route, "/base-relay", baseRelay,
        "BASE_RELAY_DISABLED",
        "Base relay (private-send sponsorship and ASP approval) is not enabled on this solver.",
      )) return;

      if (await handleRelayRoute(
        req, res, route, "/elysium-relay", elysiumRelay,
        "ELYSIUM_RELAY_DISABLED",
        "Elysium relay is not enabled on this solver (ELYSIUM_RELAY=1).",
      )) return;

      if (await handleRelayRoute(
        req, res, route, "/bnb-relay", bnbRelay,
        "BNB_RELAY_DISABLED",
        "BNB relay is not enabled on this solver (BNB_RELAY=1).",
      )) return;

      if (await handleRelayRoute(
        req, res, route, "/celo-relay", celoRelay,
        "CELO_RELAY_DISABLED",
        "Celo relay is not enabled on this solver (CELO_RELAY=1).",
      )) return;

      if (await handleRelayRoute(
        req, res, route, "/robinhood-relay", robinhoodRelay,
        "ROBINHOOD_RELAY_DISABLED",
        "Robinhood relay is not enabled on this solver (ROBINHOOD_RELAY=1).",
      )) return;

      if (route.startsWith("/stellar-relay/")) {
        if (!stellarRelay) throw new SolverError("STELLAR_RELAY_DISABLED",
          "Stellar relay (private-send sponsorship and ASP approval) is not enabled on this solver (PRIVATE_STELLAR=1).", 503);
        if (req.method === "GET" && route === "/stellar-relay/info") {
          return sendJson(res, 200, stellarRelay.info());
        }
        if (req.method === "POST" && (route === "/stellar-relay/transact" || route === "/stellar-relay/approve")) {
          if (rateLimited(clientIp(req)))
            throw new SolverError("RATE_LIMITED", "Too many requests. Wait a minute and try again.", 429);
          const body = await readJsonBody(req);
          if (route.endsWith("/transact")) return sendJson(res, 200, await stellarRelay.transact(body));
          return sendJson(res, 200, await stellarRelay.approveDeposit(body.id, body.commitments));
        }
      }

      if (req.method === "POST" && route === "/shield-request") {
        if (!shieldRequester) throw new SolverError("SHIELD_REQUEST_DISABLED", "Direct shield proving is not enabled on this solver.", 503);
        if (rateLimited(clientIp(req)))
          throw new SolverError("RATE_LIMITED", "Too many requests. Wait a minute and try again.", 429);
        const body = await readJsonBody(req);
        return sendJson(res, 200, await shieldRequester.prove(body));
      }

      if (req.method === "POST" && route === "/shield-receipts") {
        if (!shieldAddresses) throw new SolverError("SHIELD_ADDRESS_DISABLED", "Shield addresses are not enabled on this solver.", 503);
        if (rateLimited(clientIp(req)))
          throw new SolverError("RATE_LIMITED", "Too many requests. Wait a minute and try again.", 429);
        const body = await readJsonBody(req);
        return sendJson(res, 200, shieldAddresses.receipts(body, { serverSecretOk: receiptsSecretOk(req) }));
      }
      if (req.method === "POST" && route === "/shield-address") {
        if (!shieldAddresses) throw new SolverError("SHIELD_ADDRESS_DISABLED", "Shield addresses are not enabled on this solver.", 503);
        if (rateLimited(clientIp(req)))
          throw new SolverError("RATE_LIMITED", "Too many requests. Wait a minute and try again.", 429);
        const body = await readJsonBody(req);
        return sendJson(res, 200, await shieldAddresses.register(body));
      }

      throw new SolverError("NOT_FOUND", `No route for ${req.method} ${route}.`, 404);
    } catch (err) {
      sendError(res, err);
    }
  });

  return server;
}

/**
 * Wires config into a ready solver: payout adapter, Sei watcher, ledger,
 * restart recovery. Fails fast on unsafe or incomplete combinations rather
 * than silently never detecting claims or paying pretend money.
 */
/** Public role addresses for /health (audit H2: publish role addresses).
 *  Addresses only, never key material. Nulls when a role is not in use or
 *  its key is missing (startup gate already refused production misconfig). */
export function keyRolesHealth(config: SolverConfig) {
  const roles: Partial<Record<KeyRole, string>> = {};
  let separated = false;
  try {
    const addrs = assertKeySeparation(config.keys, rolesInUse(config));
    Object.assign(roles, addrs);
    separated = new Set(Object.values(addrs).map((a) => a.toLowerCase())).size === Object.keys(addrs).length;
  } catch { /* health must not crash; startup gate owns refusal */ }
  return {
    production: config.keys.production,
    splitEnforced: config.keys.requireSplitKeys,
    separated,
    roles,
    rescue: config.keys.rescueAddress,
  };
}

/** EVM key roles this deployment actually loads (for the separation gate). */
export function rolesInUse(config: SolverConfig): KeyRole[] {
  if (config.demoMode) return [];
  const roles = new Set<KeyRole>();
  if (config.payoutMode === "evm") roles.add("payout");
  if (config.privateBaseEnabled || config.privateStellarEnabled) roles.add("cctp");
  if (config.privateElysiumEnabled || config.privateBnbEnabled || config.privateCeloEnabled) {
    roles.add("inventory"); roles.add("asp");
  }
  if (config.privateBaseEnabled || config.elysiumRelayEnabled || config.bnbRelayEnabled ||
      config.celoRelayEnabled || config.robinhoodRelayEnabled) roles.add("relay");
  if (config.elysiumRelayEnabled || config.bnbRelayEnabled || config.celoRelayEnabled) roles.add("asp");
  if (config.watcherMode === "sdk") roles.add("sweeper"); // shield-address watcher
  return [...roles];
}

export async function buildSolver(config: SolverConfig): Promise<Solver> {
  // Key-separation gate: in split mode every role in use must resolve to a
  // distinct address and none may be the cold rescue owner (keys.ts).
  const roleAddresses = assertKeySeparation(config.keys, rolesInUse(config).filter((r) => r !== "sweeper")); // sweeper loads in buildShieldAddresses
  if (Object.keys(roleAddresses).length) {
    console.log("solver key roles:", Object.entries(roleAddresses).map(([r, a]) => `${r}=${a}`).join(" "),
      config.keys.requireSplitKeys ? "(split enforced)" : "(legacy fallback allowed)");
  }
  if (config.demoMode && config.payoutMode === "evm") {
    throw new Error(
      "DEMO_MODE with PAYOUT_MODE=evm is refused: the demo confirm endpoint would let anyone trigger a real payout.",
    );
  }

  let payoutAdapter: PayoutAdapter;
  if (config.payoutMode === "mock") {
    if (!config.demoMode) {
      console.warn("WARNING: PAYOUT_MODE=mock outside demo mode. Payouts are pretend; no money moves.");
    }
    payoutAdapter = new MockPayoutAdapter();
  } else {
    const signer = createViemSigner({
      privateKey: loadRoleKey(config.keys, "payout"),
      rpcUrls: config.rpcUrls,
    });
    payoutAdapter = new EvmPayoutAdapter({ rpcUrls: config.rpcUrls, signer });
  }

  const ledger = new Ledger(config.ledgerPath, config.inventory);

  let seiWatcher: SeiWatcher;
  if (config.watcherMode === "mock") {
    if (!config.demoMode) {
      console.warn(
        "WARNING: SEI_WATCHER=mock outside demo mode. Real claims will not be detected.",
      );
    }
    seiWatcher = new MockSeiWatcher();
  } else {
    seiWatcher = new SeiPoolWatcher({
      seed: loadSolverSeed(config),
      scanner: new SdkPoolScanner({ rpcUrl: config.seiRpcUrl, cachePath: config.seiCachePath }),
      store: ledgerWatcherStore(ledger),
      pollMs: config.seiPollMs,
    });
  }

  let privateBaseAdapter: PrivateBaseAdapter | null = null;
  if (config.privateBaseEnabled) {
    if (config.demoMode) {
      privateBaseAdapter = new MockPrivateBaseAdapter();
    } else {
      if (config.watcherMode !== "sdk" || config.payoutMode !== "evm") {
        throw new Error("PRIVATE_BASE=1 needs SEI_WATCHER=sdk and PAYOUT_MODE=evm (real seed + solver EVM key).");
      }
      privateBaseAdapter = new CctpPrivateBaseExecutor({
        seed: loadSolverSeed(config),
        evmPrivateKey: loadRoleKey(config.keys, "cctp"),
        wrapper: config.cctpWrapperAddress,
        irisUrl: config.irisUrl,
        seiRpcUrl: config.seiRpcUrl,
        baseRpcUrl: config.rpcUrls[84532],
        sponsorUrl: config.sponsorUrl,
        relayerUrl: config.relayerUrl,
        feeCapUsdc: config.cctpFeeCapUsdc,
        prover: baseProver(config),
        seiProver: createSnarkjsProver({ wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath }),
      });
    }
  }

  let privateStellarAdapter: PrivateStellarAdapter | null = null;
  if (config.privateStellarEnabled) {
    if (config.demoMode) {
      privateStellarAdapter = new MockPrivateStellarAdapter();
    } else {
      if (config.watcherMode !== "sdk" || config.payoutMode !== "evm") {
        throw new Error(
          "PRIVATE_STELLAR=1 needs SEI_WATCHER=sdk and PAYOUT_MODE=evm (real seed + solver EVM key for the Sei unshield/burn).",
        );
      }
      // Separate Stellar keys: relayer (mint/shield) vs ASP poster (approve).
      // Env values or 0600 key files outside the repo; never logged.
      const relayerKp = loadStellarKeypair({
        secret: config.stellarRelayerSecret,
        keyFile: config.stellarRelayerKeyFile,
        label: "Stellar relayer",
        envNames: ["STELLAR_RELAYER_SECRET"],
      });
      const aspKp = loadStellarKeypair({
        secret: config.stellarAspSecret,
        keyFile: config.stellarAspKeyFile,
        label: "Stellar ASP poster",
        envNames: ["STELLAR_ASP_SECRET"],
      });
      if (relayerKp.publicKey() === aspKp.publicKey()) {
        throw new Error(
          "STELLAR_RELAYER and STELLAR_ASP keys are the same account; " +
          "the ASP poster must be a separate key/account from the relayer.",
        );
      }
      const seed = loadSolverSeed(config);
      privateStellarAdapter = new PrivateStellarExecutor({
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
          relayerKp,
          aspKp,
          prover: createSnarkjsProver({
            wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath,
          }),
          sponsorUrl: config.sponsorUrl,
          relayerUrl: config.relayerUrl,
          feeCapUsdc: config.cctpFeeCapUsdc,
        }),
        poolId: config.stellarPoolId,
        // Quote "relayer" = CCTP forward recipient = pool cctp_relayer =
        // operator/ASP account (immutable pool config); the separate relayer
        // key submits mint + sponsors transacts. See privateStellar.ts.
        relayer: aspKp.publicKey(),
        aspPoster: aspKp.publicKey(),
        routeConfig: {
          ...STELLAR_ROUTE_DEFAULTS,
          minClaim6: BigInt(config.stellarMinClaimUsdc),
          maxClaim6: BigInt(config.stellarMaxClaimUsdc),
          serviceFee6: BigInt(config.stellarServiceFeeUsdc),
          feeCap6: BigInt(config.cctpFeeCapUsdc),
        },
      });
      console.log(
        `private-Stellar enabled: pool=${config.stellarPoolId} ` +
        `relayer=${relayerKp.publicKey()} asp=${aspKp.publicKey()}`,
      );
    }
  }

  let privateElysiumAdapter: PrivateElysiumAdapter | null = null;
  if (config.privateElysiumEnabled) {
    if (config.demoMode) {
      privateElysiumAdapter = new MockPrivateElysiumAdapter();
    } else {
      if (config.watcherMode !== "sdk" || config.payoutMode !== "evm") {
        throw new Error("PRIVATE_ELYSIUM=1 needs SEI_WATCHER=sdk and PAYOUT_MODE=evm (real seed + solver EVM key).");
      }
      privateElysiumAdapter = new PrivateElysiumExecutor({
        seed: loadSolverSeed(config),
        evmPrivateKey: loadRoleKey(config.keys, "inventory"),
        aspPrivateKey: loadRoleKey(config.keys, "asp"),
        rpcUrl: config.elysiumRpcUrl,
        prover: createSnarkjsProver({ wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath }),
      });
      console.log("private-Elysium enabled: solver-inventory MockUSDC shield (no CCTP on Elysium)");
    }
  }
  let privateBnbAdapter: PrivateBnbAdapter | null = null;
  if (config.privateBnbEnabled) {
    if (config.demoMode) {
      privateBnbAdapter = new MockPrivateBnbAdapter();
    } else {
      if (config.watcherMode !== "sdk" || config.payoutMode !== "evm") {
        throw new Error("PRIVATE_BNB=1 needs SEI_WATCHER=sdk and PAYOUT_MODE=evm (real seed + solver EVM key).");
      }
      privateBnbAdapter = new PrivateBnbExecutor({
        seed: loadSolverSeed(config),
        evmPrivateKey: loadRoleKey(config.keys, "inventory"),
        aspPrivateKey: loadRoleKey(config.keys, "asp"),
        rpcUrl: config.bnbRpcUrl,
        prover: createSnarkjsProver({ wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath }),
      });
      console.log("private-BNB enabled: solver-inventory MockUSDC shield (no CCTP on BNB)");
    }
  }

  let privateCeloAdapter: PrivateCeloAdapter | null = null;
  if (config.privateCeloEnabled) {
    if (config.demoMode) {
      privateCeloAdapter = new MockPrivateCeloAdapter();
    } else {
      if (config.watcherMode !== "sdk" || config.payoutMode !== "evm") {
        throw new Error("PRIVATE_CELO=1 needs SEI_WATCHER=sdk and PAYOUT_MODE=evm (real seed + solver EVM key).");
      }
      privateCeloAdapter = new PrivateCeloExecutor({
        seed: loadSolverSeed(config),
        evmPrivateKey: loadRoleKey(config.keys, "inventory"),
        aspPrivateKey: loadRoleKey(config.keys, "asp"),
        rpcUrl: config.celoRpcUrl,
        prover: createSnarkjsProver({ wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath }),
      });
      console.log("private-Celo enabled: solver-inventory USDC shield on Celo Sepolia");
    }
  }

  const refundAdapter = config.demoMode ? new MockRefundAdapter()
    : (() => { try { return new SeiRefundExecutor({
    seed: loadSolverSeed(config),
    evmPrivateKey: (() => { try { return loadRoleKey(config.keys, "cctp"); } catch { return null; } })(),
    seiRpcUrl: config.seiRpcUrl,
    relayerUrl: config.relayerUrl,
    prover: createSnarkjsProver({ wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath }),
  }); } catch { return null; } })();
  const solver = new Solver({
    config, payoutAdapter, seiWatcher, privateBaseAdapter, privateStellarAdapter, privateElysiumAdapter, privateBnbAdapter, privateCeloAdapter, refundAdapter, ledger,
  });
  await solver.recover();
  return solver;
}

export { loadConfig };

/** Base relay (private-send/unshield sponsor + ASP approver), when
 *  private-Base is on with the real solver key. Unchanged enablement. */
export function buildBaseRelay(config: SolverConfig): BaseRelay | null {
  if (!config.privateBaseEnabled || config.demoMode) return null;
  return new BaseRelay({
    relayPrivateKey: loadRoleKey(config.keys, "relay"),
    baseRpcUrl: config.rpcUrls[84532],
  });
}

/**
 * Elysium testnet relay: same BaseRelay class against the Elysium pool
 * (chain 99801), ASP poster = solver wallet. Only when ELYSIUM_RELAY=1 and
 * not in demo mode; enabling it without relay/ASP role keys fails fast at
 * startup (loadRoleKey throws) rather than answering 503 forever.
 */
export function buildElysiumRelay(config: SolverConfig): BaseRelay | null {
  if (!config.elysiumRelayEnabled || config.demoMode) return null;
  return new BaseRelay({
    relayPrivateKey: loadRoleKey(config.keys, "relay"),
    aspPrivateKey: loadRoleKey(config.keys, "asp"),
    chain: elysiumChain,
    pool: ELYSIUM_POOL,
    rpcUrl: config.elysiumRpcUrl,
    label: "Elysium testnet",
  });
}

export function buildBnbRelay(config: SolverConfig): BaseRelay | null {
  if (!config.bnbRelayEnabled || config.demoMode) return null;
  return new BaseRelay({
    relayPrivateKey: loadRoleKey(config.keys, "relay"),
    aspPrivateKey: loadRoleKey(config.keys, "asp"),
    chain: bnbChain,
    pool: BNB_POOL,
    rpcUrl: config.bnbRpcUrl,
    label: "BNB Smart Chain testnet",
  });
}

export function buildCeloRelay(config: SolverConfig): BaseRelay | null {
  if (!config.celoRelayEnabled || config.demoMode) return null;
  return new BaseRelay({
    relayPrivateKey: loadRoleKey(config.keys, "relay"),
    aspPrivateKey: loadRoleKey(config.keys, "asp"),
    chain: celoChain,
    pool: CELO_POOL,
    rpcUrl: config.celoRpcUrl,
    label: "Celo Sepolia testnet",
  });
}

/**
 * Robinhood Chain testnet relay (chain 46630): gen-3 depth-27 pool,
 * instant shield, no ASP poster — approve answers instant/no-ASP.
 * Dollar asset is MockUSDG (asset id 3); the gas drip gates on MockUSDG
 * balance. Only when ROBINHOOD_RELAY=1 and not in demo mode; enabling it
 * without a solver EVM key fails fast at startup.
 */
export function buildRobinhoodRelay(config: SolverConfig): BaseRelay | null {
  if (!config.robinhoodRelayEnabled || config.demoMode) return null;
  return new BaseRelay({
    relayPrivateKey: loadRoleKey(config.keys, "relay"),
    chain: robinhoodChain,
    pool: ROBINHOOD_POOL,
    rpcUrl: config.robinhoodRpcUrl,
    label: "Robinhood Chain testnet",
    generation: 3,
    token: ROBINHOOD_MOCK_USDG,
    publicAssetId: 3,
    assetLabel: "MockUSDG",
  });
}

/** Stellar relay sponsor + ASP approver, when private-Stellar is on with
 *  separate relayer/ASP keys (same keys the executor uses). */
export function buildStellarRelay(config: SolverConfig): StellarRelay | null {
  if (!config.privateStellarEnabled || config.demoMode) return null;
  const relayerKp = loadStellarKeypair({
    secret: config.stellarRelayerSecret, keyFile: config.stellarRelayerKeyFile,
    label: "Stellar relayer", envNames: ["STELLAR_RELAYER_SECRET"],
  });
  const aspKp = loadStellarKeypair({
    secret: config.stellarAspSecret, keyFile: config.stellarAspKeyFile,
    label: "Stellar ASP poster", envNames: ["STELLAR_ASP_SECRET"],
  });
  if (relayerKp.publicKey() === aspKp.publicKey()) {
    throw new Error("Stellar relayer and ASP secrets are the same account; split keys are required.");
  }
  return new StellarRelay({
    relayerKp, aspKp, rpcUrl: config.stellarRpcUrl, poolId: config.stellarPoolId,
  });
}

/** Direct shield proving for payment requests (receiver offline). */
export function buildShieldRequester(config: SolverConfig): ShieldRequester | null {
  if (config.demoMode || config.watcherMode !== "sdk") return null;
  return new ShieldRequester({
    // Prover seed (shield proving wallet), separate from quote/custody.
    seed: resolveSeeds(config.seeds, ["quote", "prover"]).prover,
    prover: createSnarkjsProver({ wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath }),
    baseProver: baseProver(config),
    rpcs: { sei: config.seiRpcUrl, base: config.rpcUrls[84532], elysium: config.elysiumRpcUrl, bnb: config.bnbRpcUrl, celo: config.celoRpcUrl, robinhood: config.robinhoodRpcUrl },
  });
}

/** Shield-address registry + sweep watcher. */
export function buildShieldAddresses(
  config: SolverConfig,
  relays: { base: BaseRelay | null; elysium: BaseRelay | null; bnb: BaseRelay | null; celo?: BaseRelay | null; robinhood?: BaseRelay | null },
): ShieldAddresses | null {
  const prover = buildShieldRequester(config);
  if (!prover) return null;
  const byChain: Record<string, BaseRelay | null> = relays;
  const stellarAsp = config.privateStellarEnabled && !config.demoMode
    ? loadStellarKeypair({
        secret: config.stellarAspSecret, keyFile: config.stellarAspKeyFile,
        label: "Stellar ASP poster", envNames: ["STELLAR_ASP_SECRET"],
      })
    : null;
  const seeds = resolveSeeds(config.seeds, ["quote", "custody", "prover"]);
  const svc = new ShieldAddresses({
    file: path.join(path.dirname(config.ledgerPath), "shield-addresses.json"),
    evmPrivateKey: loadRoleKey(config.keys, "sweeper"),
    // Custody seed derives Sei/Stellar operator accounts; legacy custody
    // sweeps pre-rotation addresses only.
    seed: seeds.custody,
    legacyCustodySeed: seeds.legacyCustody,
    proverSeed: seeds.prover,
    prover,
    groth16: createSnarkjsProver({ wasmPath: config.circuitWasmPath, zkeyPath: config.circuitZkeyPath }),
    stellarAsp,
    escrowRegistry: parseEscrowRegistry(config.escrowRegistryJson),
    rpcs: { robinhood: config.robinhoodRpcUrl },
    approve: async (chain, id, commitments) => {
      if (chain === "sei") {
        // Sei ASP poster lives behind the web approval route (same gate:
        // pending deposit + commitments hash re-checked on-chain).
        const r = await fetch("https://batin.online/api/asp/v1/approve", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: id.toString(), commitments }),
        });
        if (!r.ok) throw new Error(`sei ASP approve ${r.status}: ${(await r.text()).slice(0, 200)}`);
        return;
      }
      const relay = byChain[chain];
      if (relay) await relay.approveDeposit(id.toString(), commitments);
    },
  });
  svc.start();
  return svc;
}
