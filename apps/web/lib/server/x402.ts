// The x402 demo seller. Its own Batin wallet (seed in BATIN_X402_SEED) claims each payment link
// into its hidden balance before it answers. It never learns who paid: the link carries a fresh
// one-time key and the paying transfer went through the relayer.
import "server-only";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { BatinWallet, PoolEventCache, deriveKeys, relayerSubmitter, type Prover } from "@batin/sdk";
import type { PublicClient } from "viem";
import { client } from "./chain";

const FILES = {
  wasm: { path: "/circuit/joinsplit-e6b020ae70bc.wasm", sha256: "e6b020ae70bc3a12c5ec70653ef1f08f43b9d441d263fd39203d75d3c8770ee4" },
  zkey: { path: "/circuit/joinsplit-a1a6e0bc0bea.zkey", sha256: "a1a6e0bc0bea479075095c831d6eb08c01f0f7477ca14a2e0df55c1448f74d4a" },
};
export const PRICE = { tokenId: 2n, amount: 10_000n } as const; // 0.01 USDC
export const sellerConfigured = () => /^[0-9a-fA-F]{64}$/.test(process.env.BATIN_X402_SEED ?? "");

const g = globalThis as any;

async function circuitFile(origin: string, k: keyof typeof FILES): Promise<string> {
  const f = FILES[k], p = `/tmp/batin-${f.sha256.slice(0, 12)}.${k}`;
  if (existsSync(p)) return p;
  const r = await fetch(origin + f.path);
  if (!r.ok) throw new Error(`circuit ${k}: HTTP ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (createHash("sha256").update(b).digest("hex") !== f.sha256) throw new Error(`circuit ${k}: hash mismatch`);
  writeFileSync(p, b);
  return p;
}

export async function seller(origin: string): Promise<BatinWallet> {
  if (g.__batinSeller) return g.__batinSeller;
  const [wasm, zkey] = await Promise.all([circuitFile(origin, "wasm"), circuitFile(origin, "zkey")]);
  const snarkjs: any = await import("snarkjs");
  const prover: Prover = (input) => snarkjs.groth16.fullProve(input, wasm, zkey);
  const seed = Uint8Array.from(Buffer.from(process.env.BATIN_X402_SEED!, "hex"));
  let cache: PoolEventCache | undefined;
  try { if (existsSync("/tmp/batin-x402-events.json")) cache = PoolEventCache.fromJSON(readFileSync("/tmp/batin-x402-events.json", "utf8")); } catch {}
  const w = new BatinWallet(deriveKeys(seed), { client: client() as PublicClient, prover, cache });
  g.__batinSeller = w;
  return w;
}

export function saveSellerCache(w: BatinWallet) {
  try { if (w.cache) writeFileSync("/tmp/batin-x402-events.json", w.cache.toJSON()); } catch {}
}

export const sellerSubmitter = (origin: string) => relayerSubmitter(origin + "/api/relay");

/** One claim at a time per instance: the seller's wallet state is shared. */
let chain: Promise<unknown> = Promise.resolve();
export function exclusive<T>(f: () => Promise<T>): Promise<T> {
  const run = chain.then(f, f);
  chain = run.catch(() => {});
  return run;
}
