// Read-only disclosure for an accountant or auditor. The owner exports the openings of the notes
// they received in a date range. Anyone holding the file can check each one against the chain:
// the commitment is recomputed from the opening and the owner's address and must sit at the stated
// leaf, in the stated block; the block's time must fall in the range; spent status is read from the
// pool. The file holds no spend key and no view key, so it can't move money and can't reveal notes
// outside the range. What it can't do: prove that nothing was left out, or that a "spent" flag
// belongs to the stated nullifier (the nullifier needs the spend key to recompute).
import type { PublicClient, Hex } from "viem";
import { parseAbiItem } from "viem";
import { noteCommitment } from "./poseidon.ts";
import { decodeAddress, encodeAddress, type AccountKeys } from "./keys.ts";
import { isSpent, DEPLOYMENT } from "./chain.ts";
import type { OwnedNote } from "./scan.ts";
import { b64url, fromB64url, utf8ToBytes } from "./bytes.ts";

export interface DisclosedNote {
  leafIndex: number;
  commitment: string;
  tokenId: string;
  amount: string;
  blinding: string;
  nullifier: string;
  block: string;
  /** Owner's own label (for example "received" or "change"). Not verifiable. */
  tag?: string;
}
export interface Disclosure {
  v: 1;
  type: "batin-disclosure";
  chainId: string;
  pool: string;
  address: string;
  from: string; // YYYY-MM-DD, inclusive, UTC
  to: string; // YYYY-MM-DD, inclusive, UTC
  createdAt: string;
  label?: string;
  notes: DisclosedNote[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const inRange = (timeMs: number, from: string, to: string) =>
  timeMs >= Date.parse(from + "T00:00:00Z") && timeMs < Date.parse(to + "T00:00:00Z") + 86_400_000;

/**
 * Builds a disclosure from scanned notes. `blockOf(commitment)` and `timeOf(block)` come from the
 * caller's event cache (block numbers) and RPC (block times). Links you sent are left out: they
 * are other people's money once claimed.
 */
export async function buildDisclosure(o: {
  keys: AccountKeys; notes: readonly OwnedNote[]; chainId?: bigint; pool?: string; from: string; to: string; label?: string;
  blockOf: (cm: bigint) => bigint | undefined; timeOf: (block: bigint) => Promise<number>; tagOf?: (n: OwnedNote) => string | undefined;
}): Promise<Disclosure> {
  if (!DAY.test(o.from) || !DAY.test(o.to) || o.from > o.to) throw new TypeError("from and to must be YYYY-MM-DD, from <= to");
  const address = encodeAddress({ ownerPub: o.keys.ownerPub, viewPub: o.keys.viewPub });
  const out: DisclosedNote[] = [];
  for (const n of o.notes) {
    if (n.kind !== "note") continue;
    const block = o.blockOf(n.commitment);
    if (block === undefined) continue;
    if (!inRange(await o.timeOf(block), o.from, o.to)) continue;
    out.push({
      leafIndex: n.leafIndex, commitment: n.commitment.toString(), tokenId: n.note.tokenId.toString(), amount: n.note.amount.toString(),
      blinding: n.note.blinding.toString(), nullifier: n.nullifier.toString(), block: block.toString(),
      ...(o.tagOf?.(n) ? { tag: o.tagOf(n) } : {}),
    });
  }
  out.sort((a, b) => a.leafIndex - b.leafIndex);
  assertNoDuplicateDisclosureNotes(out);
  return {
    v: 1, type: "batin-disclosure", chainId: String(o.chainId ?? DEPLOYMENT.chainId), pool: (o.pool ?? DEPLOYMENT.pool).toLowerCase(),
    address, from: o.from, to: o.to, createdAt: new Date().toISOString(), ...(o.label ? { label: o.label.slice(0, 80) } : {}), notes: out,
  };
}

export function encodeDisclosure(d: Disclosure): string {
  assertNoDuplicateDisclosureNotes(d.notes);
  return "bd1." + b64url(utf8ToBytes(JSON.stringify(d)));
}

/**
 * A disclosed note is one leaf in one pool. Repeating its leaf, commitment,
 * or nullifier must never multiply the verified total, even if the repeated
 * row changes an unverified field such as the amount.
 */
export function assertNoDuplicateDisclosureNotes(notes: readonly DisclosedNote[]): void {
  const leaves = new Set<number>();
  const commitments = new Set<string>();
  const nullifiers = new Set<string>();
  for (const n of notes) {
    if (!Number.isSafeInteger(n.leafIndex) || n.leafIndex < 0) throw new TypeError("bad disclosure leaf index");
    let commitment: string;
    let nullifier: string;
    try {
      // Canonicalize numeric strings so "001" cannot evade the duplicate check for "1".
      commitment = BigInt(n.commitment).toString();
      nullifier = BigInt(n.nullifier).toString();
    } catch {
      throw new TypeError("bad disclosure note identity");
    }
    if (leaves.has(n.leafIndex)) throw new TypeError(`duplicate disclosure leaf index ${n.leafIndex}`);
    if (commitments.has(commitment)) throw new TypeError("duplicate disclosure commitment");
    if (nullifiers.has(nullifier)) throw new TypeError("duplicate disclosure nullifier");
    leaves.add(n.leafIndex);
    commitments.add(commitment);
    nullifiers.add(nullifier);
  }
}

export function decodeDisclosure(s: string): Disclosure {
  const t = s.trim();
  const json = t.startsWith("{") ? t : new TextDecoder().decode(fromB64url(t.replace(/^.*#/, "").replace(/^bd1\./, "")));
  const d = JSON.parse(json);
  if (d?.v !== 1 || d?.type !== "batin-disclosure" || !Array.isArray(d.notes)) throw new TypeError("not a Batin disclosure");
  if (!DAY.test(d.from) || !DAY.test(d.to)) throw new TypeError("bad date range");
  decodeAddress(d.address);
  assertNoDuplicateDisclosureNotes(d.notes);
  return d as Disclosure;
}

/** Pure check: the opening and the address give the stated commitment. */
export function openingMatches(d: Disclosure, n: DisclosedNote): boolean {
  try {
    const a = decodeAddress(d.address);
    return noteCommitment({ tokenId: BigInt(n.tokenId), amount: BigInt(n.amount), ownerPub: a.ownerPub, blinding: BigInt(n.blinding) }) === BigInt(n.commitment);
  } catch { return false; }
}

export type NoteCheck = { leafIndex: number; ok: boolean; reason?: string; time?: string; spent?: boolean };
const NEW_COMMITMENT = parseAbiItem("event NewCommitment(bytes32 indexed commitment, uint256 indexed leafIndex, bytes encryptedOutput)");
const h32 = (x: bigint) => ("0x" + x.toString(16).padStart(64, "0")) as Hex;

/** Checks every note against the chain. Reads only; needs no key. */
export async function verifyDisclosure(d: Disclosure, client: PublicClient): Promise<NoteCheck[]> {
  // Reject duplicates before any chain read, including disclosures constructed
  // directly instead of passing through decodeDisclosure.
  assertNoDuplicateDisclosureNotes(d.notes);
  if (d.pool.toLowerCase() !== DEPLOYMENT.pool.toLowerCase() || BigInt(d.chainId) !== DEPLOYMENT.chainId) {
    return d.notes.map((n) => ({ leafIndex: n.leafIndex, ok: false, reason: "a different pool or chain" }));
  }
  const times = new Map<string, number>();
  const out: NoteCheck[] = [];
  for (const n of d.notes) {
    if (!openingMatches(d, n)) { out.push({ leafIndex: n.leafIndex, ok: false, reason: "the opening doesn't match the commitment for this address" }); continue; }
    try {
      const block = BigInt(n.block);
      const logs = await client.getLogs({ address: d.pool as Hex, event: NEW_COMMITMENT, args: { commitment: h32(BigInt(n.commitment)) }, fromBlock: block, toBlock: block });
      const hit = logs.find((l: any) => Number(l.args.leafIndex) === n.leafIndex);
      if (!hit) { out.push({ leafIndex: n.leafIndex, ok: false, reason: "not found on-chain at the stated block and leaf" }); continue; }
      if (!times.has(n.block)) times.set(n.block, Number((await client.getBlock({ blockNumber: block })).timestamp) * 1000);
      const t = times.get(n.block)!;
      if (!inRange(t, d.from, d.to)) { out.push({ leafIndex: n.leafIndex, ok: false, reason: "outside the stated date range", time: new Date(t).toISOString() }); continue; }
      const spent = await isSpent(client, BigInt(n.nullifier), d.pool as Hex);
      out.push({ leafIndex: n.leafIndex, ok: true, time: new Date(t).toISOString(), spent });
    } catch (e: any) {
      out.push({ leafIndex: n.leafIndex, ok: false, reason: "couldn't read the chain: " + String(e?.shortMessage ?? e?.message ?? e).slice(0, 120) });
    }
  }
  return out;
}
