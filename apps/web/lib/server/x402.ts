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
  wasm: { path: "/circuit/joinsplit-841ccf89f1fb.wasm", sha256: "841ccf89f1fb6c11ba32cef35ab14208a98a9470a0904be13dcbacd6ccf27fe3" },
  zkey: { path: "/circuit/joinsplit-6138886f088c.zkey", sha256: "6138886f088c97ed2c8475799a64462f877446d412a2ae2587eaef88984c0409" },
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
