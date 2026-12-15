// Persisted JSON ledger with atomic writes.
//
// Every state change is written synchronously: write to a temp file in the
// same directory, fsync, then rename over the ledger. A crash therefore
// leaves either the old or the new ledger, never a torn one. Single-process
// only; if this ever runs multi-instance, this file must become a real DB
// with row locks (the quote state machine assumes one writer).
//
// Written 0600: quote terms, one-time addresses and stage state are not
// public data, even though note blindings/seeds/keys never enter this file
// (private-Stellar blindings derive from the solver seed + quote id).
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

export class Ledger {
  path: string;
  data: LedgerData;

  constructor(ledgerPath: string, initialInventory: Record<string, string> = {}) {
    this.path = ledgerPath;
    this.data = this.#load(initialInventory);
  }

  #load(initialInventory: Record<string, string>): LedgerData {
    let data: LedgerData;
    if (fs.existsSync(this.path)) {
      const raw = fs.readFileSync(this.path, "utf8");
      data = JSON.parse(raw) as LedgerData; // corrupt ledger = hard failure, never guess
      if (data.version !== 1 || typeof data.quotes !== "object" || typeof data.inventory !== "object") {
        throw new Error(`Ledger at ${this.path} has an unrecognised shape; refusing to start.`);
      }
      // Ledgers written before the real Sei watcher have no watcher state.
      data.watcher ??= { cursorBlock: null, seenCommitments: [], seenNullifiers: [] };
      data.watcher.seenCommitments ??= [];
      data.watcher.seenNullifiers ??= [];
      data.watcher.cursorBlock ??= null;
    } else {
      data = {
        version: 1,
        inventory: {},
        quotes: {},
        watcher: { cursorBlock: null, seenCommitments: [], seenNullifiers: [] },
      };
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
    if (changed || !fs.existsSync(this.path)) {
      this.data = data;
      this.save();
    }
    return data;
  }

  save(): void {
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
