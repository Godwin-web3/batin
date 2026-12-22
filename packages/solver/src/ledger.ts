// Persisted JSON ledger with atomic writes.
//
// File mode (standalone solver process): every state change is written
// synchronously: write to a temp file in the same directory, fsync, then
// rename over the ledger. A crash therefore leaves either the old or the
// new ledger, never a torn one. Single-process only.
//
// Hydrated mode (serverless, e.g. Vercel functions + Blob CAS): the caller
// supplies the current LedgerData plus an async `persist` hook. save()
// snapshots the data and queues the hook (serialised, in order); persist()
// awaits the queue and rethrows any failure. The Solver awaits persist()
// at every point where an external action is about to depend on the state
// (quote issued, claim seen, `paying` transition, adapter stage/intent
// patches, payout broadcast hash), so a function killed mid-payout leaves
// durable state that recovery can reconcile instead of paying twice.
// Concurrency across instances is the caller's job (lease + CAS in the
// persist hook); the state machine still assumes one writer at a time.
//
// Written 0600 in file mode: quote terms, one-time addresses and stage
// state are not public data, even though note blindings/seeds/keys never
// enter this file (private-Stellar blindings derive from the solver seed
// + quote id).
//
// Shape:
// {
//   version: 1,
//   inventory: { [chainId]: { available, reserved, paidOut } },  // base-unit strings
//   quotes: { [quoteId]: quote },
//   watcher: { cursorBlock, seenCommitments, seenNullifiers }
// }

import fs from "node:fs";
import path from "node:path";
import type { Inventory, LedgerData } from "./types.ts";

export interface LedgerOptions {
  /** Hydrated ledger data (serverless). Null/absent = start empty (or load
   *  the file when no persist hook is given). */
  data?: LedgerData | null;
  /** Async durable write for hydrated mode. Receives an immutable snapshot;
   *  calls are serialised in save() order. Throwing surfaces via persist(). */
  persist?: (data: LedgerData) => Promise<void>;
  /** Read-only hydration (chains/quote reads): save() is a no-op so a read
   *  never CAS-writes or conflicts with the single writer. */
  readOnly?: boolean;
}

function emptyLedger(): LedgerData {
  return {
    version: 1,
    inventory: {},
    quotes: {},
    watcher: { cursorBlock: null, seenCommitments: [], seenNullifiers: [] },
    creationBudget: { windowStart: 0, count: 0, perClient: {} },
  };
}

function normalise(data: LedgerData, where: string): LedgerData {
  if (!data || data.version !== 1 || typeof data.quotes !== "object" || typeof data.inventory !== "object") {
    throw new Error(`Ledger at ${where} has an unrecognised shape; refusing to start.`);
  }
  // Ledgers written before the real Sei watcher have no watcher state.
  data.watcher ??= { cursorBlock: null, seenCommitments: [], seenNullifiers: [] };
  data.watcher.seenCommitments ??= [];
  data.watcher.seenNullifiers ??= [];
  data.watcher.cursorBlock ??= null;
  data.creationBudget ??= { windowStart: 0, count: 0, perClient: {} };
  data.creationBudget.perClient ??= {};
  return data;
}

export class Ledger {
  path: string;
  data: LedgerData;
  #persistHook: ((data: LedgerData) => Promise<void>) | null;
  #readOnly: boolean;
  #queue: Promise<void> = Promise.resolve();
  #queueError: unknown = null;
  #pending = 0;

  constructor(
    ledgerPath: string,
    initialInventory: Record<string, string> = {},
    opts: LedgerOptions = {},
  ) {
    this.path = ledgerPath;
    this.#persistHook = opts.persist ?? null;
    this.#readOnly = Boolean(opts.readOnly);
    this.data = this.#load(initialInventory, opts);
  }

  #load(initialInventory: Record<string, string>, opts: LedgerOptions): LedgerData {
    let data: LedgerData;
    let fresh = false;
    if (opts.data !== undefined) {
      // Hydrated mode: never touch the filesystem.
      data = opts.data ? normalise(structuredClone(opts.data), "hydrated state") : emptyLedger();
      fresh = !opts.data;
    } else if (this.#persistHook) {
      data = emptyLedger();
      fresh = true;
    } else if (fs.existsSync(this.path)) {
      const raw = fs.readFileSync(this.path, "utf8");
      data = normalise(JSON.parse(raw) as LedgerData, this.path); // corrupt = hard failure, never guess
    } else {
      data = emptyLedger();
      fresh = true;
    }
    // Seed inventory for chains not yet in the ledger. Once a chain exists
    // in the ledger, the ledger is authoritative across restarts; changing
    // INVENTORY_<chainId> later does not top it up (see README).
    let changed = false;
    for (const [chainId, amount] of Object.entries(initialInventory)) {
      if (!data.inventory[chainId]) {
        data.inventory[chainId] = { available: String(amount), reserved: "0", paidOut: "0" };
        changed = true;
      }
    }
    if (changed || fresh) {
      this.data = data;
      this.save();
    }
    return data;
  }

  save(): void {
    if (this.#readOnly) return;
    if (this.#persistHook) {
      const snapshot = structuredClone(this.data);
      const hook = this.#persistHook;
      this.#pending += 1;
      this.#queue = this.#queue
        .then(() => hook(snapshot))
        .then(
          () => { this.#pending -= 1; },
          (err) => { this.#pending -= 1; this.#queueError ??= err; },
        );
      return;
    }
    const dir = path.dirname(this.path);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.ledger.${process.pid}.tmp`);
    const fd = fs.openSync(tmp, "w", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.data, null, 2) + "\n");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, this.path);
    fs.chmodSync(this.path, 0o600);
  }

  /**
   * Await every queued hydrated write. Throws the first persist failure
   * (e.g. a CAS conflict: another writer won, this snapshot is stale and
   * must not be acted on). No-op in file mode, where save() is durable.
   */
  async persist(): Promise<void> {
    await this.#queue;
    if (this.#queueError) {
      const err = this.#queueError;
      this.#queueError = null;
      throw err;
    }
  }

  /** True when a hydrated write is queued/in flight (diagnostics/tests). */
  get persistPending(): boolean {
    return this.#pending > 0;
  }

  inventoryFor(chainId: number): Inventory {
    return this.data.inventory[String(chainId)] ?? { available: "0", reserved: "0", paidOut: "0" };
  }

  ensureInventory(chainId: number): Inventory {
    const key = String(chainId);
    if (!this.data.inventory[key]) {
      this.data.inventory[key] = { available: "0", reserved: "0", paidOut: "0" };
    }
    return this.data.inventory[key];
  }
}
