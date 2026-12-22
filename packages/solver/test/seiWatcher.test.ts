// Sei watcher tests with mocked scan data (the QuoteScanner boundary), plus
// one test through the real SDK scan path: a note encrypted to the quote's
// one-time keys, found by scanEvents trial decryption.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Solver } from "../src/solver.ts";
import { MockPayoutAdapter } from "../src/payout.ts";
import { Ledger } from "../src/ledger.ts";
import {
  SeiPoolWatcher,
  ledgerWatcherStore,
  loadSolverSeed,
  quoteRef,
  type FoundNote,
  type QuoteScanner,
} from "../src/seiWatcher.ts";
import { invoiceKeys } from "../../sdk/src/invoice.ts";
import { decodeAddress, encodeAddress } from "../../sdk/src/keys.ts";
import { ASSET_USDC } from "../../sdk/src/constants.ts";
import { DEPLOYMENT } from "../../sdk/src/chain.ts";
import { scanEvents, type PoolEvents } from "../../sdk/src/scan.ts";
import { encryptNote, KIND_NOTE } from "../../sdk/src/noteenc.ts";
import { noteCommitment } from "../../sdk/src/poseidon.ts";
import type { SolverConfig } from "../src/config.ts";
import type { Quote } from "../src/types.ts";
import { DEST, makeConfig, waitForStatus } from "./helpers.ts";

// Fixed test seed (not a real secret; 32 bytes of 0x07).
const SEED = new Uint8Array(32).fill(7);

function note(opts: Partial<FoundNote> & { amount: bigint }): FoundNote {
  return {
    tokenId: ASSET_USDC,
    commitment: 0xabc123n,
    nullifier: 0xdef456n,
    spent: false,
    kind: "note",
    ...opts,
  };
}

/** Scanner that returns whatever notes the test sets, per quote id. */
class FakeScanner implements QuoteScanner {
  notesByQuote = new Map<string, FoundNote[]>();
  cursor = 123456n;
  async scan(_keys: unknown, quote: Quote): Promise<FoundNote[]> {
    return this.notesByQuote.get(quote.id) ?? [];
  }
  cursorBlock(): bigint {
    return this.cursor;
  }
}

function makeWatchedSolver(opts: {
  config?: SolverConfig;
  adapter?: MockPayoutAdapter;
  nowFn?: () => number;
} = {}) {
  const config = opts.config ?? makeConfig({ demoMode: false, watcherMode: "sdk" });
  const adapter = opts.adapter ?? new MockPayoutAdapter();
  const ledger = new Ledger(config.ledgerPath, config.inventory);
  const scanner = new FakeScanner();
  const watcher = new SeiPoolWatcher({
    seed: SEED,
    scanner,
    store: ledgerWatcherStore(ledger),
    pollMs: 0,
    log: () => {},
  });
  const solver = new Solver({
    config,
    payoutAdapter: adapter,
    seiWatcher: watcher,
    ledger,
    nowFn: opts.nowFn,
  });
  return { solver, adapter, config, ledger, scanner, watcher };
}

test("USDC token id is 2 in the SDK constants", () => {
  assert.equal(ASSET_USDC, 2n);
});

test("quoteRef fits the invoice ref rules and is deterministic", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(quoteRef(id), "xc-123e4567e89b12d3");
  assert.equal(quoteRef(id).length, 19);
  // invoiceKeys accepts it (ref regex max 24 chars) and is deterministic.
  const a = invoiceKeys(SEED, quoteRef(id));
  const b = invoiceKeys(SEED, quoteRef(id));
  assert.equal(a.ownerPub, b.ownerPub);
});

test("loadSolverSeed: hex env, 0x prefix, file, and refusals", () => {
  const hex = "07".repeat(32);
  assert.deepEqual(loadSolverSeed({ solverSeedHex: hex, solverSeedFile: null }), SEED);
  assert.deepEqual(loadSolverSeed({ solverSeedHex: "0x" + hex, solverSeedFile: null }), SEED);
  assert.throws(
    () => loadSolverSeed({ solverSeedHex: null, solverSeedFile: null }),
    /SOLVER_SEED_HEX or SOLVER_SEED_FILE/,
  );
  assert.throws(
    () => loadSolverSeed({ solverSeedHex: "abcd", solverSeedFile: null }),
    /32 bytes of hex/,
  );
});

test("one-time address is a real Batin address derived from seed + quote ref", async () => {
  const { solver } = makeWatchedSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  assert.equal(quote.batinReceivingAddressIsPlaceholder, false);
  assert.match(quote.invoiceRef ?? "", /^xc-[0-9a-f]{16}$/);
  assert.equal(quote.invoiceRef, quoteRef(quote.id));

  const keys = invoiceKeys(SEED, quote.invoiceRef as string);
  assert.equal(
    quote.batinReceivingAddress,
    encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub }),
  );
  const decoded = decodeAddress(quote.batinReceivingAddress);
  assert.equal(decoded.ownerPub, keys.ownerPub);

  // A second quote gets a different, unlinkable address.
  const other = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  assert.notEqual(other.batinReceivingAddress, quote.batinReceivingAddress);
});

test("matching note triggers payout exactly once; cursor and seen notes persist", async () => {
  const { solver, adapter, scanner, watcher, ledger } = makeWatchedSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "25000000" });

  // No note yet: poll does nothing.
  await watcher.pollOnce();
  assert.equal(solver.ledger.data.quotes[quote.id].status, "quoted");
  assert.equal(adapter.payments.size, 0);

  scanner.notesByQuote.set(quote.id, [note({ amount: 25000000n })]);
  await watcher.pollOnce();
  const paid = await waitForStatus(solver, quote.id, "paid");
  assert.equal(adapter.payments.size, 1);
  assert.equal(paid.seiClaim?.tokenId, "2");
  assert.equal(paid.seiClaim?.amount, "25000000");
  assert.match(paid.seiClaim?.noteCommitment ?? "", /^0x[0-9a-f]{64}$/);
  assert.equal(paid.seiClaim?.source, "sei-watcher");

  // Cursor + seen commitment/nullifier are in the persisted ledger.
  const onDisk = JSON.parse(fs.readFileSync(ledger.path, "utf8")) as {
    watcher: { cursorBlock: string; seenCommitments: string[]; seenNullifiers: string[] };
  };
  assert.equal(onDisk.watcher.cursorBlock, "123456");
  assert.equal(onDisk.watcher.seenCommitments.length, 1);
  assert.equal(onDisk.watcher.seenNullifiers.length, 1);

  // Polling again with the same note visible never pays twice.
  await watcher.pollOnce();
  await solver.processPending();
  assert.equal(adapter.payments.size, 1);
});

test("duplicate scan across a restart does not double-pay", async () => {
  const config = makeConfig({ demoMode: false, watcherMode: "sdk" });
  const adapter = new MockPayoutAdapter();
  const first = makeWatchedSolver({ config, adapter });
  const quote = await first.solver.createQuote({
    chainId: 84532,
    destinationAddress: DEST,
    amount: "10000000",
  });
  first.scanner.notesByQuote.set(quote.id, [note({ amount: 10000000n })]);
  await first.watcher.pollOnce();
  await waitForStatus(first.solver, quote.id, "paid");
  assert.equal(adapter.payments.size, 1);

  // Restart: fresh solver + watcher over the same ledger file. The scanner
  // still sees the same note (it is still in the pool history).
  const restarted = makeWatchedSolver({ config, adapter });
  await restarted.solver.recover();
  restarted.scanner.notesByQuote.set(quote.id, [note({ amount: 10000000n })]);
  restarted.watcher.watchQuote(
    restarted.solver.ledger.data.quotes[quote.id],
    (claim) => restarted.solver.handleClaimSeen(claim),
  );
  await restarted.watcher.pollOnce();
  await restarted.solver.processPending();
  assert.equal(adapter.payments.size, 1, "still exactly one payment after restart + rescan");
  assert.equal(restarted.solver.ledger.data.quotes[quote.id].status, "paid");
});

test("amount mismatch fails the quote, releases inventory, pays nothing", async () => {
  const { solver, adapter, scanner, watcher } = makeWatchedSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  scanner.notesByQuote.set(quote.id, [note({ amount: 9000000n })]);
  await watcher.pollOnce();
  const failed = solver.ledger.data.quotes[quote.id];
  assert.equal(failed.status, "failed");
  assert.match(failed.lastError ?? "", /does not match/);
  assert.equal(adapter.payments.size, 0);
  assert.equal(solver.ledger.inventoryFor(84532).available, "10000000000");
  assert.equal(solver.ledger.inventoryFor(84532).reserved, "0");
});

test("SEI note (tokenId 1) instead of USDC fails the quote", async () => {
  const { solver, adapter, scanner, watcher } = makeWatchedSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  scanner.notesByQuote.set(quote.id, [note({ amount: 10000000n, tokenId: 1n })]);
  await watcher.pollOnce();
  assert.equal(solver.ledger.data.quotes[quote.id].status, "failed");
  assert.match(solver.ledger.data.quotes[quote.id].lastError ?? "", /does not match quoted assetId 2/);
  assert.equal(adapter.payments.size, 0);
});

test("expired quote with a late note does not pay", async () => {
  let now = 1_700_000_000_000;
  const { solver, adapter, scanner, watcher } = makeWatchedSolver({ nowFn: () => now });
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });

  now += 601_000; // past the 600s TTL; the note only arrives now
  scanner.notesByQuote.set(quote.id, [note({ amount: 10000000n })]);
  await watcher.pollOnce();
  assert.equal(solver.ledger.data.quotes[quote.id].status, "expired");
  assert.equal(adapter.payments.size, 0);
  assert.equal(solver.ledger.inventoryFor(84532).available, "10000000000");
});

test("zero-amount padding notes and outgoing link notes are ignored", async () => {
  const { solver, adapter, scanner, watcher } = makeWatchedSolver();
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });
  scanner.notesByQuote.set(quote.id, [
    note({ amount: 0n, commitment: 1n, nullifier: 2n }),
    note({ amount: 10000000n, commitment: 3n, nullifier: 4n, kind: "link" }),
  ]);
  await watcher.pollOnce();
  assert.equal(solver.ledger.data.quotes[quote.id].status, "quoted");
  assert.equal(adapter.payments.size, 0);
});

test("real SDK scan path: note encrypted to the one-time keys is found and paid", async () => {
  const config = makeConfig({ demoMode: false, watcherMode: "sdk" });
  const adapter = new MockPayoutAdapter();
  const ledger = new Ledger(config.ledgerPath, config.inventory);

  // Scanner backed by the real SDK trial decryption over fabricated pool
  // events. The events are filled in after the quote exists, because the
  // note must be encrypted to that quote's one-time keys.
  const events: PoolEvents = { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] };
  const scanner: QuoteScanner = {
    async scan(keys) {
      const result = scanEvents(events, keys, DEPLOYMENT.chainId, DEPLOYMENT.pool);
      return result.notes.map((n) => ({
        tokenId: n.note.tokenId,
        amount: n.note.amount,
        commitment: n.commitment,
        nullifier: n.nullifier,
        spent: n.spent,
        kind: n.kind,
      }));
    },
    cursorBlock: () => 999n,
  };
  const watcher = new SeiPoolWatcher({
    seed: SEED,
    scanner,
    store: ledgerWatcherStore(ledger),
    pollMs: 0,
    log: () => {},
  });
  const solver = new Solver({ config, payoutAdapter: adapter, seiWatcher: watcher, ledger });
  const quote = await solver.createQuote({ chainId: 84532, destinationAddress: DEST, amount: "10000000" });

  // Build the pool event a real claim into the one-time address would make:
  // a USDC note owned by the one-time keys, encrypted to their view key.
  const keys = invoiceKeys(SEED, quote.invoiceRef as string);
  const blinding = 424242n;
  const cm = noteCommitment({
    tokenId: ASSET_USDC,
    amount: 10000000n,
    ownerPub: keys.ownerPub,
    blinding,
  });
  const enc = encryptNote(
    { kind: KIND_NOTE, tokenId: ASSET_USDC, amount: 10000000n, secret: blinding },
    keys.viewPub,
    { chainId: DEPLOYMENT.chainId, pool: DEPLOYMENT.pool, cm },
  );
  events.commitments.push({ cm, leafIndex: 0, enc: enc.output });

  await watcher.pollOnce();
  const paid = await waitForStatus(solver, quote.id, "paid");
  assert.equal(adapter.payments.size, 1);
  assert.equal(paid.seiClaim?.noteCommitment, "0x" + cm.toString(16).padStart(64, "0"));
});
