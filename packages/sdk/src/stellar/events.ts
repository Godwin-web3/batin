// Pool event sync via Soroban RPC getEvents — the Stellar counterpart of the
// EVM SDK's fetchPoolEvents (chain.ts). Decodes the pool's contract events
// into the shape scan.ts consumes.
//
// Retention limit: public Soroban RPC keeps ~7 days (~120,960 ledgers) of
// events. If deployLedger has aged out, fetchStellarPoolEvents throws
// EventRetentionError instead of silently returning a partial tree — a
// production wallet needs an event archive/indexer (like the EVM SDK's
// PoolEventCache archive) or its own RPC with longer retention.
import * as StellarSdk from "@stellar/stellar-sdk";
import { fromBE } from "../bytes.ts";
import type { StellarConfig } from "./config.ts";
import { MAX_ARCHIVE_EVENTS, MAX_POOL_LEAVES } from "../constants.ts";

export class EventRetentionError extends Error {
  fromLedger: number;
  oldestLedger: number;
  constructor(fromLedger: number, oldestLedger: number) {
    super(
      `pool events from ledger ${fromLedger} have aged out of RPC retention ` +
      `(oldest available ${oldestLedger}); use an archive/indexer or a longer-retention RPC`,
    );
    this.name = "EventRetentionError";
    this.fromLedger = fromLedger;
    this.oldestLedger = oldestLedger;
  }
}

const asBytes = (v: unknown): Uint8Array =>
  v instanceof Uint8Array ? new Uint8Array(v) : new Uint8Array((v as ArrayLike<number>) ?? []);
const asField = (v: unknown): bigint => fromBE(asBytes(v));

export type StellarPoolEvent =
  | { type: "deposit_pending"; ledger: number; txHash: string; id: string; depositId: bigint;
      depositor: string; assetId: bigint; amount: bigint; c0: bigint; c1: bigint;
      enc0: Uint8Array; enc1: Uint8Array }
  | { type: "deposit_approved"; ledger: number; txHash: string; id: string;
      depositId: bigint; firstLeafIndex: bigint }
  | { type: "deposit_refunded"; ledger: number; txHash: string; id: string;
      depositId: bigint; depositor: string; assetId: bigint; amount: bigint }
  | { type: "new_commitment"; ledger: number; txHash: string; id: string;
      cm: bigint; leafIndex: number; enc: Uint8Array }
  | { type: "new_nullifier"; ledger: number; txHash: string; id: string; nullifier: bigint }
  | { type: "root_added"; ledger: number; txHash: string; id: string; root: bigint; nextIndex: bigint }
  | { type: "unshield"; ledger: number; txHash: string; id: string; recipient: string;
      assetId: bigint; amount: bigint; relayer: string | null; fee: bigint }
  | { type: "cctp_shield"; ledger: number; txHash: string; id: string; depositId: bigint;
      caller: string; amount: bigint; c0: bigint; c1: bigint };

/** The slice of Soroban RPC the sync needs (injectable for tests). A real
 *  @stellar/stellar-sdk rpc.Server satisfies this. */
export interface StellarRpcEvents {
  getEvents(req: {
    startLedger?: number;
    cursor?: string;
    filters: { type: string; contractIds: string[] }[];
    limit: number;
  }): Promise<{
    events: { id?: string; ledger: number; txHash: string; topic?: unknown[]; value?: unknown }[];
    cursor?: string;
    latestLedger: number;
    oldestLedger: number;
  }>;
}

/** Decode one raw RPC event ({topic: ScVal[], value: ScVal, ledger, txHash, id})
 *  into a normalized record, or null for events we don't track. Exported for tests. */
export function decodeStellarPoolEvent(ev: {
  id?: string; ledger: number; txHash: string; topic?: unknown[]; value?: unknown;
}): StellarPoolEvent | null {
  const topics = (ev.topic ?? []).map((t) => StellarSdk.scValToNative(t as never));
  const name = topics[0] as string;
  const data = (ev.value ? StellarSdk.scValToNative(ev.value as never) : {}) as Record<string, unknown>;
  const base = { ledger: ev.ledger, txHash: ev.txHash, id: ev.id ?? "" };
  switch (name) {
    case "deposit_pending":
      return { ...base, type: name, depositId: BigInt(topics[1] as bigint), depositor: topics[2] as string,
        assetId: BigInt(data.asset_id as bigint), amount: BigInt(data.amount as bigint),
        c0: asField(data.commitment0), c1: asField(data.commitment1),
        enc0: asBytes(data.encrypted_output0), enc1: asBytes(data.encrypted_output1) };
    case "deposit_approved":
      return { ...base, type: name, depositId: BigInt(topics[1] as bigint),
        firstLeafIndex: BigInt(data.first_leaf_index as bigint) };
    case "deposit_refunded":
      return { ...base, type: name, depositId: BigInt(topics[1] as bigint), depositor: topics[2] as string,
        assetId: BigInt(data.asset_id as bigint), amount: BigInt(data.amount as bigint) };
    case "new_commitment": {
      const leafIndex = Number(topics[2]);
      if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= MAX_POOL_LEAVES)
        throw new Error(`leaf index ${String(topics[2])} out of bounds: refusing (archive bound)`);
      return { ...base, type: name, cm: asField(topics[1]), leafIndex,
        enc: asBytes(data.encrypted_output) };
    }
    case "new_nullifier":
      return { ...base, type: name, nullifier: asField(topics[1]) };
    case "root_added":
      return { ...base, type: name, root: asField(topics[1]), nextIndex: BigInt(data.next_index as bigint) };
    case "unshield":
      return { ...base, type: name, recipient: topics[1] as string,
        assetId: BigInt(data.asset_id as bigint), amount: BigInt(data.amount as bigint),
        relayer: (data.relayer as string | null) ?? null, fee: BigInt((data.fee as bigint) ?? 0n) };
    case "cctp_shield":
      return { ...base, type: name, depositId: BigInt(topics[1] as bigint), caller: topics[2] as string,
        amount: BigInt(data.amount as bigint), c0: asField(data.commitment0), c1: asField(data.commitment1) };
    default:
      return null;
  }
}

export interface StellarPoolEvents {
  deposits: { id: bigint; depositor: string; assetId: bigint; amount: bigint;
    c0: bigint; c1: bigint; enc0: Uint8Array; enc1: Uint8Array; ledger: number; txHash: string }[];
  approved: { id: bigint; firstLeafIndex: bigint; ledger: number; txHash: string }[];
  refunded: { id: bigint; depositor: string; assetId: bigint; amount: bigint; ledger: number; txHash: string }[];
  commitments: { cm: bigint; leafIndex: number; enc: Uint8Array; ledger: number; txHash: string }[];
  nullifiers: bigint[];
  roots: { root: bigint; nextIndex: bigint; ledger: number; txHash: string }[];
  unshields: Extract<StellarPoolEvent, { type: "unshield" }>[];
  fromLedger: number;
  latestLedger: number | null;
  oldestLedger: number | null;
}

/**
 * Fetch every pool event from `fromLedger` (default config.deployLedger) to
 * the RPC's latest ledger, paginating by cursor. Throws EventRetentionError
 * when the start ledger has aged out of RPC retention — never a partial tree.
 */
/** Collect decoded events into StellarPoolEvents (shared RPC/archive path). */
export function collectStellarPoolEvents(
  rawEvents: { id?: string; ledger: number; txHash: string; topic?: unknown[]; value?: unknown }[],
  fromLedger: number, latestLedger: number | null = null,
): StellarPoolEvents {
  const out: StellarPoolEvents = {
    deposits: [], approved: [], refunded: [], commitments: [],
    nullifiers: [], roots: [], unshields: [], fromLedger,
    latestLedger, oldestLedger: fromLedger,
  };
  if (rawEvents.length > MAX_ARCHIVE_EVENTS)
    throw new Error(`event set too large (${rawEvents.length} > ${MAX_ARCHIVE_EVENTS}): refusing (archive bound)`);
  const seen = new Set<string>();
  for (const raw of rawEvents) {
    if (raw.id && seen.has(raw.id)) continue;
    if (raw.id) seen.add(raw.id);
    const e = decodeStellarPoolEvent(raw);
    if (!e) continue;
    if (e.type === "deposit_pending") out.deposits.push({ id: e.depositId, depositor: e.depositor, assetId: e.assetId, amount: e.amount, c0: e.c0, c1: e.c1, enc0: e.enc0, enc1: e.enc1, ledger: e.ledger, txHash: e.txHash });
    else if (e.type === "deposit_approved") out.approved.push({ id: e.depositId, firstLeafIndex: e.firstLeafIndex, ledger: e.ledger, txHash: e.txHash });
    else if (e.type === "deposit_refunded") out.refunded.push({ id: e.depositId, depositor: e.depositor, assetId: e.assetId, amount: e.amount, ledger: e.ledger, txHash: e.txHash });
    else if (e.type === "new_commitment") out.commitments.push({ cm: e.cm, leafIndex: e.leafIndex, enc: e.enc, ledger: e.ledger, txHash: e.txHash });
    else if (e.type === "new_nullifier") out.nullifiers.push(e.nullifier);
    else if (e.type === "root_added") out.roots.push({ root: e.root, nextIndex: e.nextIndex, ledger: e.ledger, txHash: e.txHash });
    else if (e.type === "unshield") out.unshields.push(e);
  }
  out.commitments.sort((a, b) => a.leafIndex - b.leafIndex);
  return out;
}

/** Archived raw events (base64 XDR topic/value, stellar-archive format) -> pool events. */
export function stellarPoolEventsFromRaw(
  raw: readonly { id: string; ledger: number; txHash: string; topic: string[]; value: string }[],
  fromLedger: number, latestLedger: number | null = null,
): StellarPoolEvents {
  const decoded = raw.map((ev) => ({
    id: ev.id, ledger: ev.ledger, txHash: ev.txHash,
    topic: ev.topic.map((t) => StellarSdk.xdr.ScVal.fromXDR(t, "base64")),
    value: StellarSdk.xdr.ScVal.fromXDR(ev.value, "base64"),
  }));
  return collectStellarPoolEvents(decoded, fromLedger, latestLedger);
}

export async function fetchStellarPoolEvents(
  cfg: StellarConfig, rpcServer: StellarRpcEvents,
  opts: { fromLedger?: number; limit?: number } = {},
): Promise<StellarPoolEvents> {
  const start = opts.fromLedger ?? cfg.deployLedger;
  const limit = opts.limit ?? 200;
  const filters = [{ type: "contract", contractIds: [cfg.pool] }];
  const out: StellarPoolEvents = {
    deposits: [], approved: [], refunded: [], commitments: [],
    nullifiers: [], roots: [], unshields: [], fromLedger: start,
    latestLedger: null, oldestLedger: null,
  };
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; ; page++) {
    if (page > 10_000) throw new Error("getEvents pagination runaway");
    const req = cursor ? { cursor, filters, limit } : { startLedger: start, filters, limit };
    const res = await rpcServer.getEvents(req);
    out.latestLedger = res.latestLedger;
    out.oldestLedger = res.oldestLedger;
    if (page === 0 && res.oldestLedger > start) throw new EventRetentionError(start, res.oldestLedger);
    for (const raw of res.events) {
      if (raw.id && seen.has(raw.id)) continue;
      if (raw.id) seen.add(raw.id);
      const e = decodeStellarPoolEvent(raw);
      if (!e) continue;
      if (e.type === "deposit_pending") {
        out.deposits.push({ id: e.depositId, depositor: e.depositor, assetId: e.assetId,
          amount: e.amount, c0: e.c0, c1: e.c1, enc0: e.enc0, enc1: e.enc1,
          ledger: e.ledger, txHash: e.txHash });
      } else if (e.type === "deposit_approved") {
        out.approved.push({ id: e.depositId, firstLeafIndex: e.firstLeafIndex, ledger: e.ledger, txHash: e.txHash });
      } else if (e.type === "deposit_refunded") {
        out.refunded.push({ id: e.depositId, depositor: e.depositor, assetId: e.assetId,
          amount: e.amount, ledger: e.ledger, txHash: e.txHash });
      } else if (e.type === "new_commitment") {
        out.commitments.push({ cm: e.cm, leafIndex: e.leafIndex, enc: e.enc, ledger: e.ledger, txHash: e.txHash });
      } else if (e.type === "new_nullifier") out.nullifiers.push(e.nullifier);
      else if (e.type === "root_added") {
        out.roots.push({ root: e.root, nextIndex: e.nextIndex, ledger: e.ledger, txHash: e.txHash });
      } else if (e.type === "unshield") out.unshields.push(e);
      // cctp_shield is tracked via its deposit_pending/new_commitment companions.
    }
    if (!res.cursor || res.cursor === cursor) break;
    // Bounded ledger window per call: short page != tip. Page to latest.
    const cursorLedger = Number(BigInt(String(res.cursor).split("-")[0]) >> 32n);
    if (res.latestLedger && cursorLedger >= res.latestLedger) break;
    cursor = res.cursor;
  }
  out.commitments.sort((a, b) => a.leafIndex - b.leafIndex);
  return out;
}
