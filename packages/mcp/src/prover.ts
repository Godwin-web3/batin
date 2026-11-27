// Node prover for the pool's circuit. The proving files are downloaded once from the Batin site and
// checked against fixed SHA-256 hashes, so a changed file is refused rather than used.
// snarkjs is GPL-3.0; it is a dependency of this server, not of batin-sdk.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Prover } from "batin-sdk";
import { home } from "./store.ts";

export const CIRCUIT = {
  wasm: { url: "https://batin.vercel.app/circuit/joinsplit-841ccf89f1fb.wasm", sha256: "841ccf89f1fb6c11ba32cef35ab14208a98a9470a0904be13dcbacd6ccf27fe3" },
  zkey: { url: "https://batin.vercel.app/circuit/joinsplit-6138886f088c.zkey", sha256: "6138886f088c97ed2c8475799a64462f877446d412a2ae2587eaef88984c0409" },
} as const;

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

async function file(kind: keyof typeof CIRCUIT): Promise<string> {
  const dir = join(home(), "circuit");
  mkdirSync(dir, { recursive: true });
  const { url, sha256 } = CIRCUIT[kind];
  const p = join(dir, `${sha256.slice(0, 12)}.${kind}`);
  if (existsSync(p) && sha(readFileSync(p)) === sha256) return p;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`couldn't download the ${kind} file (${r.status})`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (sha(b) !== sha256) throw new Error(`the downloaded ${kind} file doesn't match its expected hash; refusing to use it`);
  writeFileSync(p, b);
  return p;
}

export async function nodeProver(): Promise<Prover> {
  const [wasm, zkey] = await Promise.all([file("wasm"), file("zkey")]);
  const snarkjs: any = await import("snarkjs");
  return (input) => snarkjs.groth16.fullProve(input, wasm, zkey);
}
