// Seed-derived Stellar deposit account (Add/shield). Same Batin seed ->
// same G... account on every device; secret never leaves device. This is a
// public funding account only: shield from it, don't keep savings on it —
// its address is linkable to deposits (like Sei entry account).
import * as StellarSdk from "@stellar/stellar-sdk";
import { sha256 } from "@noble/hashes/sha2.js";
import type { StellarKeypair } from "./pool.ts";

export function deriveStellarDepositKeypair(seed: Uint8Array): StellarKeypair {
  if (!(seed instanceof Uint8Array) || seed.length < 16) throw new TypeError("seed required");
  const domain = new TextEncoder().encode("batin-stellar-deposit-v1\0");
  const buf = new Uint8Array(domain.length + seed.length);
  buf.set(domain); buf.set(seed, domain.length);
  return StellarSdk.Keypair.fromRawEd25519Seed(sha256(buf) as never) as StellarKeypair;
}
