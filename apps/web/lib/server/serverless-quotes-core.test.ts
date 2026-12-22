import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planQuotesEnv, loadQuotesConfig, QuotesService,
  type QuotesStateStore,
} from "./serverless-quotes-core.ts";
import { Solver } from "../../../../packages/solver/src/solver.ts";
import type { Ledger } from "../../../../packages/solver/src/ledger.ts";
import type {
  ClaimSeenEvent, LedgerData, PayoutAdapter, Quote,
} from "../../../../packages/solver/src/types.ts";

const DEST = "0x1111111111111111111111111111111111111111";
const KEY = "0x" + "11".repeat(32);

class FakeStore implements QuotesStateStore {
  doc: { data: LedgerData; etag: string } | null = null;
  lease: { owner: string; expiresAt: number } | null = null;
  failNextWrite = false;
  writes = 0;
  async read() {
    return this.doc ? { data: structuredClone(this.doc.data), etag: this.doc.etag } : null;
  }
  async write(data: LedgerData, etag?: string): Promise<string> {
    if (this.failNextWrite) {
      this.failNextWrite = false;
      const e = new Error('solver state "quotes-ledger" changed concurrently');
      e.name = "StateConflictError";
      throw e;
    }
    if ((this.doc?.etag ?? undefined) !== etag) {
      const e = new Error('solver state "quotes-ledger" changed concurrently');
      e.name = "StateConflictError";
      throw e;
    }
    this.writes += 1;
    const next = `etag-${this.writes}`;
    this.doc = { data: structuredClone(data), etag: next };
    return next;
  }
  async acquireLease(ttlMs: number): Promise<string | null> {
    if (this.lease && this.lease.expiresAt > Date.now()) return null;
    const owner = `owner-${Math.random()}`;
    this.lease = { owner, expiresAt: Date.now() + ttlMs };
    return owner;
  }
  async releaseLease(owner: string): Promise<void> {
    if (this.lease?.owner === owner) this.lease = null;
  }
}

function makeService(opts: {
  inventory?: string;
  payout?: PayoutAdapter;
  ttlSeconds?: number;
} = {}) {
  const plan = planQuotesEnv({
    SOLVER_HMAC_SECRET: "test-hmac-secret",
    BATIN_SOLVER_SEED_HEX: "22".repeat(32),
    BATIN_SOLVER_PAYOUT_KEY: KEY,
    INVENTORY_84532: opts.inventory ?? "100000000",
    QUOTE_TTL_SECONDS: String(opts.ttlSeconds ?? 600),
  }, { stateConfigured: true });
  assert.equal(plan.configured, true);
  const config = loadQuotesConfig(plan);
  const store = new FakeStore();
  const claims = new Set<string>(); // quote ids whose Sei note "landed"
  const pays: { to: string; amount: string }[] = [];
  const payoutAdapter: PayoutAdapter = opts.payout ?? {
    async pay(req) {
      pays.push({ to: req.to, amount: req.amount });
      await req.onBroadcast?.("0x" + "ab".repeat(32));
      return { txHash: "0x" + "ab".repeat(32) };
    },
    async getTxStatus() { return "confirmed"; },
  };
  const service = new QuotesService({
    store,
    config,
    makeRuntime: (ledger: Ledger) => {
      const watched = new Map<string, { quote: Quote; cb: (c: ClaimSeenEvent) => Promise<Quote> }>();
      const watcher = {
        async createReceivingAddress(draft: { quoteId: string }) {
          return { address: `batin1fake${draft.quoteId.slice(0, 8)}`, viewKeyRef: null, isPlaceholder: false, ref: "xc-fake" };
        },
        watchQuote(quote: Quote, cb: (c: ClaimSeenEvent) => Promise<Quote>) {
          watched.set(quote.id, { quote, cb });
        },
        stop() {},
        async pollOnce() {
          let scanned = 0;
          for (const [id, w] of [...watched]) {
            scanned += 1;
            if (claims.has(id) && w.quote.status === "quoted") {
              await w.cb({ quoteId: id, amount: w.quote.amountIn, tokenId: "2", source: "test" });
            }
          }
          return scanned;
        },
      };
      const solver = new Solver({
        config, payoutAdapter, seiWatcher: watcher as never, ledger, autoProcess: false,
      });
      return { solver, watcher: watcher as never };
    },
  });
  return { service, store, claims, pays, config };
}

const quoteInput = (amount = "10000000") => ({
  chainId: 84532, destinationAddress: DEST, amount,
});

test("env plan: core gating, BATIN_SOLVER_* translation, honest mode reasons", () => {
  const empty = planQuotesEnv({}, { stateConfigured: false });
  assert.equal(empty.configured, false);
  assert.ok(empty.coreMissing.includes("SOLVER_HMAC_SECRET"));
  assert.ok(empty.coreMissing.includes("BATIN_SOLVER_SEED_HEX"));
  assert.ok(empty.coreMissing.includes("BATIN_SOLVER_PAYOUT_KEY"));
  assert.equal(empty.modes.public.enabled, false);
  assert.match(empty.modes["private-base"].reason!, /not configured/);

  const core = {
    SOLVER_HMAC_SECRET: "s", BATIN_SOLVER_SEED_HEX: "22".repeat(32),
    BATIN_SOLVER_PAYOUT_KEY: KEY, INVENTORY_84532: "1000",
  };
  const plan = planQuotesEnv(core, { stateConfigured: true });
  assert.equal(plan.configured, true);
  assert.equal(plan.configEnv.SOLVER_PAYOUT_PRIVATE_KEY, KEY);
  assert.equal(plan.configEnv.SOLVER_SEED_HEX, "22".repeat(32));
  assert.equal(plan.configEnv.PAYOUT_MODE, "evm");
  assert.deepEqual(plan.inventoryChains, [84532]);
  assert.equal(plan.modes.public.enabled, true);
  assert.match(plan.modes["private-base"].reason!, /PRIVATE_BASE is not set/);

  const baseNoKey = planQuotesEnv({ ...core, PRIVATE_BASE: "1" }, { stateConfigured: true });
  assert.match(baseNoKey.modes["private-base"].reason!, /BATIN_SOLVER_CCTP_KEY/);
  const base = planQuotesEnv(
    { ...core, PRIVATE_BASE: "1", BATIN_SOLVER_CCTP_KEY: KEY }, { stateConfigured: true });
  assert.equal(base.modes["private-base"].enabled, true);

  const stellar = planQuotesEnv(
    { ...core, PRIVATE_STELLAR: "1", BATIN_SOLVER_CCTP_KEY: KEY }, { stateConfigured: true });
  assert.match(stellar.modes["private-stellar"].reason!, /STELLAR_RELAYER_SECRET/);
  assert.match(stellar.modes["private-stellar"].reason!, /STELLAR_ASP_SECRET/);

  const elysium = planQuotesEnv(
    { ...core, PRIVATE_ELYSIUM: "1", BATIN_SOLVER_INVENTORY_KEY: KEY },
    { stateConfigured: true });
  assert.match(elysium.modes["private-elysium"].reason!, /BATIN_SOLVER_ASP_KEY/);
});

test("create -> tick sees claim -> pays exactly once across ticks", async () => {
  const { service, store, claims, pays } = makeService();
  const quote = await service.createQuote(quoteInput());
  assert.equal(quote.status, "quoted");
  assert.equal(store.doc!.data.quotes[quote.id].status, "quoted", "quote durable before issuance returns");
  assert.equal(BigInt(store.doc!.data.inventory["84532"].reserved), BigInt(quote.payoutAmount));

  let tick = await service.tick({ source: "test" });
  assert.equal(tick.ran, true);
  assert.equal(tick.paid, 0, "no claim yet, no payout");
  assert.equal(pays.length, 0);

  claims.add(quote.id);
  tick = await service.tick({ source: "test" });
  assert.equal(tick.paid, 1);
  assert.equal(pays.length, 1);
  assert.equal(pays[0].amount, quote.payoutAmount);
  assert.equal(store.doc!.data.quotes[quote.id].status, "paid");
  assert.equal(BigInt(store.doc!.data.inventory["84532"].paidOut), BigInt(quote.payoutAmount));
  assert.equal(store.doc!.data.inventory["84532"].reserved, "0");

  tick = await service.tick({ source: "test" });
  assert.equal(tick.paid, 0);
  assert.equal(pays.length, 1, "never double-pays");
});

test("getQuote with tick budget drives settlement for a polling receiver", async () => {
  const { service, claims, pays } = makeService();
  const quote = await service.createQuote(quoteInput());
  claims.add(quote.id);
  const fresh = await service.getQuote(quote.id, { tickBudgetMs: 5_000 });
  assert.equal(fresh?.status, "paid");
  assert.equal(pays.length, 1);
});

test("idempotency-key replay returns same quote; different params conflict", async () => {
  const { service, store } = makeService();
  const a = await service.createQuote({ ...quoteInput(), idempotencyKey: "k-1" });
  const b = await service.createQuote({ ...quoteInput(), idempotencyKey: "k-1" });
  assert.equal(a.id, b.id);
  assert.equal(Object.keys(store.doc!.data.quotes).length, 1, "no double reservation");
  await assert.rejects(
    service.createQuote({ ...quoteInput("20000000"), idempotencyKey: "k-1" }),
    (e: any) => e.code === "IDEMPOTENCY_CONFLICT" && e.httpStatus === 409,
  );
});

test("ambiguous payout with broadcast hash reconciles to paid, never repays", async () => {
  let payCalls = 0;
  const { service, store, claims } = makeService({
    payout: {
      async pay(req) {
        payCalls += 1;
        await req.onBroadcast?.("0x" + "cd".repeat(32));
        throw new Error("confirmation timed out; outcome unknown");
      },
      async getTxStatus() { return "confirmed"; },
    },
  });
  const quote = await service.createQuote(quoteInput());
  claims.add(quote.id);
  const tick = await service.tick({ source: "test" });
  assert.equal(tick.parked, 1);
  assert.equal(store.doc!.data.quotes[quote.id].status, "paying");
  assert.equal(store.doc!.data.quotes[quote.id].payoutTxHash, "0x" + "cd".repeat(32));

  const tick2 = await service.tick({ source: "test" });
  assert.equal(tick2.paid, 1, "recovery reconciles the recorded hash");
  assert.equal(payCalls, 1, "no second payout attempt");
  assert.equal(store.doc!.data.quotes[quote.id].status, "paid");
});

test("ambiguous payout with no hash parks and is never auto-repaid", async () => {
  let payCalls = 0;
  const { service, store, claims } = makeService({
    payout: {
      async pay() {
        payCalls += 1;
        throw new Error("signer outcome unknown");
      },
      async getTxStatus() { return "pending"; },
    },
  });
  const quote = await service.createQuote(quoteInput());
  claims.add(quote.id);
  await service.tick({ source: "test" });
  assert.equal(store.doc!.data.quotes[quote.id].status, "paying");
  assert.equal(store.doc!.data.quotes[quote.id].needsReconciliation, true);
  await service.tick({ source: "test" });
  await service.tick({ source: "test" });
  assert.equal(payCalls, 1);
  assert.equal(store.doc!.data.quotes[quote.id].status, "paying");
});

test("concurrent creates cannot over-reserve inventory", async () => {
  // 10 USDC claim -> fee max(0.5%, 0.10 min) = 0.10 -> payout 9.90. Inventory covers exactly 2.
  const { service, store } = makeService({ inventory: "19800000" });
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => service.createQuote(quoteInput())),
  );
  const ok = results.filter((r) => r.status === "fulfilled");
  const refused = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  assert.equal(ok.length, 2);
  assert.equal(refused.length, 2);
  for (const r of refused) assert.equal(r.reason.code, "INSUFFICIENT_INVENTORY");
  assert.equal(store.doc!.data.inventory["84532"].available, "0");
});

test("expired quote releases its reservation on tick", async () => {
  const { service, store } = makeService({ ttlSeconds: 0 });
  const quote = await service.createQuote(quoteInput());
  await new Promise((r) => setTimeout(r, 5));
  const tick = await service.tick({ source: "test" });
  assert.equal(tick.expired, 1);
  assert.equal(store.doc!.data.quotes[quote.id].status, "expired");
  assert.equal(store.doc!.data.inventory["84532"].reserved, "0");
  assert.equal(store.doc!.data.inventory["84532"].available, "100000000");
});

test("CAS conflict before quote issuance retries on fresh state", async () => {
  const { service, store } = makeService();
  store.failNextWrite = true;
  const quote = await service.createQuote(quoteInput());
  assert.equal(store.doc!.data.quotes[quote.id].status, "quoted");
});

test("tick under a held lease reports lease-busy and does nothing", async () => {
  const { service, store, claims, pays } = makeService();
  const quote = await service.createQuote(quoteInput());
  claims.add(quote.id);
  const owner = await store.acquireLease(60_000);
  assert.ok(owner);
  const tick = await service.tick({ source: "test" });
  assert.equal(tick.ran, false);
  assert.equal(tick.reason, "lease-busy");
  assert.equal(pays.length, 0);
  await store.releaseLease(owner!);
  const tick2 = await service.tick({ source: "test" });
  assert.equal(tick2.paid, 1);
});
