import type { NextConfig } from "next";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "../..");
const nm = (p: string) => path.join(import.meta.dirname, "node_modules", p);

const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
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
