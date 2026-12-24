import type { NextConfig } from "next";
import path from "node:path";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync(path.join(import.meta.dirname, "package.json"), "utf8")) as { version: string };

const repoRoot = path.join(import.meta.dirname, "../..");
const nm = (p: string) => `./node_modules/${p}`;

// Preview deployments have no relayer/ASP/archive keys or archive store of their
// own, so their wallet sync and gasless flows would fail against the local API
// routes. When BATIN_API_ORIGIN is set (preview only), those testnet services
// are proxied server-side to that origin (production, same Atlantic-2 pool).
// Passkey backup and status are never proxied: backups must stay in the
// deployment's own private store. Unset in production, where the local routes
// serve everything as before.
function apiOrigin(): string | null {
  const raw = process.env.BATIN_API_ORIGIN?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.origin : null;
  } catch { return null; }
}

const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Perf slice 3: COEP credentialless (slice 2) reverted. The vendored
  // snarkjs/ffjavascript bundle contains no SharedArrayBuffer at all; its
  // thread pool is blob Web Workers + postMessage with concurrency =
  // navigator.hardwareConcurrency, so cross-origin isolation never gated
  // proving threads. COEP only added RPC/passkey breakage risk.
  // Next injects its bootstrap without a nonce, and the prover runs wasm in a same-origin worker.
  // 'unsafe-inline' stays for those scripts and for style attributes. Third-party origins stay blocked.
  { key: "Content-Security-Policy", value: [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    // The cross-chain solver is reached same-origin via /api/solver, so no
    // solver hostname is ever baked into connect-src.
    "connect-src 'self' https://evm-rpc-testnet.sei-apis.com https://base-sepolia-rpc.publicnode.com https://testnet-rpc.elysium.kinetiq.xyz https://bsc-testnet-rpc.publicnode.com https://forno.celo-sepolia.celo-testnet.org https://soroban-testnet.stellar.org https://horizon-testnet.stellar.org https://friendbot.stellar.org https://rpc.testnet.chain.robinhood.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ") },
];

function commit(): string {
  const v = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA;
  if (v) return v.slice(0, 7);
  try { return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return "unknown"; }
}

const config: NextConfig = {
  env: { BATIN_COMMIT: commit(), BATIN_APP_VERSION: pkg.version, BATIN_BUILT_AT: new Date().toISOString() },
  reactStrictMode: true,
  poweredByHeader: false,
  // snarkjs proves on the server only for the x402 demo seller; keep it out of the bundler.
  serverExternalPackages: ["snarkjs"],
  outputFileTracingRoot: repoRoot,
  // Seeded Stellar event archive (preview file-store fallback; see
  // docs/stellar-event-archive.md) must ship with the archive API routes.
  outputFileTracingIncludes: {
    "/api/stellar-events/v1": ["./.data/stellar-events/*.json"],
    "/api/stellar-events/v1/extend": ["./.data/stellar-events/*.json"],
  },
  turbopack: {
    root: repoRoot,
    // the SDK lives in packages/sdk and has its own node_modules: force one copy of shared deps
    resolveAlias: {
      viem: nm("viem"),
      "@noble/hashes": nm("@noble/hashes"),
      "@noble/ciphers": nm("@noble/ciphers"),
      "@zk-kit/baby-jubjub": nm("@zk-kit/baby-jubjub"),
      "poseidon-lite": nm("poseidon-lite"),
      "@stellar/stellar-sdk": nm("@stellar/stellar-sdk"),
      // solver package (packages/solver) proves server-side too; its own
      // node_modules is not installed in the Vercel build.
      snarkjs: nm("snarkjs"),
    },
  },
  async rewrites() {
    const origin = apiOrigin();
    if (!origin) return [];
    // beforeFiles: these must win over the local API routes, which exist but
    // are unconfigured on a preview deployment.
    // solver/stellar-events/handle/phone/activity-sync joined this list
    // 2026-12-24: they became serverless services on production (solver
    // relay/quotes, Stellar archive) that a preview deployment has no
    // keys/state for, so preview balances showed "Unavailable in this
    // build" / "Couldn't sync" even though the same pools serve fine on
    // production. Same testnet pools and solver state as production —
    // a preview send is a real testnet send, exactly like production.
    // passkey-backup and status stay local (see above).
    const proxied = ["events", "relay", "asp", "sponsor", "names", "solver", "stellar-events", "handle", "phone", "activity-sync", "checkout"];
    return {
      beforeFiles: proxied.map((s) => ({ source: `/api/${s}/:path*`, destination: `${origin}/api/${s}/:path*` })),
    };
  },
  async headers() {
    return [
      { source: "/:path*", headers: security },
      { source: "/circuit/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/fonts/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }, { key: "Service-Worker-Allowed", value: "/" }] },
    ];
  },
};
export default config;
