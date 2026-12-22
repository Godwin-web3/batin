// Serverless shield-address state, core logic (no Next/server-only
// imports, so it is unit-testable).
//
// Why a wrapper instead of an async store refactor of ShieldAddresses:
// that class is 958 lines of money-moving sweep logic with synchronous
// file persistence woven through register/sweep/pending/receipts.
// Rewriting it async risks the solver process for no behaviour gain.
// Instead the serverless wrapper hydrates one durable state document to
// a private /tmp directory (same three JSON files the solver uses),
// runs the unchanged class for one bounded operation, and persists
// back with compare-and-swap. The merge below is what makes that safe
// when a registration lands while a sweep tick is in flight: neither
// writer may silently overwrite the other.
import { timingSafeEqual } from "node:crypto";

export interface ShieldMetaDoc {
  cursor: number;
  registrations: number[];
  perReceiver: Record<string, number[]>;
  backoff: Record<string, { streak: number; nextAt: number }>;
  intents: Record<string, { receiver: string; chain: string; addr: string; at: number }>;
}
export const emptyShieldMeta = (): ShieldMetaDoc =>
  ({ cursor: 0, registrations: [], perReceiver: {}, backoff: {}, intents: {} });

export interface ShieldStateDoc {
  version: 1;
  entries: any[];   // shield-addresses.json: receiver -> vaults/slots
  pending: any[];   // shield-pending-approvals.json
  receipts: any[];  // shield-receipts.json (per-receiver capped)
  meta?: ShieldMetaDoc; // shield-meta.json: cursor/budgets/backoff/intents
  updatedAt?: string;
}

export const emptyShieldState = (): ShieldStateDoc =>
  ({ version: 1, entries: [], pending: [], receipts: [], meta: emptyShieldMeta() });

/** Tolerate absent/legacy shapes: a bare entries array (the solver file
 *  format) migrates to a full doc with empty pending/receipts. */
export function normalizeShieldState(raw: unknown): ShieldStateDoc {
  if (Array.isArray(raw)) return { version: 1, entries: raw, pending: [], receipts: [], meta: emptyShieldMeta() };
  if (!raw || typeof raw !== "object") return emptyShieldState();
  const r = raw as Record<string, unknown>;
  return {
    version: 1,
    entries: Array.isArray(r.entries) ? r.entries : [],
    pending: Array.isArray(r.pending) ? r.pending : [],
    receipts: Array.isArray(r.receipts) ? r.receipts : [],
    meta: { ...emptyShieldMeta(), ...((r.meta as object) ?? {}) },
    ...(typeof r.updatedAt === "string" ? { updatedAt: r.updatedAt } : {}),
  };
}

function stable(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
}
export const shieldStateEqual = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** Same-receiver conflict (e.g. slot expired in one writer while a fresh
 *  slot was added in the other): union slots by id, preferring the side
 *  that changed each slot vs base; counters only move forward. */
function mergeEntry(current: any, base: any, local: any): any {
  const baseSlots = new Map((base?.slots ?? []).map((s: any) => [s.id, s]));
  const slots = new Map<string, any>();
  for (const s of current.slots ?? []) slots.set(s.id, s);
  for (const s of local.slots ?? []) {
    const cur = slots.get(s.id);
    if (!cur || !shieldStateEqual(s, baseSlots.get(s.id))) slots.set(s.id, s);
  }
  const standingGen = Math.max(current.standingGen ?? 0, local.standingGen ?? 0);
  const winner = (local.standingGen ?? 0) >= (current.standingGen ?? 0) ? local : current;
  return {
    ...current, ...local,
    vaults: winner.vaults,
    escrowSlot: winner.escrowSlot,
    legacyVaults: winner.legacyVaults,
    standingGen: standingGen || undefined,
    nextEscrowSlot: Math.max(current.nextEscrowSlot ?? 1, local.nextEscrowSlot ?? 1),
    slots: [...slots.values()],
  };
}

/**
 * Three-way merge for CAS persist. `base` is the doc this writer
 * hydrated, `local` its result, `current` what is stored now (possibly
 * advanced by another writer). Changes local made vs base are applied
 * onto current; untouched records keep current's version, so a
 * concurrent registration/receipt/pending entry is never clobbered.
 * Pending deletions apply only when current still holds the base
 * version (a concurrent stage change wins and retries next tick —
 * approval/fee-settle retries are idempotent on-chain). Receipts union
 * by (receiver, chain, tx): a receipt is a fact, never deleted.
 */
export function mergeShieldState(
  currentRaw: unknown, baseRaw: unknown, localRaw: unknown,
): ShieldStateDoc {
  const current = normalizeShieldState(currentRaw);
  const base = normalizeShieldState(baseRaw);
  const local = normalizeShieldState(localRaw);

  const baseEntries = new Map(base.entries.map((e: any) => [e.receiver, e]));
  const entries = new Map<string, any>(current.entries.map((e: any) => [e.receiver, e]));
  // Deletions (H5): local removed an entry it had; apply only when
  // current still holds the base version (concurrent change wins).
  const localReceivers = new Set(local.entries.map((e: any) => e.receiver));
  for (const [receiver, b] of baseEntries) {
    if (!localReceivers.has(receiver) && shieldStateEqual(entries.get(receiver), b)) {
      entries.delete(receiver);
    }
  }
  for (const e of local.entries) {
    const b = baseEntries.get(e.receiver);
    if (b && shieldStateEqual(e, b)) continue; // untouched: keep current
    const cur = entries.get(e.receiver);
    entries.set(e.receiver, !cur || shieldStateEqual(cur, b) ? e : mergeEntry(cur, b, e));
  }

  const pKey = (p: any) => `${p.chain}:${p.id}`;
  const basePending = new Map(base.pending.map((p: any) => [pKey(p), p]));
  const pending = new Map<string, any>(current.pending.map((p: any) => [pKey(p), p]));
  for (const p of local.pending) {
    const b = basePending.get(pKey(p));
    if (b && shieldStateEqual(p, b)) continue;
    pending.set(pKey(p), p);
  }
  const localPendingKeys = new Set(local.pending.map(pKey));
  for (const [k, b] of basePending) {
    if (!localPendingKeys.has(k) && shieldStateEqual(pending.get(k), b)) pending.delete(k);
  }

  const rKey = (r: any) => `${r.receiver}|${r.chain}|${r.tx}`;
  const receipts = new Map<string, any>();
  for (const r of [...current.receipts, ...local.receipts]) receipts.set(rKey(r), r);

  // Per-receiver receipt cap: global-cap eviction by an attacker is gone.
  const byReceiver = new Map<string, any[]>();
  for (const r of [...receipts.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    const list = byReceiver.get(r.receiver) ?? [];
    list.push(r);
    byReceiver.set(r.receiver, list.slice(-100));
  }
  const cappedReceipts = [...byReceiver.values()].flat()
    .sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-5000);
  // Meta merge: budgets union, backoff/intents latest-wins, cursor max.
  const cm = current.meta ?? emptyShieldMeta();
  const lm = local.meta ?? emptyShieldMeta();
  const perReceiver: Record<string, number[]> = {};
  for (const src of [cm.perReceiver, lm.perReceiver]) {
    for (const [k, v] of Object.entries(src ?? {})) {
      perReceiver[k] = [...new Set([...(perReceiver[k] ?? []), ...v])].sort((a, b) => a - b);
    }
  }
  const backoff = { ...(cm.backoff ?? {}) };
  for (const [k, v] of Object.entries(lm.backoff ?? {})) {
    if (!backoff[k] || v.nextAt > backoff[k].nextAt) backoff[k] = v;
  }
  const intents = { ...(cm.intents ?? {}) };
  for (const [k, v] of Object.entries(lm.intents ?? {})) {
    if (!intents[k] || v.at > intents[k].at) intents[k] = v;
  }
  // Intents local cleared (sweep landed) and current unchanged: clear.
  const bm = base.meta ?? emptyShieldMeta();
  for (const k of Object.keys(bm.intents ?? {})) {
    if (!(k in (lm.intents ?? {})) && shieldStateEqual(intents[k], bm.intents[k])) {
      delete intents[k];
    }
  }
  return {
    version: 1,
    entries: [...entries.values()],
    pending: [...pending.values()],
    receipts: cappedReceipts,
    meta: {
      cursor: Math.max(cm.cursor ?? 0, lm.cursor ?? 0),
      registrations: [...new Set([...(cm.registrations ?? []), ...(lm.registrations ?? [])])]
        .sort((a, b) => a - b),
      perReceiver, backoff, intents,
    },
    updatedAt: new Date().toISOString(),
  };
}

/** Env hex parsers: return null (unconfigured) rather than throwing, so
 *  a missing/malformed secret disables the serverless shield cleanly and
 *  the route falls back to the solver proxy. Never log the value. */
export function parseHexKey(raw: string | undefined | null): `0x${string}` | null {
  const v = raw?.trim();
  if (!v) return null;
  const k = v.startsWith("0x") ? v : `0x${v}`;
  return /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as `0x${string}`) : null;
}
export function parseSeedHex(raw: string | undefined | null): Uint8Array | null {
  const v = raw?.trim().replace(/^0x/, "");
  if (!v || !/^[0-9a-fA-F]{64}$/.test(v)) return null;
  return new Uint8Array(Buffer.from(v, "hex"));
}

/** Constant-time secret compare for CRON_SECRET / receipts secret.
 *  Empty expected secret never matches (fail closed). */
export function secretEqual(got: string | null | undefined, want: string | null | undefined): boolean {
  if (!got || !want) return false;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Global tick throttle decision (the claim itself is a CAS write). */
export function tickDue(lastAt: number, now: number, minIntervalMs: number): boolean {
  return !Number.isFinite(lastAt) || lastAt <= 0 || now - lastAt >= minIntervalMs;
}
