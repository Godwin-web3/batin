// Names live in BatinNames on Sei. This file only reads that contract.
import type { PublicClient } from "viem";
import { addressFromName, normalizeTag, parseTag } from "@batin/sdk";
import { CONTRACTS } from "@/lib/config";
import { findTag, lookupPayee, rememberTag, type Payee } from "@/lib/wallet/tags";

export const NAMES_ABI = [
  {
    type: "function", name: "resolve", stateMutability: "view",
    inputs: [{ name: "name", type: "string" }],
    outputs: [
      { name: "ownerPub", type: "uint256" },
      { name: "viewX", type: "uint256" },
      { name: "viewY", type: "uint256" },
    ],
  },
  {
    type: "function", name: "claim", stateMutability: "nonpayable",
    inputs: [
      { name: "name", type: "string" },
      { name: "ownerPub", type: "uint256" },
      { name: "viewX", type: "uint256" },
      { name: "viewY", type: "uint256" },
      { name: "sigRx", type: "uint256" },
      { name: "sigRy", type: "uint256" },
      { name: "sigS", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

export const namesLive = () => CONTRACTS.names !== "0x0000000000000000000000000000000000000000";

export async function readName(client: PublicClient, raw: string): Promise<string | null> {
  if (!namesLive()) return null;
  const name = normalizeTag(raw);
  const out = await client.readContract({
    address: CONTRACTS.names, abi: NAMES_ABI, functionName: "resolve", args: [name],
  }) as readonly [bigint, bigint, bigint];
  if (out[1] === 0n && out[2] === 0n) return null;
  return addressFromName(out[0], out[1], out[2]);
}

/** A batin1 address, a tag link, or a name. A name on Sei wins over a tag link this phone remembers. */
export async function resolvePayee(client: PublicClient, input: string): Promise<Payee> {
  const raw = input.trim();
  if (raw.startsWith("batin1") || parseTag(raw)) {
    const local = lookupPayee(raw);
    if (local.tag) rememberTag(local.tag);
    return local;
  }
  let name: string;
  try { name = normalizeTag(raw); }
  catch { throw new Error("Paste a batin1 address, a tag link, or a name."); }
  try {
    const on = await readName(client, name);
    if (on) return { address: on, name, tag: null };
  } catch { /* the RPC failed; a tag already on this phone can still be paid */ }
  const saved = findTag(name);
  if (saved) return { address: saved.address, name, tag: null };
  throw new Error(namesLive() ? "That name is not on Sei." : "Paste a batin1 address, or a tag this phone has opened.");
}
