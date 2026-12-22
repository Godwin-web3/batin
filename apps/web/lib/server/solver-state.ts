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
import { randomUUID } from "node:crypto";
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
  return process.env.BATIN_SOLVER_STATE === "file"
    || (!blobToken() && process.env.NODE_ENV !== "production");
}
export function solverStateConfigured(): boolean {
  return Boolean(supabaseConfig()) || Boolean(blobToken()) || fileMode();
}
export function solverStateBackend(): "supabase" | "blob" | "file" | null {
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
  const sb = supabaseConfig();
  if (sb) return supabaseRead<T>(name, sb);
  const token = blobToken();
  if (token && !fileMode()) return blobRead<T>(name, token);
  if (fileMode()) return fileRead<T>(name);
  return null;
}

/** CAS write. ifMatch undefined = create-only. Returns the new etag. */
export async function writeState<T>(name: string, data: T, ifMatch?: string): Promise<string> {
  checkName(name);
  const sb = supabaseConfig();
  if (sb) return supabaseWrite(name, data, sb, ifMatch);
  const token = blobToken();
  if (token && !fileMode()) return blobWrite(name, data, token, ifMatch);
  if (fileMode()) return fileWrite(name, data, ifMatch);
  throw new Error("solver state store is not configured (no Blob token)");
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

interface LeaseDoc { owner: string; expiresAt: number }

/**
 * Best-effort single-writer lease for the tick worker. CAS makes takeover
 * of an expired lease atomic; a live lease blocks other instances. The
 * lease is an optimisation against duplicate work — every money step must
 * still be idempotent on-chain if two ticks ever overlap.
 */
export async function acquireLease(name: string, ttlMs: number): Promise<string | null> {
  const owner = randomUUID();
  const now = Date.now();
  try {
    const cur = await readState<LeaseDoc>(`lease-${name}`);
    if (cur && cur.data.expiresAt > now) return null;
    await writeState(`lease-${name}`, { owner, expiresAt: now + ttlMs }, cur?.etag);
    return owner;
  } catch (e) {
    if (e instanceof StateConflictError) return null;
    throw e;
  }
}
export async function releaseLease(name: string, owner: string): Promise<void> {
  try {
    const cur = await readState<LeaseDoc>(`lease-${name}`);
    if (cur?.data.owner === owner) {
      await writeState(`lease-${name}`, { owner: "", expiresAt: 0 }, cur.etag);
    }
  } catch { /* lease expiry is the backstop */ }
}
