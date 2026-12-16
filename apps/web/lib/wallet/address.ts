// Strict destination-address validation, per chain. Lesson from Gloam's
// address-validation bug (1,575 USDC sent to undeployed Starknet addresses
// from an EVM-format input): a wrong-format address must be blocked in
// plain words before anything is quoted, proved or sent — never discovered
// after the transfer. Checks: exact length, charset, EIP-55 checksum for
// mixed-case EVM, StrKey CRC16 checksum for Stellar, zero address, and
// cross-format rejection (EVM address on Stellar and vice versa).
import { isAddress } from "viem";
import * as StellarSdk from "@stellar/stellar-sdk";

export type DestChain = "sei" | "base" | "elysium" | "bnb" | "stellar";
const NAME: Record<DestChain, string> = {
  sei: "Sei", base: "Base", elysium: "Elysium", bnb: "BNB", stellar: "Stellar",
};

const looksStellar = (a: string) => /^[GCM][A-Z2-7]{20,}$/.test(a);
const looksEvm = (a: string) => /^0x[0-9a-fA-F]+$/.test(a);

/** Null when `addr` is a valid EVM destination for `chain`; else plain error. */
export function evmAddressProblem(addr: string, chain: Exclude<DestChain, "stellar">): string | null {
  const a = addr.trim();
  const name = NAME[chain];
  if (!a) return `Enter the ${name} address to send to.`;
  if (looksStellar(a))
    return `That is a Stellar address, not a ${name} address. Sending ${name} money there would lose it. Paste a ${name} address starting with 0x.`;
  if (a.startsWith("batin1"))
    return `That is a Batin private address, not a public ${name} address. Use Send for private payments, or paste a ${name} address starting with 0x.`;
  if (!a.startsWith("0x"))
    return `That doesn't look like a ${name} address. It should start with 0x and have 40 characters after it.`;
  if (a.length !== 42)
    return `That ${name} address is ${a.length < 42 ? "too short" : "too long"} (${a.length} characters, should be 42). Check nothing was cut off or added when pasting.`;
  if (!/^0x[0-9a-fA-F]{40}$/.test(a))
    return `That ${name} address has characters that aren't hex (0-9, a-f). Check the paste and try again.`;
  if (/^0x0{40}$/i.test(a))
    return "That is the zero address. Money sent there is burned forever. Paste the receiver's real address.";
  // EIP-55: mixed-case addresses carry a checksum; a typo breaks it.
  if (!isAddress(a, { strict: true }))
    return `That ${name} address fails its checksum — a character was probably mistyped or changed. Copy it again from the receiver, don't retype it.`;
  return null;
}

/** Null when `addr` is a valid Stellar account destination; else plain error. */
export function stellarAddressProblem(addr: string): string | null {
  const a = addr.trim();
  if (!a) return "Enter the Stellar address to send to.";
  if (looksEvm(a))
    return "That is an EVM address (0x…), not a Stellar address. Sending Stellar money there would lose it — this exact mistake has cost people thousands. Paste a Stellar address starting with G.";
  if (a.startsWith("batin1"))
    return "That is a Batin private address, not a public Stellar address. Use a private payment, or paste a Stellar address starting with G.";
  if (a.startsWith("C") && a.length === 56)
    return "That is a Stellar contract address (starts with C), not an account. Paste the receiver's account address starting with G.";
  if (!a.startsWith("G"))
    return "That doesn't look like a Stellar address. It starts with G and is 56 characters long.";
  if (a.length !== 56)
    return `That Stellar address is ${a.length < 56 ? "too short" : "too long"} (${a.length} characters, should be 56). Check nothing was cut off or added when pasting.`;
  if (!/^G[A-Z2-7]{55}$/.test(a))
    return "That Stellar address has characters Stellar doesn't use (only A-Z and 2-7, uppercase). Check the paste and try again.";
  try { StellarSdk.StrKey.decodeEd25519PublicKey(a); }
  catch { return "That Stellar address fails its checksum — a character was probably mistyped or changed. Copy it again from the receiver, don't retype it."; }
  return null;
}

export function destinationProblem(addr: string, chain: DestChain): string | null {
  return chain === "stellar" ? stellarAddressProblem(addr) : evmAddressProblem(addr, chain);
}

export const isValidEvmAddress = (a: string): boolean => evmAddressProblem(a, "sei") === null;
export const isValidStellarAddress = (a: string): boolean => stellarAddressProblem(a) === null;

/**
 * Parse a pasted/scanned destination: strips ethereum: URIs and query
 * params, rejects anything that isn't exactly one address for the chain.
 * Returns { address } or { problem } in plain words.
 */
export function parseDestination(raw: string, chain: DestChain): { address: string } | { problem: string } {
  let a = raw.trim();
  const uri = /^(?:ethereum|sei|base|bnb|stellar):([^?@\s]+)(?:@\d+)?(?:\?.*)?$/i.exec(a);
  if (uri) a = uri[1].trim();
  if (/\s/.test(a)) return { problem: "That paste has spaces in it — it looks like more than one thing. Paste only the address." };
  const problem = destinationProblem(a, chain);
  return problem ? { problem } : { address: a };
}
