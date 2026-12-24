// Names live in the canonical BatinNames registry on Base. This file only
// reads that contract, whichever chain the user is paying from.
// Claim/move authority is the auth key (never the view key); reserved
// official names are constructor-seeded and cannot be claimed.
import { createPublicClient, http, type PublicClient } from "viem";
import { baseSepolia } from "viem/chains";
import { addressFromName, decodeAddress, normalizeTag, parseTag } from "@batin/sdk";
import { NAMES_REGISTRY } from "@/lib/config";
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
      { name: "authX", type: "uint256" },
      { name: "authY", type: "uint256" },
      { name: "sigRx", type: "uint256" },
      { name: "sigRy", type: "uint256" },
      { name: "sigS", type: "uint256" },
    ],
    outputs: [],
  },
  {
    type: "event", name: "NameClaimed",
    inputs: [
      { name: "node", type: "bytes32", indexed: true },
      { name: "name", type: "string" },
      { name: "ownerPub", type: "uint256" },
      { name: "viewX", type: "uint256" },
      { name: "viewY", type: "uint256" },
    ],
  },
  {
    type: "event", name: "NameMoved",
    inputs: [
      { name: "node", type: "bytes32", indexed: true },
      { name: "name", type: "string" },
      { name: "ownerPub", type: "uint256" },
      { name: "viewX", type: "uint256" },
      { name: "viewY", type: "uint256" },
    ],
  },
  {
    type: "function", name: "resolveAuth", stateMutability: "view",
    inputs: [{ name: "name", type: "string" }],
    outputs: [
      { name: "authX", type: "uint256" },
      { name: "authY", type: "uint256" },
    ],
  },
  {
    type: "function", name: "isReserved", stateMutability: "view",
    inputs: [{ name: "name", type: "string" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

const NAME_EVENTS = [NAMES_ABI[2], NAMES_ABI[3]] as const;

let _base: PublicClient | null = null;
/** Canonical registry client (Base). The legacy Sei client argument kept
 *  in signatures below is ignored for names: one registry everywhere. */
export function namesClient(): PublicClient {
  return (_base ??= createPublicClient({
    chain: baseSepolia, transport: http(NAMES_REGISTRY.rpc, { retryCount: 2, timeout: 15_000 }),
  }) as PublicClient);
}

export async function readName(_client: PublicClient, raw: string): Promise<string | null> {
  const name = normalizeTag(raw);
  const out = await namesClient().readContract({
    address: NAMES_REGISTRY.address, abi: NAMES_ABI, functionName: "resolve", args: [name],
  }) as readonly [bigint, bigint, bigint];
  if (out[1] === 0n && out[2] === 0n) return null;
  return addressFromName(out[0], out[1], out[2]);
}

const CHUNK = 9000n;

/** The name this Batin address currently holds, or null. One address, one name. */
export async function ownName(_client: PublicClient, address: string): Promise<string | null> {
  const client = namesClient();
  const want = decodeAddress(address);
  const from = BigInt(NAMES_REGISTRY.fromBlock);
  const latest = await client.getBlockNumber();
  const held = new Map<string, { owner: bigint; x: bigint; y: bigint }>();
  for (let a = from; a <= latest; a += CHUNK) {
    const b = a + CHUNK - 1n > latest ? latest : a + CHUNK - 1n;
    const logs = await client.getLogs({
      address: NAMES_REGISTRY.address, events: NAME_EVENTS, fromBlock: a, toBlock: b,
    });
    for (const log of logs) {
      if (log.eventName !== "NameClaimed" && log.eventName !== "NameMoved") continue;
      const args = log.args;
      if (args.name == null || args.ownerPub == null || args.viewX == null || args.viewY == null) continue;
      held.set(args.name, { owner: args.ownerPub, x: args.viewX, y: args.viewY });
    }
  }
  for (const [name, r] of held) {
    if (r.owner === want.ownerPub && r.x === want.viewPub[0] && r.y === want.viewPub[1]) return name;
  }
  return null;
}

/** A batin1 address, a tag link, or a name. A name in the Base registry wins over a tag link this phone remembers. */
export async function resolvePayee(client: PublicClient, input: string): Promise<Payee> {
  const raw = input.trim();
  if (raw.startsWith("batin1") || parseTag(raw)) {
    const local = lookupPayee(raw);
    // Never silently overwrite a saved @name (TagConflict propagates).
    if (local.tag) rememberTag(local.tag);
    return { ...local, source: local.tag ? "tag" : "address" };
  }
  let name: string;
  try { name = normalizeTag(raw); }
  catch { throw new Error("Paste a batin1 address, a tag link, or a name."); }
  let rpcFailed = false;
  try {
    const on = await readName(client, name);
    if (on) return { address: on, name, tag: null, source: "chain" };
  } catch { rpcFailed = true; }
  const saved = findTag(name);
  if (saved) {
    // A saved tag may be paid, but if the chain could not be read the
    // caller must say so: the name may have moved on-chain since.
    return { address: saved.address, name, tag: null, source: rpcFailed ? "tag-fallback" : "tag" };
  }
  throw new Error(rpcFailed
    ? "Couldn't check that name in the Base registry just now, and this device has no saved tag for it. Try again."
    : "That name is not claimed yet.");
}
