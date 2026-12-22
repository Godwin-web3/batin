import { NextResponse, after } from "next/server";
import { limits, clientKey } from "@/lib/server/limits";
import { serverlessRelay, serverlessHealth, SolverError } from "@/lib/server/serverless-relay";
import { stellarRelay, stellarRelayConfigured, stellarKeyRoles } from "@/lib/server/serverless-stellar";
import {
  registerShieldAddress, shieldReceipts, shieldServerlessConfigured,
  shieldServerlessStatus, maybeShieldTick, secretEqual,
} from "@/lib/server/serverless-shield";import { timingSafeEqual } from "node:crypto";
import {
  serverlessQuotesConfigured, serverlessQuotesHealth, createServerlessQuote,
  getServerlessQuote, listServerlessChains, tickServerlessQuotes,
  opportunisticTick, publicQuote,
} from "@/lib/server/serverless-quotes";
// Same-origin proxy to the cross-chain claim solver (testnet prototype).
//
// The browser only ever calls /api/solver/* on this deployment's own origin,
// so a stale tab/bundle and a changed solver hostname (the preview solver
// lives behind a tunnel whose hostname rotates) cannot strand the claim
// picker pointing at a dead solver URL, and CSP connect-src stays 'self'.
//
// The solver's real origin is server-only config: SOLVER_URL, falling back
// to NEXT_PUBLIC_SOLVER_URL for deployments configured before this proxy
// existed. When neither is set (production batin.online today) this route
// is inert and the claim screen is Sei-only, exactly as before.
//
// Only the solver's public claim surface is proxied, with no request headers
// forwarded (no cookies, no auth): the link secret never leaves the device
// in this flow, and quotes carry only chain, destination and amount.
//
// Serverless first: per-chain relays and (when configured) cross-chain
// quotes/chains run in this function with durable state — no solver
// process/tunnel. The proxy remains only for solver-process services
// (shield-address, Stellar relay) and pre-migration quotes.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function solverOrigin(): string | null {
  const raw = (process.env.SOLVER_URL || process.env.NEXT_PUBLIC_SOLVER_URL)?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const u = new URL(raw);
    // https in deployment; http allowed only for a local dev solver.
    if (u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) {
      return u.origin;
    }
    return null;
  } catch { return null; }
}

const noStore = { "cache-control": "no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });
function solverErrorJson(e: any) {
  const status = e instanceof SolverError ? e.httpStatus : 500;
  const code = e instanceof SolverError ? e.code : "Internal";
  return json({ code, error: String(e?.message ?? e).slice(0, 300) }, status);
}
function requestOrigin(req: Request): string | null {
  try { return new URL(req.url).origin; } catch { return null; }
}
let lastNudgeAt = 0;

// GET /chains, POST /quotes, GET /quotes/:id, GET /health, plus the Base
// sponsor (GET /base-relay/info, POST /base-relay/transact with a proved
// fee-0 transaction, POST /base-relay/approve to admit a pending Base
// deposit the user shielded themselves) and the Stellar sponsor
// (/stellar-relay/info|transact|approve and /elysium-relay, /bnb-relay,
// /celo-relay and /robinhood-relay info|transact|approve|gas,
// same shapes) — nothing else.
function allowed(method: string, parts: string[]): boolean {
  if (parts.length === 1 && (parts[0] === "chains" || parts[0] === "health")) return method === "GET";
  if (parts.length === 1 && parts[0] === "quotes") return method === "POST";
  if (parts.length === 2 && parts[0] === "quotes" && /^[A-Za-z0-9_-]{1,128}$/.test(parts[1])) return method === "GET";
  if (parts.length === 2 && parts[0] === "base-relay" && parts[1] === "info") return method === "GET";
  if (parts.length === 2 && parts[0] === "base-relay" && parts[1] === "transact") return method === "POST";
  if (parts.length === 2 && parts[0] === "base-relay" && parts[1] === "approve") return method === "POST";
  if (parts.length === 2 && parts[0] === "base-relay" && parts[1] === "gas") return method === "POST";
  if (parts.length === 2 && (parts[0] === "elysium-relay" || parts[0] === "bnb-relay" || parts[0] === "celo-relay" || parts[0] === "robinhood-relay") && parts[1] === "gas") return method === "POST";
  if (parts.length === 2 && parts[0] === "stellar-relay" && parts[1] === "info") return method === "GET";
  if (parts.length === 2 && parts[0] === "stellar-relay" && parts[1] === "transact") return method === "POST";
  if (parts.length === 2 && parts[0] === "stellar-relay" && parts[1] === "approve") return method === "POST";
  if (parts.length === 2 && (parts[0] === "elysium-relay" || parts[0] === "bnb-relay" || parts[0] === "celo-relay" || parts[0] === "robinhood-relay") && parts[1] === "info") return method === "GET";
  if (parts.length === 2 && (parts[0] === "elysium-relay" || parts[0] === "bnb-relay" || parts[0] === "celo-relay" || parts[0] === "robinhood-relay") && parts[1] === "transact") return method === "POST";
  if (parts.length === 2 && (parts[0] === "elysium-relay" || parts[0] === "bnb-relay" || parts[0] === "celo-relay" || parts[0] === "robinhood-relay") && parts[1] === "approve") return method === "POST";
  // Shield address registration (Add card) + direct shield proving for
  // request pay (receiver offline). Both POST, rate-limited solver-side.
  if (parts.length === 1 && parts[0] === "shield-address") return method === "POST";
  if (parts.length === 1 && parts[0] === "shield-receipts") return method === "POST";
  if (parts.length === 1 && parts[0] === "shield-request") return method === "POST";
  return false;
}

async function proxy(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: earlyPath } = await ctx.params;
  // Zero-cost serverless Stellar relay (no tunnel/VPS): stellar-relay
  // info/transact/approve run in this Vercel function with split
  // relayer/ASP keys from env (serverless-stellar.ts). Sponsor gate and
  // daily cap are enforced by StellarRelay; per-client rate limit here.
  // When unconfigured this falls through to the SOLVER_URL proxy below,
  // exactly as before.
  const stellar = earlyPath.length === 2 && earlyPath[0] === "stellar-relay"
    && ["info", "transact", "approve"].includes(earlyPath[1]) ? stellarRelay() : null;
  if (stellar) {
    if (!limits.solverProxy.take(clientKey(req))) {
      return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "cache-control": "no-store" } });
    }
    try {
      if (earlyPath[1] === "info" && req.method === "GET") {
        return NextResponse.json(stellar.info(), { headers: { "cache-control": "no-store" } });
      }
      if (earlyPath[1] === "info" || req.method !== "POST") return NextResponse.json({ error: "Not found." }, { status: 404, headers: { "cache-control": "no-store" } });
      const raw = await req.text();
      if (raw.length > 16384) return NextResponse.json({ error: "Request too large." }, { status: 413, headers: { "cache-control": "no-store" } });
      const body = raw ? JSON.parse(raw) : {};
      const out = earlyPath[1] === "transact" ? await stellar.transact(body)
        : await stellar.approveDeposit(body?.id, body?.commitments);
      return NextResponse.json(out, { headers: { "cache-control": "no-store" } });
    } catch (e: any) {
      const status = e instanceof SolverError ? e.httpStatus : 500;
      const code = e instanceof SolverError ? e.code : "Internal";
      return NextResponse.json({ code, error: String(e?.message ?? e).slice(0, 300) }, { status, headers: { "cache-control": "no-store" } });
    }
  }
  const reqOrigin = new URL(req.url).origin;
  // Opportunistic shield-watcher tick after the response (Hobby cron is
  // daily-only): throttled per instance + globally, lease-guarded.
  const tickAfter = () => { if (shieldServerlessConfigured()) after(() => maybeShieldTick(reqOrigin)); };
  // Serverless shield-address registration + receipts (Blob state, no
  // solver process). Unconfigured -> falls through to the SOLVER_URL
  // proxy below, exactly as before.
  if (earlyPath.length === 1 && (earlyPath[0] === "shield-address" || earlyPath[0] === "shield-receipts")
      && req.method === "POST" && shieldServerlessConfigured()) {
    if (!limits.solverProxy.take(clientKey(req))) {
      return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "cache-control": "no-store" } });
    }
    const raw = await req.text();
    if (raw.length > 4096) return NextResponse.json({ error: "Request too large." }, { status: 413, headers: { "cache-control": "no-store" } });
    let body: any;
    try { body = raw ? JSON.parse(raw) : {}; }
    catch { return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400, headers: { "cache-control": "no-store" } }); }
    try {
      const out = earlyPath[0] === "shield-address"
        ? await registerShieldAddress(body, reqOrigin)
        : await shieldReceipts(body, reqOrigin, {
            serverSecretOk: secretEqual(req.headers.get("x-batin-receipts-secret"), process.env.SOLVER_RECEIPTS_SECRET),
          });
      tickAfter();
      return NextResponse.json(out, { headers: { "cache-control": "no-store" } });
    } catch (e: any) {
      const status = e instanceof SolverError ? e.httpStatus : 500;
      const code = e instanceof SolverError ? e.code : "Internal";
      if (status >= 500) console.error("serverless shield:", e?.message);
      return NextResponse.json({ code, error: String(e?.message ?? e).slice(0, 300) }, { status, headers: { "cache-control": "no-store" } });
    }
  }  const quotesOrigin = requestOrigin(req);

  if (earlyPath.length === 1 && earlyPath[0] === "health" && req.method === "GET") {
    const proxyConfigured = Boolean(solverOrigin());
    const relay = serverlessHealth(proxyConfigured, stellarRelayConfigured());
    const quotes = serverlessQuotesHealth();
    tickAfter();
    return json({
      ...relay,
      stellarKeyRoles: stellarKeyRoles(),
      ...shieldServerlessStatus(),
      ...quotes,
      ok: relay.ok || quotes.quotesServerless,
      quotesAvailable: quotes.quotesServerless || proxyConfigured,
      privateBaseAvailable: quotes.privateBaseAvailable || proxyConfigured,
      privateStellarAvailable: quotes.privateStellarAvailable || proxyConfigured,
      note: quotes.quotesServerless
        ? "Relays, cross-chain quotes, shield-address watching and Stellar relay run serverless on Vercel/Supabase-or-Blob state (no tunnel/VPS) when configured."
        : relay.note,
    });
  }

  // Payout-worker tick. GET = Vercel cron backstop (daily on Hobby;
  // Authorization: Bearer $CRON_SECRET, set by the platform). POST =
  // public nudge: anyone may poke settlement forward, rate-limited per
  // client and globally; it can only process already-claimed quotes
  // under the writer lease, never direct money anywhere new.
  if (earlyPath.length === 1 && earlyPath[0] === "tick" && (req.method === "GET" || req.method === "POST")) {
    if (!serverlessQuotesConfigured()) {
      return json({ code: "QUOTES_NOT_CONFIGURED", error: "Serverless quotes are not configured on this deployment." }, 404);
    }
    if (req.method === "GET") {
      const secret = process.env.CRON_SECRET?.trim();
      const auth = req.headers.get("authorization") ?? "";
      const ok = Boolean(secret) && auth.length === secret!.length + 7
        && timingSafeEqual(Buffer.from(auth), Buffer.from(`Bearer ${secret}`));
      if (!ok) return json({ code: "UNAUTHORIZED", error: "Cron secret required." }, 401);
    } else {
      if (!limits.solverProxy.take(clientKey(req)) || Date.now() - lastNudgeAt < 3_000) {
        return json({ code: "RATE_LIMITED", error: "Too many nudges. Wait a few seconds and try again." }, 429);
      }
      lastNudgeAt = Date.now();
    }
    try {
      // One daily Hobby cron drives both workers (shield tick is
      // lease/throttle-guarded; Supabase pg_cron can poke either route
      // every minute once configured).
      if (shieldServerlessConfigured()) await maybeShieldTick(reqOrigin).catch(() => {});
      const summary = await tickServerlessQuotes({
        source: req.method === "GET" ? "cron" : "nudge",
        origin: quotesOrigin,
        budgetMs: 45_000,
      });
      return json(summary, summary.error ? 500 : 200);
    } catch (e: any) {
      return solverErrorJson(e);
    }
  }

  // Serverless cross-chain quotes/chains (durable ledger, bounded tick).
  // When configured these never fall through to a solver process: two
  // ledgers would split-brain inventory and payouts.
  if (serverlessQuotesConfigured()) {
    const isChains = earlyPath.length === 1 && earlyPath[0] === "chains" && req.method === "GET";
    const isCreate = earlyPath.length === 1 && earlyPath[0] === "quotes" && req.method === "POST";
    const isGet = earlyPath.length === 2 && earlyPath[0] === "quotes"
      && /^[A-Za-z0-9_-]{1,128}$/.test(earlyPath[1]) && req.method === "GET";
    if (isChains || isCreate || isGet) {
      if (!limits.solverProxy.take(clientKey(req))) {
        return json({ code: "RATE_LIMITED", error: "Too many requests. Wait a minute and try again." }, 429);
      }
      try {
        if (isChains) {
          const out = await listServerlessChains(quotesOrigin);
          after(() => opportunisticTick(quotesOrigin));
          return json(out);
        }
        if (isCreate) {
          const raw = await req.text();
          if (raw.length > 4096) return json({ code: "BODY_TOO_LARGE", error: "Request too large." }, 413);
          const body = raw ? JSON.parse(raw) : {};
          const idem = req.headers.get("idempotency-key");
          if (idem !== null && (idem.length === 0 || idem.length > 128)) {
            return json({ code: "BAD_IDEMPOTENCY_KEY", error: "Idempotency-Key must be 1-128 characters." }, 400);
          }
          const quote = await createServerlessQuote(body, idem, quotesOrigin, clientKey(req));
          after(() => opportunisticTick(quotesOrigin));
          return json({ quote: publicQuote(quote) }, 201);
        }
        const quote = await getServerlessQuote(earlyPath[1], quotesOrigin);
        if (quote) return json({ quote: publicQuote(quote) });
        if (!solverOrigin()) {
          return json({ code: "UNKNOWN_QUOTE", error: "Unknown quote." }, 404);
        }
        // Not in the serverless ledger: may predate migration; proxy below.
      } catch (e: any) {
        return solverErrorJson(e);
      }
    }
  }
  // Zero-cost serverless relay (no tunnel/VPS): per-chain EVM relay
  // info/transact/approve/gas + health run in this Vercel function with
  // split role keys from env. Proof-bound fees and sponsor caps are
  // enforced by BaseRelay; per-client rate limit here.
  const relay = earlyPath.length === 2 ? serverlessRelay(earlyPath[0]) : null;
  if (relay && ["info", "transact", "approve", "gas"].includes(earlyPath[1])) {
    if (!limits.solverProxy.take(clientKey(req))) {
      return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "cache-control": "no-store" } });
    }
    tickAfter();
    try {
      if (earlyPath[1] === "info" && req.method === "GET") {
        return NextResponse.json(relay.info(), { headers: { "cache-control": "no-store" } });
      }
      if (req.method !== "POST") return NextResponse.json({ error: "Not found." }, { status: 404, headers: { "cache-control": "no-store" } });
      const raw = await req.text();
      if (raw.length > 16384) return NextResponse.json({ error: "Request too large." }, { status: 413, headers: { "cache-control": "no-store" } });
      const body = raw ? JSON.parse(raw) : {};
      const out = earlyPath[1] === "transact" ? await relay.transact(body)
        : earlyPath[1] === "approve" ? await relay.approveDeposit(body?.id, body?.commitments)
        : await relay.gas(body?.address);
      return NextResponse.json(out, { headers: { "cache-control": "no-store" } });
    } catch (e: any) {
      const status = e instanceof SolverError ? e.httpStatus : 500;
      const code = e instanceof SolverError ? e.code : "Internal";
      return NextResponse.json({ code, error: String(e?.message ?? e).slice(0, 300) }, { status, headers: { "cache-control": "no-store" } });
    }
  }
  const origin = solverOrigin();
  if (!origin) {
    return NextResponse.json({ error: "Cross-chain claim is not configured on this deployment." }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  const { path } = await ctx.params;
  if (!allowed(req.method, path)) {
    return NextResponse.json({ error: "Not found." }, { status: 404, headers: { "cache-control": "no-store" } });
  }
  if (!limits.solverProxy.take(clientKey(req))) {
    return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "cache-control": "no-store" } });
  }
  let body: string | undefined;
  if (req.method === "POST") {
    body = await req.text();
    if (body.length > (path[0] === "base-relay" || path[0] === "stellar-relay" || path[0] === "elysium-relay" || path[0] === "bnb-relay" || path[0] === "celo-relay" || path[0] === "robinhood-relay" ? 16384 : 4096)) {
      return NextResponse.json({ error: "Request too large." }, { status: 413, headers: { "cache-control": "no-store" } });
    }
  }
  try {
    const upstream = await fetch(`${origin}/${path.map(encodeURIComponent).join("/")}`, {
      method: req.method,
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        // Real client IP for the solver's per-client bucket (it only trusts
        // this with SOLVER_TRUST_FORWARDED_FOR=1, i.e. behind this proxy).
        "x-forwarded-for": clientKey(req),
      },
      body,
      cache: "no-store",
      // Private-Base quotes price from a cached/buffered Circle fee (~1s); the
      // generous quote timeout is belt-and-braces for a cold solver/tunnel.
      // Base deposit approval submits an on-chain transaction solver-side, so
      // it gets longer than a plain relay submit too.
      signal: AbortSignal.timeout(
        req.method === "POST" && path[0] === "quotes" ? 90_000
        : req.method === "POST" && (path[0] === "base-relay" || path[0] === "stellar-relay" || path[0] === "elysium-relay" || path[0] === "bnb-relay" || path[0] === "celo-relay" || path[0] === "robinhood-relay" || path[0] === "shield-request" || path[0] === "shield-address") ? 60_000
        : 15_000,
      ),
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        "content-type": upstream.headers.get("content-type") ?? "application/json",
        "cache-control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Cross-chain claim couldn't be reached right now. Nothing has been claimed yet." },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }
}

export const GET = proxy;
export const POST = proxy;
