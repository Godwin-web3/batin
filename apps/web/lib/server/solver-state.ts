import "server-only";
// Durable solver state, zero-cost: no VPS, no tunnel. Preferred backend is
// Supabase free Postgres (real CAS via a version column, row locks available
// later, pg_cron can drive the tick). Fallback is Vercel Blob private store
// (ETag CAS) until a Supabase project + env exist. This replaces the solver
// process's local JSON files (quote ledger, shield registry/receipts/
// pending approvals) when those services run inside Vercel functions.
// Schema: supabase/migrations/20261222_solver_state.sql
//
// Concurrency: Blob ETag conditional writes (ifMatch) give compare-and-swap.
// mutateState() is read-modify-write with CAS retries, so two function
// instances cannot silently overwrite each other's quote/registry updates;
// the loser re-reads and re-applies. Money-moving steps additionally check
// on-chain state before acting (idempotent sweeps/payouts), and a lease
// (also CAS) serialises the periodic tick worker best-effort.
//
// Token: BATIN_SOLVER_STATE_BLOB_TOKEN, else the private backup store token
// (BATIN_BACKUP_BLOB_TOKEN), else BLOB_READ_WRITE_TOKEN. State is private:
// quote terms, shield registry and receipts must never be public blobs.
// Dev/test fallback: BATIN_SOLVER_STATE=file (or non-production) uses
// .data/solver-state/*.json with the same CAS semantics in-process.
import { put, get, BlobPreconditionFailedError } from "@vercel/blob";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export class StateConflictError extends Error {
  constructor(name: string) { super(`solver state "${name}" changed concurrently`); }
}

export interface StateDoc<T> { data: T; etag: string }

const PREFIX = "solver-state/v1";
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function blobToken(): string | null {
  return process.env.BATIN_SOLVER_STATE_BLOB_TOKEN?.trim()
    || process.env.BATIN_BACKUP_BLOB_TOKEN?.trim()
    || process.env.BLOB_READ_WRITE_TOKEN?.trim()
    || null;
}
function fileMode(): boolean {
  // Fail closed in production (audit medium): file state split-brains
  // across function instances, so BATIN_SOLVER_STATE=file is honoured
  // only outside production. Preview must not silently share the prod
  // Supabase project: it needs an explicit acknowledgement that its
  // state backend is a separate project.
  if (process.env.NODE_ENV === "production") return false;
  return process.env.BATIN_SOLVER_STATE === "file" || !blobToken();
}
function previewBlocked(): boolean {
  return process.env.VERCEL_ENV === "preview"
    && process.env.BATIN_SOLVER_STATE_PREVIEW_OK !== "1";
}
export function solverStateConfigured(): boolean {
  if (previewBlocked()) return false;
  return Boolean(supabaseConfig()) || Boolean(blobToken()) || fileMode();
}
export function solverStateSigningConfigured(): boolean {
  return Boolean(stateSigningSecret());
}
export function solverStateBackend(): "supabase" | "blob" | "file" | null {
  if (previewBlocked()) return null;
  if (supabaseConfig()) return "supabase";
  if (blobToken() && !fileMode()) return "blob";
  if (fileMode()) return "file";
  return null;
}

// --- Supabase Postgres (PostgREST, service-role only, no new dependency) ---
// Table solver_state(name text pk, data jsonb, version bigint, updated_at).
// CAS = UPDATE ... WHERE name=? AND version=? ; empty result = conflict.
// RLS is enabled with no anon/authenticated policies: only the service
// role (server env, never browser) can read/write quote/registry state.
function supabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.BATIN_SUPABASE_URL || process.env.SUPABASE_URL)?.trim().replace(/\/$/, "");
  const key = (process.env.BATIN_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!url || !key) return null;
  try { if (new URL(url).protocol !== "https:") return null; } catch { return null; }
  return { url, key };
}
async function supabaseFetch(cfg: { url: string; key: string }, pathQ: string, init: RequestInit): Promise<Response> {
  return fetch(`${cfg.url}/rest/v1/${pathQ}`, {
    ...init,
    headers: {
      apikey: cfg.key, authorization: `Bearer ${cfg.key}`,
      "content-type": "application/json", ...(init.headers ?? {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
}
async function supabaseRead<T>(name: string, cfg: { url: string; key: string }): Promise<StateDoc<T> | null> {
  const r = await supabaseFetch(cfg, `solver_state?name=eq.${encodeURIComponent(name)}&select=data,version`, { method: "GET" });
  if (!r.ok) throw new Error(`supabase solver_state read failed: ${r.status}`);
  const rows = await r.json() as { data: T; version: number }[];
  if (!rows.length) return null;
  return { data: rows[0].data, etag: String(rows[0].version) };
}
async function supabaseWrite<T>(name: string, data: T, cfg: { url: string; key: string }, ifMatch?: string): Promise<string> {
  if (ifMatch === undefined) {
    const r = await supabaseFetch(cfg, "solver_state", {
      method: "POST", headers: { prefer: "return=representation" },
      body: JSON.stringify({ name, data, version: 1 }),
    });
    if (r.status === 409) throw new StateConflictError(name);
    if (!r.ok) throw new Error(`supabase solver_state insert failed: ${r.status}`);
    return "1";
  }
  const version = Number(ifMatch);
  if (!Number.isSafeInteger(version)) throw new StateConflictError(name);
  const r = await supabaseFetch(cfg,
    `solver_state?name=eq.${encodeURIComponent(name)}&version=eq.${version}`, {
      method: "PATCH", headers: { prefer: "return=representation" },
      body: JSON.stringify({ data, version: version + 1, updated_at: new Date().toISOString() }),
    });
  if (!r.ok) throw new Error(`supabase solver_state update failed: ${r.status}`);
  const rows = await r.json() as unknown[];
  if (!rows.length) throw new StateConflictError(name);
  return String(version + 1);
}


// --- signed state (audit medium: state-store write = payout) ---
// Every doc is HMAC-signed when a secret is configured; a holder of the
// Blob/Supabase credentials alone cannot forge quote status/inventory.
// Unsigned legacy docs are accepted only until first rewrite, unless
// BATIN_SOLVER_STATE_REQUIRE_SIGNED=1 (set after migration).
function stateSigningSecret(): string | null {
  return process.env.BATIN_SOLVER_STATE_HMAC_SECRET?.trim()
    || process.env.SOLVER_HMAC_SECRET?.trim()
    || process.env.BATIN_SOLVER_HMAC_SECRET?.trim() || null;
}
function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
}
interface SignedDoc<T> { __batinSigned: 1; data: T; sig: string }
function signDoc<T>(name: string, data: T): T | SignedDoc<T> {
  const secret = stateSigningSecret();
  if (!secret) return data;
  const sig = createHmac("sha256", secret).update(name).update("\0").update(stableJson(data)).digest("hex");
  return { __batinSigned: 1, data, sig };
}
function unwrapDoc<T>(name: string, raw: unknown): T {
  const secret = stateSigningSecret();
  const signed = raw && typeof raw === "object"
    && (raw as SignedDoc<T>).__batinSigned === 1;
  if (signed) {
    if (!secret) throw new Error(`solver state "${name}" is signed but no signing secret is configured; refusing to read`);
    const doc = raw as SignedDoc<T>;
    const expected = createHmac("sha256", secret).update(name).update("\0")
      .update(stableJson(doc.data)).digest("hex");
    const a = Buffer.from(expected), b = Buffer.from(String(doc.sig ?? ""));
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error(`solver state "${name}" signature verification failed; refusing to act on forged state`);
    }
    return doc.data;
  }
  if (secret && process.env.BATIN_SOLVER_STATE_REQUIRE_SIGNED === "1") {
    throw new Error(`solver state "${name}" is unsigned and signed state is required; refusing to read`);
  }
  return raw as T;
}

function checkName(name: string): string {
  if (!NAME_RE.test(name)) throw new Error(`bad solver state name: ${name}`);
  return name;
}

// --- file fallback (dev/test only) ---
function filePath(name: string): string {
  return path.join(process.cwd(), ".data", "solver-state", `${name}.json`);
}
function fileRead<T>(name: string): StateDoc<T> | null {
  const p = filePath(name);
  if (!fs.existsSync(p)) return null;
  const raw = fs.readFileSync(p, "utf8");
  const doc = JSON.parse(raw) as { etag: string; data: T };
  return { data: doc.data, etag: doc.etag };
}
function fileWrite<T>(name: string, data: T, ifMatch?: string): string {
  const cur = fileRead(name);
  if (ifMatch !== undefined && cur?.etag !== ifMatch) throw new StateConflictError(name);
  if (ifMatch === undefined && cur) throw new StateConflictError(name);
  const etag = randomUUID();
  const p = filePath(name);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ etag, data }), { mode: 0o600 });
  fs.renameSync(tmp, p);
  return etag;
}

// --- Blob store ---
async function blobRead<T>(name: string, token: string): Promise<StateDoc<T> | null> {
  const r = await get(`${PREFIX}/${name}.json`, { access: "private", token, useCache: false });
  if (!r || r.statusCode !== 200) return null;
  const text = await new Response(r.stream).text();
  return { data: JSON.parse(text) as T, etag: r.blob.etag };
}
async function blobWrite<T>(name: string, data: T, token: string, ifMatch?: string): Promise<string> {
  try {
    const r = await put(`${PREFIX}/${name}.json`, JSON.stringify(data), {
      access: "private", token, contentType: "application/json",
      addRandomSuffix: false, cacheControlMaxAge: 0,
      // ifMatch implies allowOverwrite; without it, create-only semantics
      // come from allowOverwrite:false (fails if the doc already exists).
      ...(ifMatch !== undefined ? { ifMatch } : { allowOverwrite: false }),
    });
    return r.etag;
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError) throw new StateConflictError(name);
    // Create-only put over an existing blob also surfaces as a conflict.
    if (ifMatch === undefined && /already exists|precondition/i.test(String((e as Error)?.message ?? e))) {
      throw new StateConflictError(name);
    }
    throw e;
  }
}

export async function readState<T>(name: string): Promise<StateDoc<T> | null> {
  checkName(name);
  if (previewBlocked()) return null;
  const sb = supabaseConfig();
  const doc = sb ? await supabaseRead<unknown>(name, sb)
    : blobToken() && !fileMode() ? await blobRead<unknown>(name, blobToken()!)
    : fileMode() ? fileRead<unknown>(name)
    : null;
  if (!doc) return null;
  return { data: unwrapDoc<T>(name, doc.data), etag: doc.etag };
}

/** CAS write. ifMatch undefined = create-only. Returns the new etag. */
export async function writeState<T>(name: string, data: T, ifMatch?: string): Promise<string> {
  checkName(name);
  if (previewBlocked()) {
    throw new Error("solver state is disabled in preview until BATIN_SOLVER_STATE_PREVIEW_OK=1 confirms a separate state project");
  }
  const signed = signDoc(name, data);
  const sb = supabaseConfig();
  if (sb) return supabaseWrite(name, signed, sb, ifMatch);
  const token = blobToken();
  if (token && !fileMode()) return blobWrite(name, signed, token, ifMatch);
  if (fileMode()) return fileWrite(name, signed, ifMatch);
  throw new Error("solver state store is not configured (no Supabase/Blob backend; file mode is disabled in production)");
}

/**
 * Read-modify-write with CAS retries. fn receives the current data (or
 * init() when absent) and returns the next data, or null to skip writing.
 * fn must be pure/idempotent: it may run again after a conflict.
 */
export async function mutateState<T>(
  name: string,
  init: () => T,
  fn: (data: T) => T | null,
  retries = 5,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const cur = await readState<T>(name);
    const base = cur ? cur.data : init();
    const next = fn(structuredClone(base));
    if (next === null) return base;
    try {
      await writeState(name, next, cur?.etag);
      return next;
    } catch (e) {
      if (e instanceof StateConflictError && attempt < retries) continue;
      throw e;
    }
  }
}

interface LeaseDoc { owner: string; expiresAt: number; fence?: number }
export interface LeaseHandle { owner: string; fence: number; expiresAt: number }

/**
 * Best-effort single-writer lease for the tick worker. CAS makes takeover
 * of an expired lease atomic; a live lease blocks other instances. The
 * lease is an optimisation against duplicate work — every money step must
 * still be idempotent on-chain if two ticks ever overlap.
 */
export async function acquireLeaseFenced(name: string, ttlMs: number): Promise<LeaseHandle | null> {
  const owner = randomUUID();
  const now = Date.now();
  try {
    const cur = await readState<LeaseDoc>(`lease-${name}`);
    if (cur && cur.data.expiresAt > now && cur.data.owner) return null;
    // Fence increases monotonically on every takeover: a stale holder
    // with an older fence can never renew or pass a money-step check.
    const fence = (cur?.data.fence ?? 0) + 1;
    const expiresAt = now + ttlMs;
    await writeState(`lease-${name}`, { owner, expiresAt, fence }, cur?.etag);
    return { owner, fence, expiresAt };
  } catch (e) {
    if (e instanceof StateConflictError) return null;
    throw e;
  }
}
export async function acquireLease(name: string, ttlMs: number): Promise<string | null> {
  return (await acquireLeaseFenced(name, ttlMs))?.owner ?? null;
}

/** Renew a live lease. False = lost (taken over / fence moved on). */
export async function renewLease(
  name: string, owner: string, fence: number, ttlMs: number,
): Promise<boolean> {
  try {
    const cur = await readState<LeaseDoc>(`lease-${name}`);
    if (!cur || cur.data.owner !== owner || (cur.data.fence ?? 0) !== fence) return false;
    await writeState(`lease-${name}`,
      { owner, expiresAt: Date.now() + ttlMs, fence }, cur.etag);
    return true;
  } catch (e) {
    if (e instanceof StateConflictError) return false;
    throw e;
  }
}

/** Fencing check before a money step: this exact holder+fence is live. */
export async function assertLease(
  name: string, owner: string, fence: number,
): Promise<boolean> {
  const cur = await readState<LeaseDoc>(`lease-${name}`).catch(() => null);
  return Boolean(cur && cur.data.owner === owner
    && (cur.data.fence ?? 0) === fence && cur.data.expiresAt > Date.now());
}

export async function releaseLease(name: string, owner: string, fence?: number): Promise<void> {
  try {
    const cur = await readState<LeaseDoc>(`lease-${name}`);
    if (cur?.data.owner === owner && (fence === undefined || (cur.data.fence ?? 0) === fence)) {
      await writeState(`lease-${name}`,
        { owner: "", expiresAt: 0, fence: cur.data.fence ?? 0 }, cur.etag);
    }
  } catch { /* lease expiry is the backstop */ }
}
