// Encrypted activity-log sync, v1. The device activity log (links sent, QR notes, deposits,
// take-backs) used to live only in one browser's localStorage, so restoring the wallet on a
// second device brought back the balance but an empty Activity feed. This seals the log and
// stores ONLY ciphertext server-side, keyed like passkey backup.
//
// Key material is the wallet seed — the same material passkey backup seals — because the seed
// is present on every unlock (passkey, passphrase, file restore) and at every log append,
// while a PRF output exists only at the passkey moment. All derivations are HKDF-SHA256 with
// distinct domain-separated infos, so none of these values can stand in for another, or for
// the on-device localKey:
//   lookupId   = b64url(HKDF(seed, salt="batin/activity-sync/v1", info="lookup", L=32))
//   writeToken = b64url(HKDF(seed, salt="batin/activity-sync/v1", info="write-auth", L=32))
//   sealKey    = HKDF(seed, salt="batin/activity-sync/v1", info="seal", L=32)
// The server stores sha256(writeToken) bound on first write (same store logic as backup);
// it never sees the seed, the seal key, or any entry. Entries can contain bearer link URLs,
// so ciphertext-only is not optional: anyone holding the seed could spend those links anyway,
// and nobody else can read them.
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { b64url, fromB64url, utf8ToBytes, randomBytes } from "./bytes.ts";

export interface ActivitySyncBlob {
  format: "batin-activity-sync";
  version: 1;
  updatedAt: string;
  iv: string;
  ct: string;
}

/** Entries are opaque JSON objects here; the app owns the Activity shape. */
export type ActivityEntry = Record<string, unknown> & { at?: string; kind?: string };

export const ACTIVITY_SYNC_MAX_ENTRIES = 200;
/** Ciphertext ceiling: 200 entries with bearer URLs fit well inside this. */
export const ACTIVITY_SYNC_MAX_CT_BYTES = 192 * 1024;

const SALT = utf8ToBytes("batin/activity-sync/v1");
const AD = utf8ToBytes("batin-activity-sync-v1");

function derive(seed: Uint8Array, info: string): Uint8Array {
  if (seed.length !== 32) throw new TypeError("seed must be 32 bytes");
  return hkdf(sha256, seed, SALT, utf8ToBytes(info), 32);
}

/** Unguessable store key for this wallet's activity log. Reveals nothing about the seed. */
export function activitySyncLookupId(seed: Uint8Array): string {
  return b64url(derive(seed, "lookup"));
}

/** Proof-of-seed token for writes. Never stored raw server-side. */
export function activitySyncWriteToken(seed: Uint8Array): string {
  return b64url(derive(seed, "write-auth"));
}

async function aesGcm(mode: "encrypt" | "decrypt", key: Uint8Array, iv: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, "AES-GCM", false, [mode]);
  const params = { name: "AES-GCM", iv: iv as BufferSource, additionalData: AD as BufferSource, tagLength: 128 };
  const out = mode === "encrypt"
    ? await crypto.subtle.encrypt(params, k, data as BufferSource)
    : await crypto.subtle.decrypt(params, k, data as BufferSource);
  return new Uint8Array(out);
}

/** Seal entries for upload. Newest-first, capped; the blob carries no plaintext. */
export async function sealActivitySync(
  entries: readonly ActivityEntry[],
  seed: Uint8Array,
): Promise<{ lookupId: string; writeToken: string; blob: ActivitySyncBlob }> {
  const capped = mergeActivityEntries(entries, []);
  const iv = randomBytes(12);
  const pt = utf8ToBytes(JSON.stringify(capped));
  const blob: ActivitySyncBlob = {
    format: "batin-activity-sync",
    version: 1,
    updatedAt: new Date().toISOString(),
    iv: b64url(iv),
    ct: b64url(await aesGcm("encrypt", derive(seed, "seal"), iv, pt)),
  };
  const bad = validateActivitySyncBlob(blob);
  if (bad) throw new Error(`activity log too large to sync: ${bad}`);
  return { lookupId: activitySyncLookupId(seed), writeToken: activitySyncWriteToken(seed), blob };
}

/** Unseal a fetched blob. Throws if the seed is wrong or the blob was tampered with. */
export async function openActivitySync(
  blob: ActivitySyncBlob,
  seed: Uint8Array,
): Promise<ActivityEntry[]> {
  const bad = validateActivitySyncBlob(blob);
  if (bad) throw new Error(bad);
  const pt = await aesGcm("decrypt", derive(seed, "seal"), fromB64url(blob.iv), fromB64url(blob.ct));
  const parsed = JSON.parse(new TextDecoder().decode(pt));
  if (!Array.isArray(parsed)) throw new Error("activity sync blob did not contain a log");
  return parsed.filter((e) => e && typeof e === "object") as ActivityEntry[];
}

const B64URL = /^[A-Za-z0-9_-]+$/;
function b64urlBytes(s: unknown): number {
  if (typeof s !== "string" || !B64URL.test(s)) return -1;
  try { return fromB64url(s).length; } catch { return -1; }
}

/** Shape check shared by client and server. Returns a refusal reason, or null when valid. */
export function validateActivitySyncBlob(blob: unknown): string | null {
  if (!blob || typeof blob !== "object") return "activity blob is not an object";
  const b = blob as Record<string, unknown>;
  if (b.format !== "batin-activity-sync" || b.version !== 1) return "unknown activity format";
  if (typeof b.updatedAt !== "string" || b.updatedAt.length > 40 || Number.isNaN(Date.parse(b.updatedAt))) return "bad updatedAt";
  if (b64urlBytes(b.iv) !== 12) return "bad iv";
  const ct = b64urlBytes(b.ct);
  if (ct < 16 || ct > ACTIVITY_SYNC_MAX_CT_BYTES) return "bad ciphertext size";
  if (Object.keys(b).length > 5) return "unexpected fields";
  return null;
}

/** lookupId is b64url(32 bytes): 43 chars. Anything else never reaches the store. */
export function isActivitySyncId(s: unknown): s is string {
  return typeof s === "string" && s.length === 43 && B64URL.test(s) && b64urlBytes(s) === 32;
}

/**
 * Identity of an entry for union merge. A tx hash identifies the on-chain action (kind+chain
 * included: one hash can be both a deposit and its approval on different rows). Hashless
 * entries fall back to their full visible shape, timestamp included.
 */
export function activityEntryId(e: ActivityEntry): string {
  const hash = typeof e.hash === "string" && e.hash ? e.hash.toLowerCase() : "";
  if (hash) return `h|${e.kind ?? ""}|${e.chain ?? "sei"}|${hash}`;
  return ["s", e.at ?? "", e.kind ?? "", e.chain ?? "", e.asset ?? "", e.amount ?? "", e.to ?? "", e.note ?? "", e.link ?? ""].join("|");
}

/**
 * Union merge across devices: every entry from either side, no duplicates, newest first,
 * capped. Same identity with different detail (e.g. one copy carries the bearer link URL):
 * the richer copy wins. Deterministic, so two devices merging the same pair agree.
 */
export function mergeActivityEntries(
  a: readonly ActivityEntry[],
  b: readonly ActivityEntry[],
): ActivityEntry[] {
  const byId = new Map<string, ActivityEntry>();
  for (const e of [...a, ...b]) {
    if (!e || typeof e !== "object") continue;
    const id = activityEntryId(e);
    const prev = byId.get(id);
    if (!prev || richness(e) > richness(prev)) byId.set(id, e);
  }
  return [...byId.values()]
    .sort((x, y) => String(y.at ?? "").localeCompare(String(x.at ?? "")) || activityEntryId(x).localeCompare(activityEntryId(y)))
    .slice(0, ACTIVITY_SYNC_MAX_ENTRIES);
}

function richness(e: ActivityEntry): number {
  return Object.values(e).filter((v) => v !== undefined && v !== null && v !== "").length
    + (typeof e.link === "string" && e.link ? 100 : 0);
}

// Re-exported shape guard for the server store: sha256 of the write token, hex.
export function activitySyncWriteTokenHash(token: string): string {
  return [...sha256(utf8ToBytes(token))].map((x) => x.toString(16).padStart(2, "0")).join("");
}

