import type { NextConfig } from "next";
import path from "node:path";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync(path.join(import.meta.dirname, "package.json"), "utf8")) as { version: string };

const repoRoot = path.join(import.meta.dirname, "../..");
const nm = (p: string) => `./node_modules/${p}`;

const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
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
  turbopack: {
    root: repoRoot,
    // the SDK lives in packages/sdk and has its own node_modules: force one copy of shared deps
    resolveAlias: {
      viem: nm("viem"),
      "@noble/hashes": nm("@noble/hashes"),
      "@noble/ciphers": nm("@noble/ciphers"),
      "@zk-kit/baby-jubjub": nm("@zk-kit/baby-jubjub"),
      "poseidon-lite": nm("poseidon-lite"),
    },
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
