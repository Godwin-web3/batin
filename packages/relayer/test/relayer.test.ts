// Relayer policy, rate limits and HTTP behaviour, against a fake chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { checkPolicy, RateLimiter, DailyBudget, DEFAULT_LIMITS, type RelayerConfig } from "../src/policy.ts";
import { createRelayer, type RelayerChain } from "../src/server.ts";
import { provedTxToJSON } from "../../sdk/src/client.ts";
import type { ProvedTx } from "../../sdk/src/tx.ts";

const RELAYER = "0x000000000000000000000000000000000000fee5";
const POOL = "0x5ccd205eed235d74f31a3c350ece94af11e07e72";
const ZERO = "0x0000000000000000000000000000000000000000";
const CT = "0x" + "01".repeat(113);
const cfg: RelayerConfig = { relayer: RELAYER, chainId: 1328n, pool: POOL, minUnshieldFee: { "1": 10n ** 16n, "2": 50_000n }, ...DEFAULT_LIMITS };

let n = 1000n;
function tx(over: Partial<ProvedTx> = {}, ext: Partial<ProvedTx["ext"]> = {}): ProvedTx {
  const ps = Array.from({ length: 12 }, () => 0n);
  ps[0] = 77n;
  ps[9] = 1328n;
  ps[10] = BigInt(POOL);
  return {
    kind: "transfer", proof: { a: [1n, 2n], b: [[3n, 4n], [5n, 6n]], c: [7n, 8n] }, publicSignals: ps,
    nullifiers: [n++, n++], commitments: [1n, 2n], extAmount: 0n, fee: 0n, publicAssetId: 0n,
    ext: { recipient: ZERO, relayer: RELAYER, encryptedOutput0Hex: CT as any, encryptedOutput1Hex: CT as any, ...ext }, proveMs: 0, ...over,
  };
}

test("policy: sponsored transfer, paid unshield, and every refusal", () => {
  assert.deepEqual(checkPolicy(tx(), cfg), { ok: true, mode: "sponsored" });
  assert.deepEqual(checkPolicy(tx({ kind: "unshield", publicAssetId: 2n, extAmount: -1n, fee: 50_000n }, { recipient: "0x" + "22".repeat(20) }), cfg), { ok: true, mode: "paid" });
  const code = (t: ProvedTx) => (checkPolicy(t, cfg) as any).code;
  assert.equal(code(tx({ kind: "shield", extAmount: 5n, publicAssetId: 2n })), "NoShields");
  assert.equal(code(tx({}, { relayer: ZERO })), "RelayerMismatch");
  assert.equal(code(tx({}, { encryptedOutput0Hex: "0x00" as any })), "BadCiphertext");
  assert.equal(code(tx({ fee: 1n })), "BadKind");
  assert.equal(code(tx({ kind: "unshield", publicAssetId: 2n, extAmount: -1n, fee: 49_999n }, { recipient: "0x" + "22".repeat(20) })), "FeeTooLow");
  assert.equal(code(tx({ kind: "unshield", publicAssetId: 2n, extAmount: -1n, fee: 50_000n })), "BadKind");
  assert.equal(code(tx({ kind: "unshield", publicAssetId: 3n, extAmount: -1n, fee: 50_000n }, { recipient: "0x" + "22".repeat(20) })), "BadAsset");
  const wrongChain = tx();
  wrongChain.publicSignals[9] = 1n;
  assert.equal(code(wrongChain), "WrongChain");
  const wrongPool = tx();
  wrongPool.publicSignals[10] = 5n;
  assert.equal(code(wrongPool), "WrongPool");
  assert.equal(code(tx({ nullifiers: [9n, 9n] })), "DuplicateNullifier");
});

test("token bucket and daily budget", () => {
  let t = 0;
  const rl = new RateLimiter(5, 3_600_000, () => t);
  for (let i = 0; i < 5; i++) assert.ok(rl.take("a"));
  assert.equal(rl.take("a"), false);
  rl.putBack("a");
  assert.ok(rl.take("a"));
  assert.equal(rl.take("a"), false);
  assert.ok(rl.take("b"), "per-client");
  t += 720_000; // 12 min = 1 token
  assert.ok(rl.take("a"));
  assert.equal(rl.take("a"), false);
  const b = new DailyBudget(() => t);
  assert.ok(b.canSpend(2, 100n));
  b.record(60n);
  b.record(60n);
  assert.equal(b.canSpend(5, 100n), false, "wei budget");
  t += 86_400_000;
  assert.ok(b.canSpend(5, 100n), "resets next day");
});

function fakeChain(): RelayerChain & { spent: Set<bigint>; sent: number } {
  const spent = new Set<bigint>();
  const c: any = {
    spent, sent: 0,
    isSpent: async (x: bigint) => spent.has(x),
    isKnownRoot: async (r: bigint) => r === 77n,
    simulate: async (t: ProvedTx) => { if (t.nullifiers.some((x) => spent.has(x))) throw new Error("reverted: NullifierSpent()"); },
    send: async (t: ProvedTx) => { t.nullifiers.forEach((x) => spent.add(x)); c.sent++; return { hash: "0x" + "ab".repeat(32), costWei: 10n ** 17n }; },
  };
  return c;
}

async function withServer(fn: (url: string, chain: ReturnType<typeof fakeChain>) => Promise<void>, over: Partial<RelayerConfig> = {}) {
  const chain = fakeChain();
  const { server } = createRelayer({ cfg: { ...cfg, ...over }, chain });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await fn(url, chain);
  } finally {
    server.close();
  }
}
const post = (url: string, t: ProvedTx | any) => fetch(url + "/v1/transact", { method: "POST", body: JSON.stringify("kind" in t ? provedTxToJSON(t) : t) });

test("HTTP: sponsors a transfer, then refuses the double claim (R2) and rate-limits", async () => {
  await withServer(async (url, chain) => {
    const info = await (await fetch(url + "/v1/info")).json();
    assert.equal(info.relayer, RELAYER);
    const t = tx();
    const r1 = await post(url, t);
    assert.equal(r1.status, 200);
    assert.ok((await r1.json()).hash);
    const r2 = await post(url, t);
    assert.equal(r2.status, 409);
    assert.equal((await r2.json()).code, "NullifierSpent");
    const bad = await post(url, tx({ publicSignals: tx().publicSignals.map((x, i) => (i === 0 ? 1n : x)) }));
    assert.equal((await bad.json()).code, "UnknownRoot");
    for (let i = 0; i < 2; i++) assert.equal((await post(url, tx())).status, 200);
    const limited = await post(url, tx());
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).code, "RateLimited");
    assert.equal(chain.sent, 3);
  }, { sponsoredPerClientPerHour: 5 });
});

test("HTTP: daily sponsor budget, malformed bodies", async () => {
  await withServer(async (url) => {
    assert.equal((await post(url, tx())).status, 200);
    const r = await post(url, tx());
    assert.equal(r.status, 429);
    assert.equal((await r.json()).code, "DailyBudget");
    const m = await fetch(url + "/v1/transact", { method: "POST", body: "{nope" });
    assert.equal(m.status, 400);
    const big = await fetch(url + "/v1/transact", { method: "POST", body: "x".repeat(40_000) });
    assert.equal(big.status, 413);
  }, { sponsoredPerDay: 1 });
});
