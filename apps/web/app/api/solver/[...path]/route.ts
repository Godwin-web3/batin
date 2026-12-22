import { NextResponse } from "next/server";
import { limits, clientKey } from "@/lib/server/limits";
import { serverlessRelay, serverlessHealth, SolverError } from "@/lib/server/serverless-relay";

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
  if (parts.length === 1 && parts[0] === "shield-request") return method === "POST";
  return false;
}

async function proxy(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: earlyPath } = await ctx.params;
  // Zero-cost serverless relay (no tunnel/VPS): per-chain EVM relay
  // info/transact/approve/gas + health run in this Vercel function with
  // split role keys from env. Proof-bound fees and sponsor caps are
  // enforced by BaseRelay; per-client rate limit here.
  const relay = earlyPath.length === 2 ? serverlessRelay(earlyPath[0]) : null;
  if (relay && ["info", "transact", "approve", "gas"].includes(earlyPath[1])) {
    if (!limits.solverProxy.take(clientKey(req))) {
      return NextResponse.json({ error: "Too many requests. Wait a minute and try again." }, { status: 429, headers: { "cache-control": "no-store" } });
    }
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
  if (earlyPath.length === 1 && earlyPath[0] === "health" && req.method === "GET") {
    return NextResponse.json(serverlessHealth(Boolean(solverOrigin())), { headers: { "cache-control": "no-store" } });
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
