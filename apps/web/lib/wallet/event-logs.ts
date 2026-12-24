// Pure pool-event log handling for the web wallet (audit H7): archives and
// the localStorage cache are untrusted HINTS, RPC is authoritative.
//
// Rules enforced here, before any leaf array is allocated from hint data:
//  - hard bounds: log count, leafIndex, argument/ciphertext sizes, shapes;
//  - same log key / leaf / deposit id with different content = conflict,
//    never first-write-wins (the hint is dropped, not merged);
//  - RPC overlap window wins outright: cached logs inside the re-read
//    window that RPC does not report are dropped (fake nullifier/deposit
//    logs included), and any such disagreement is reported as a conflict
//    so the caller drops the cache/hint and resyncs instead of persisting
//    or re-contributing poisoned logs.
// Bounds mirror packages/sdk/src/constants.ts (MAX_*); raise in lockstep.

export interface RawLog { k: string; b: number; i: number; e: string; a: Record<string, string>; tx: string }

export const MAX_EVENT_LOGS = 100_000; // one untrusted page/payload (Duke B-04)
export const MAX_EVENT_LEAVES = 2 ** 27; // depth-27 pool capacity
export const MAX_ARCHIVE_BODY_BYTES = 48 * 1024 * 1024;
const MAX_ARG_CHARS = 2 * 512 + 2; // ciphertexts are 113 bytes; headroom only
const EVENTS = new Set(["DepositPending", "DepositApproved", "DepositRefunded", "Shielded", "NewCommitment", "NewNullifier"]);
const DEC = /^\d{1,78}$/;
const ENC = /^0x(?:[0-9a-fA-F]{2})*$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const TX = /^0x[0-9a-fA-F]{64}$/;

const decBounded = (v: string | undefined, max: number) =>
  v !== undefined && DEC.test(v) && BigInt(v) < BigInt(max);
// bytes32 args (commitments, nullifiers) arrive from viem as 0x-hex, while
// older caches/contributions may hold decimal. Both are the same field;
// validateLogs normalises to decimal so fingerprints/conflict checks and
// every downstream BigInt() see one canonical form. (Rejecting hex here
// silently dropped every real archive/cache and failed every sync.)
const B32 = /^0x[0-9a-fA-F]{64}$/;
const b32Ok = (v: string | undefined) =>
  v !== undefined && (B32.test(v) || (DEC.test(v) && BigInt(v) < 2n ** 256n));
const B32_FIELDS = ["commitment", "commitment0", "commitment1", "nullifier"];
const encOk = (v: string | undefined) => v !== undefined && v.length <= MAX_ARG_CHARS && ENC.test(v);

function argsOk(l: RawLog): boolean {
  const x = l.a;
  switch (l.e) {
    case "DepositPending":
      return decBounded(x.id, MAX_EVENT_LEAVES) && ADDR.test(x.depositor ?? "")
        && DEC.test(x.assetId ?? "") && DEC.test(x.amount ?? "")
        && b32Ok(x.commitment0) && b32Ok(x.commitment1)
        && encOk(x.encryptedOutput0) && encOk(x.encryptedOutput1);
    case "Shielded":
      return ADDR.test(x.depositor ?? "") && DEC.test(x.assetId ?? "") && DEC.test(x.amount ?? "")
        && decBounded(x.firstLeafIndex, MAX_EVENT_LEAVES) && (x.outputCount === undefined || decBounded(x.outputCount, 3))
        && b32Ok(x.commitment0) && b32Ok(x.commitment1)
        && encOk(x.encryptedOutput0) && encOk(x.encryptedOutput1);
    case "DepositApproved":
      return decBounded(x.id, MAX_EVENT_LEAVES) && decBounded(x.firstLeafIndex, MAX_EVENT_LEAVES);
    case "DepositRefunded":
      return decBounded(x.id, MAX_EVENT_LEAVES) && ADDR.test(x.depositor ?? "")
        && DEC.test(x.assetId ?? "") && DEC.test(x.amount ?? "");
    case "NewCommitment":
      return b32Ok(x.commitment) && decBounded(x.leafIndex, MAX_EVENT_LEAVES) && encOk(x.encryptedOutput);
    case "NewNullifier":
      return b32Ok(x.nullifier);
    default:
      return false;
  }
}

export const logFingerprint = (l: RawLog) => JSON.stringify([l.b, l.i, l.e, l.a, l.tx]);
const byPosition = (x: RawLog, y: RawLog) => x.b - y.b || x.i - y.i;

/**
 * Validate + dedupe an untrusted log list. Returns sorted logs, or null if
 * anything is malformed, oversized, or self-conflicting (same key/leaf/
 * deposit with different content). Identical duplicates dedupe; a repeated
 * nullifier value keeps the earliest copy only.
 */
export function validateLogs(logs: unknown, opts: { minBlock?: number; maxBlock?: number; untrustedPage?: boolean } = {}): RawLog[] | null {
  if (!Array.isArray(logs) || (opts.untrustedPage && logs.length > MAX_EVENT_LOGS)) return null;
  const byKey = new Map<string, string>();
  const leafFp = new Map<string, string>();
  const depositFp = new Map<string, string>();
  const approvalFp = new Map<string, string>();
  const nullifiers = new Set<string>();
  const out: RawLog[] = [];
  for (const raw of logs as RawLog[]) {
    const l = raw;
    if (!l || typeof l !== "object" || typeof l.k !== "string" || l.k.length > 32
      || !Number.isInteger(l.b) || l.b < 0 || !Number.isInteger(l.i) || l.i < 0 || l.i > 100_000
      || l.k !== `${l.b}:${l.i}` || !EVENTS.has(l.e) || typeof l.tx !== "string" || !TX.test(l.tx)
      || !l.a || typeof l.a !== "object"
      || Object.values(l.a).some((v) => typeof v !== "string" || v.length > MAX_ARG_CHARS)
      || (opts.minBlock !== undefined && l.b < opts.minBlock)
      || (opts.maxBlock !== undefined && l.b > opts.maxBlock)
      || !argsOk(l))
      return null;
    for (const f of B32_FIELDS) if (l.a[f] !== undefined) l.a[f] = BigInt(l.a[f]).toString();
    const fp = logFingerprint(l);
    const prior = byKey.get(l.k);
    if (prior !== undefined) {
      if (prior !== fp) return null; // same position, different history
      continue;
    }
    if (l.e === "NewCommitment") {
      const leaf = `${l.a.commitment}:${l.a.encryptedOutput.toLowerCase()}`;
      const p = leafFp.get(l.a.leafIndex);
      if (p !== undefined && p !== leaf) return null; // conflicting leaf
      leafFp.set(l.a.leafIndex, leaf);
    }
    if (l.e === "DepositPending" || l.e === "Shielded") {
      const id = l.e === "DepositPending" ? `dep:${l.a.id}` : `sh:${l.a.firstLeafIndex}`;
      const dep = [l.a.depositor.toLowerCase(), l.a.assetId, l.a.amount, l.a.commitment0, l.a.commitment1,
        l.a.encryptedOutput0.toLowerCase(), l.a.encryptedOutput1.toLowerCase()].join(":");
      const p = depositFp.get(id);
      if (p !== undefined && p !== dep) return null; // conflicting deposit
      depositFp.set(id, dep);
    }
    if (l.e === "DepositApproved") {
      const p = approvalFp.get(l.a.id);
      if (p !== undefined && p !== l.a.firstLeafIndex) return null;
      approvalFp.set(l.a.id, l.a.firstLeafIndex);
    }
    if (l.e === "NewNullifier") {
      if (nullifiers.has(l.a.nullifier)) continue;
      nullifiers.add(l.a.nullifier);
    }
    byKey.set(l.k, fp);
    out.push(l);
  }
  return out.sort(byPosition);
}

/** Contiguous leaves from validated logs, or null on a gap. Bounded: the
 *  leafIndex cap is checked again here so no caller can allocate from an
 *  unvalidated hint by mistake. */
export function leavesOfLogs(logs: readonly RawLog[]): bigint[] | null {
  const byIndex = new Map<number, bigint>();
  for (const l of logs) {
    if (l.e !== "NewCommitment") continue;
    const idx = Number(l.a.leafIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= MAX_EVENT_LEAVES) return null;
    const cm = BigInt(l.a.commitment);
    const prior = byIndex.get(idx);
    if (prior !== undefined && prior !== cm) return null;
    byIndex.set(idx, cm);
  }
  const leaves: bigint[] = [];
  for (let i = 0; i < byIndex.size; i++) {
    const cm = byIndex.get(i);
    if (cm === undefined) return null;
    leaves.push(cm);
  }
  return leaves;
}

/** Merge an archive hint into existing logs. Any conflict (same key/leaf/
 *  deposit, different content) drops the hint: returns null, existing logs
 *  untouched. Never first-write-wins. */
export function mergeHintLogs(existing: readonly RawLog[], hint: readonly RawLog[]): RawLog[] | null {
  return validateLogs([...existing, ...hint]);
}

/**
 * Apply an authoritative RPC re-read of [fromBlock, toBlock] over cached
 * logs: RPC copies replace cached copies at the same position, cached logs
 * inside the window that RPC does not report are dropped, and `conflict`
 * reports whether the cache disagreed with RPC at all (caller then drops
 * the cache/hint and resyncs rather than persisting the merged result).
 */
export function applyRpcWindow(
  cached: readonly RawLog[], rpc: readonly RawLog[], fromBlock: number, toBlock: number,
): { logs: RawLog[]; conflict: boolean } {
  const rpcByKey = new Map(rpc.map((l) => [l.k, l]));
  let conflict = false;
  const kept: RawLog[] = [];
  for (const l of cached) {
    if (l.b > toBlock) { conflict = true; continue; } // future log: not on this chain head
    if (l.b < fromBlock) { kept.push(l); continue; }
    const fresh = rpcByKey.get(l.k);
    if (!fresh) { conflict = true; continue; } // in window, not on chain: fake/reorged
    if (logFingerprint(fresh) !== logFingerprint(l)) conflict = true;
    // RPC copy is added below; cached copy never survives the window.
  }
  const merged = validateLogs([...kept, ...rpc]);
  // A semantic conflict between pre-window cache and RPC (e.g. same leaf,
  // different ciphertext at a different position) is also a conflict; the
  // caller drops everything and resyncs, so return the RPC window alone.
  if (!merged) return { logs: [...rpc].sort(byPosition), conflict: true };
  return { logs: merged, conflict };
}
