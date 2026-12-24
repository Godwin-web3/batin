import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { deriveKeys, generateSeed, encodeAddress, paymentRequired, decodePayment } from "batin-sdk";
import { emptyPolicy, newAgent, revokeAgent, agentForKey, check, record, parseAmount, formatAmount, type PolicyFile } from "../src/policy.ts";
import { buildServer } from "../src/server.ts";
import { sign, verifySignature } from "../src/watch.ts";
import { resolveChain, submitterFor, relaySubmitter, escrowCreate, escrowRelease, type Deps } from "../src/service.ts";
import { proofHash } from "../src/escrow.ts";

process.env.BATIN_MCP_HOME = mkdtempSync(join(tmpdir(), "batin-mcp-"));
const other = deriveKeys(generateSeed());
const ADA = encodeAddress({ ownerPub: other.ownerPub, viewPub: other.viewPub });
const rules = () => ({ perPayment: { USDC: "2000000" }, daily: { USDC: "3000000" }, recipients: [ADA], hosts: ["api.example.com"], links: false });

test("amounts parse and format exactly", () => {
  assert.equal(parseAmount("1.5", "USDC"), 1_500_000n);
  assert.equal(parseAmount("0.000000000000000001", "SEI"), 1n);
  assert.throws(() => parseAmount("1.0000001", "USDC"));
  assert.throws(() => parseAmount("-1", "USDC"));
  assert.equal(formatAmount(1_500_000n, "USDC"), "1.5");
  assert.equal(formatAmount(0n, "SEI"), "0");
});

test("rules: per payment, daily, allowlists, links, expiry, revocation", () => {
  const p = emptyPolicy();
  const now = new Date("2026-11-23T10:00:00Z");
  const { agent, key } = newAgent(p, { name: "buyer", rules: rules(), days: 1, now });
  assert.ok(!JSON.stringify(p).includes(key), "the key itself is never stored");
  assert.equal("agent" in agentForKey(p, key, now), true);
  assert.deepEqual(agentForKey(p, "bak_wrong", now), { error: "unknown agent key" });
  const r = (amount: bigint, extra = {}) => ({ kind: "pay" as const, asset: "USDC" as const, amount, to: ADA, ...extra });
  assert.equal(check(p, agent, r(2_000_000n), now), null);
  assert.match(check(p, agent, r(2_000_001n), now)!, /per payment/);
  assert.match(check(p, agent, { ...r(1n), asset: "SEI" }, now)!, /may not spend SEI/);
  assert.match(check(p, agent, r(1n, { to: encodeAddress({ ownerPub: 5n, viewPub: other.viewPub }) }), now)!, /allowlist/);
  assert.match(check(p, agent, { kind: "link", asset: "USDC", amount: 1n }, now)!, /claim links/);
  assert.match(check(p, agent, { kind: "x402", asset: "USDC", amount: 1n, host: "evil.example" }, now)!, /allowlist/);
  assert.equal(check(p, agent, { kind: "x402", asset: "USDC", amount: 1n, host: "api.example.com" }, now), null);
  record(p, agent, r(2_000_000n), "0xaa", now);
  assert.match(check(p, agent, r(1_500_000n), now)!, /daily limit: 2 of 3 USDC/);
  assert.equal(check(p, agent, r(1_000_000n), now), null);
  assert.equal(check(p, agent, r(2_000_000n), new Date("2026-11-24T09:00:00Z")), null, "a new UTC day resets the daily total");
  assert.match(check(p, agent, r(1n), new Date("2026-11-24T10:00:01Z"))!, /expired/);
  revokeAgent(p, "buyer", now);
  assert.deepEqual(agentForKey(p, key, now), { error: "this agent key was revoked" });
});

let policy: PolicyFile;
let sent: string[];
const CELO_POOL = "0xcDDFf1160357Ae8980364844A2a90bD7e875843c";
function fakeDeps(fetchImpl?: typeof fetch, celo = false): Deps {
  const keys = deriveKeys(generateSeed());
  const chain = celo
    ? { chain: "celo-sepolia" as const, chainId: 11142220n, pool: CELO_POOL, label: "Celo Sepolia (testnet)" }
    : { chain: "sei" as const, chainId: 1328n, pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D", label: "Sei Atlantic-2 (testnet)" };
  const wallet: any = {
    keys, address: { ownerPub: keys.ownerPub, viewPub: keys.viewPub }, cache: undefined,
    chainId: chain.chainId, pool: chain.pool,
    sync: async () => ({}), balance: (t: bigint) => (t === 2n ? 9_000_000n : 0n),
    payAddress: async (_t: bigint, amount: bigint) => ({ kind: "pay", amount }),
    createPaymentLink: async (_t: bigint, amount: bigint) => ({ url: "https://batin.vercel.app/c#v1.x", link: {}, tx: { kind: "link", amount } }),
    client: { waitForTransactionReceipt: async () => ({ status: "success", blockNumber: 1n }) },
  };
  return {
    wallet, seed: generateSeed(), persist: () => {}, policy: () => policy, save: (p) => { policy = p; },
    submit: async (tx: any) => { sent.push(String(tx.amount)); return { hash: ("0x" + "1".repeat(64)) as any }; },
    fetch: fetchImpl ?? (async () => new Response("plain", { status: 200 })),
    ...chain,
  };
}
async function connect(deps: Deps, key: string) {
  const server = buildServer(deps, () => key);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const text = (r: any) => r.content[0].text as string;

beforeEach(() => { policy = emptyPolicy(); sent = []; });

test("MCP tools pay within the rules and refuse outside them", async () => {
  const { key } = newAgent(policy, { name: "ops", rules: rules() });
  const c = await connect(fakeDeps(), key);
  const names = (await c.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["batin_balance", "batin_create_link", "batin_escrow_create", "batin_escrow_list", "batin_escrow_release", "batin_paid_fetch", "batin_pay", "batin_request", "batin_spending"]);
  const ok = await c.callTool({ name: "batin_pay", arguments: { to: ADA, asset: "USDC", amount: "2" } });
  assert.equal(ok.isError, undefined);
  assert.deepEqual(sent, ["2000000"]);
  const over = await c.callTool({ name: "batin_pay", arguments: { to: ADA, asset: "USDC", amount: "1.5" } });
  assert.equal(over.isError, true);
  assert.match(text(over), /daily limit/);
  assert.deepEqual(sent, ["2000000"], "nothing was sent for the refused call");
  const link = await c.callTool({ name: "batin_create_link", arguments: { asset: "USDC", amount: "1" } });
  assert.match(text(link), /claim links/);
  const rep = JSON.parse(text(await c.callTool({ name: "batin_spending", arguments: {} })));
  assert.equal(rep.USDC.spentToday, "2");
  assert.equal(rep.recent[0].tx, "0x" + "1".repeat(64));
  const inv = JSON.parse(text(await c.callTool({ name: "batin_request", arguments: { asset: "USDC", amount: "5", ref: "INV-9", due: "2026-12-01" } })));
  assert.match(inv.url, /^https:\/\/batin\.online\/r#v1\.1328\./);
  assert.equal(inv.label, "INV-9 · due 2026-12-01");
});

test("a failed payment releases its reservation", async () => {
  const { key } = newAgent(policy, { name: "ops", rules: rules() });
  const d = fakeDeps();
  d.submit = async () => { throw new Error("relayer down"); };
  const c = await connect(d, key);
  const r = await c.callTool({ name: "batin_pay", arguments: { to: ADA, asset: "USDC", amount: "2" } });
  assert.match(text(r), /relayer down/);
  assert.equal(policy.ledger.length, 0);
});

test("revoked and unknown keys can't call tools", async () => {
  const { key } = newAgent(policy, { name: "ops", rules: rules() });
  const c = await connect(fakeDeps(), key);
  revokeAgent(policy, "ops");
  assert.match(text(await c.callTool({ name: "batin_balance", arguments: {} })), /revoked/);
  const c2 = await connect(fakeDeps(), "bak_nope");
  assert.match(text(await c2.callTool({ name: "batin_spending", arguments: {} })), /unknown agent key/);
});

test("paid fetch: pays a 402 from an allowlisted host, refuses others", async () => {
  const { key } = newAgent(policy, { name: "ops", rules: rules() });
  let seenHeader: string | null = null;
  const f = (async (u: any, init: any) => {
    const h = init?.headers?.["x-payment"];
    if (h) { seenHeader = h; return new Response(JSON.stringify({ quote: 42 }), { status: 200 }); }
    return new Response(JSON.stringify(paymentRequired({ tokenId: 2n, amount: 10_000n, resource: String(u) })), { status: 402 });
  }) as typeof fetch;
  const d = fakeDeps(f);
  // payRequirements needs a real wallet; stand in for the link step
  d.wallet.createPaymentLink = async (_t: bigint, amount: bigint) => ({ url: "https://batin.vercel.app/c#v1.1328.0x5ccd205eed235d74f31a3c350ece94af11e07e72.AAAA", link: {} as any, tx: { kind: "link", amount } as any });
  const c = await connect(d, key);
  const r = JSON.parse(text(await c.callTool({ name: "batin_paid_fetch", arguments: { url: "https://api.example.com/quote" } })));
  assert.equal(r.status, 200);
  assert.equal(r.paid.amount, "0.01");
  assert.equal(decodePayment(seenHeader!).payload.link.includes("#v1.1328."), true);
  const no = await c.callTool({ name: "batin_paid_fetch", arguments: { url: "https://other.example.com/quote" } });
  assert.match(text(no), /allowlist/);
  const cap = await c.callTool({ name: "batin_paid_fetch", arguments: { url: "https://api.example.com/quote", maxAmount: "0.001" } });
  assert.match(text(cap), /above the most you said to pay/);
});

test("webhook signatures verify and reject tampering or old timestamps", () => {
  const body = JSON.stringify({ type: "invoice.paid", data: { ref: "INV-1" } });
  const h = sign("s3cret", body, 1_800_000_000);
  assert.equal(verifySignature("s3cret", body, h, 300, 1_800_000_100), true);
  assert.equal(verifySignature("s3cret", body + " ", h, 300, 1_800_000_100), false);
  assert.equal(verifySignature("other", body, h, 300, 1_800_000_100), false);
  assert.equal(verifySignature("s3cret", body, h, 300, 1_800_000_400), false);
});

test("watcher announces each new note once and pays out invoices it can see", async () => {
  const { detect } = await import("../src/watch.ts");
  const keys = deriveKeys(generateSeed());
  const note = { tokenId: 2n, amount: 5_000_000n, ownerPub: keys.ownerPub, blinding: 1n };
  const wallet: any = { keys, chainId: 1328n, pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D", cache: { events: { deposits: [], approved: [], refunded: [], commitments: [], nullifiers: [] } }, state: { notes: [{ note, commitment: 7n, leafIndex: 3, kind: "note" }] } };
  const state = { seen: [] as string[] };
  const inv = [{ ref: "INV-1", asset: "USDC" as const, amount: "5", createdAt: "", address: "x" }];
  const first = detect({ wallet, seed: generateSeed() }, inv, state);
  assert.deepEqual(first.map((e) => e.type), ["payment.received"]);
  assert.equal(first[0].data.amount, "5");
  assert.equal(detect({ wallet, seed: generateSeed() }, inv, state).length, 0, "not announced twice");
  assert.equal(inv[0].hasOwnProperty("paidAt"), false, "an invoice is paid only by a note at its own address");
});

test("payroll CSV: header, rows and errors", async () => {
  const { parseCsv } = await import("../src/payroll.ts");
  const r = parseCsv(`name,address,amount\nAda,${ADA},12.5\n# comment\nBob,batin1nope,1\nCy,${ADA},x`, "USDC");
  assert.deepEqual(r.rows.map((x) => [x.name, x.amount]), [["Ada", 12_500_000n]]);
  assert.deepEqual(r.errors, ["line 4: not a batin1 address", "line 5: bad amount"]);
});

test("chain selection: sei default, celo-sepolia, bad value refused; celo needs a relay URL", () => {
  assert.equal(resolveChain({} as any).chain, "sei");
  assert.equal(resolveChain({ BATIN_CHAIN: "celo-sepolia" } as any).chainId, 11142220n);
  assert.throws(() => resolveChain({ BATIN_CHAIN: "base" } as any), /BATIN_CHAIN must be/);
  const celo = resolveChain({ BATIN_CHAIN: "celo-sepolia" } as any);
  assert.throws(() => submitterFor(celo, {} as any), /needs BATIN_RELAY_URL/);
  assert.equal(typeof submitterFor(celo, { BATIN_RELAY_URL: "https://example.com/celo-relay" } as any), "function");
  assert.equal(typeof submitterFor(resolveChain({} as any), {} as any), "function", "sei keeps the shared relayer");
});

test("relay submitter posts the proved tx to <relay>/transact and surfaces relay errors", async () => {
  let url = "";
  const okFetch = (async (u: any) => { url = String(u); return new Response(JSON.stringify({ hash: "0x" + "2".repeat(64) }), { status: 200 }); }) as typeof fetch;
  const tx: any = { kind: "pay", proof: { a: [1n, 2n], b: [[1n, 2n], [3n, 4n]], c: [1n, 2n] }, publicSignals: [], nullifiers: [], commitments: [], extAmount: 0n, fee: 0n, publicAssetId: 2n, ext: {}, proveMs: 1 };
  assert.equal((await relaySubmitter("https://example.com/celo-relay/", okFetch)(tx)).hash, "0x" + "2".repeat(64));
  assert.equal(url, "https://example.com/celo-relay/transact");
  const badFetch = (async () => new Response(JSON.stringify({ error: "relay is disabled" }), { status: 503 })) as typeof fetch;
  await assert.rejects(() => relaySubmitter("https://example.com/celo-relay", badFetch)(tx), /relay is disabled/);
});

test("celo mode: USDC pays and is ledger-tagged, SEI refused, invoice names the Celo pool", async () => {
  const { agent, key } = newAgent(policy, { name: "celo-ops", rules: { perPayment: { USDC: "2000000", SEI: "1000000000000000000" }, daily: { USDC: "3000000", SEI: "2000000000000000000" }, recipients: [ADA], hosts: [], links: true } });
  const c = await connect(fakeDeps(undefined, true), key);
  const bal = JSON.parse(text(await c.callTool({ name: "batin_balance", arguments: {} })));
  assert.equal(bal.chain, "celo-sepolia"); assert.equal(bal.chainId, 11142220); assert.equal(bal.USDC, "9");
  assert.equal("SEI" in bal, false, "no SEI row on Celo");
  const ok = await c.callTool({ name: "batin_pay", arguments: { to: ADA, asset: "USDC", amount: "2" } });
  assert.equal(ok.isError, undefined);
  assert.equal(policy.ledger.at(-1)?.chainId, 11142220, "spend record carries its chain");
  const sei = await c.callTool({ name: "batin_pay", arguments: { to: ADA, asset: "SEI", amount: "0.5" } });
  assert.equal(sei.isError, true);
  assert.match(text(sei), /SEI is not available on Celo Sepolia; this server pays USDC only/);
  assert.deepEqual(sent, ["2000000"], "the refused SEI payment sent nothing");
  const inv = JSON.parse(text(await c.callTool({ name: "batin_request", arguments: { asset: "USDC", amount: "5", ref: "INV-CELO" } })));
  assert.match(inv.url, new RegExp(`^https://batin\\.online/r#v1\\.11142220\\.${CELO_POOL.toLowerCase()}\\.`));
  assert.equal(agent.name, "celo-ops");
});

test("daily limits are per chain: a Sei spend does not eat the Celo daily limit", async () => {
  const { agent } = newAgent(policy, { name: "both", rules: rules() });
  record(policy, agent, { kind: "pay", asset: "USDC", amount: 3_000_000n, to: ADA, chainId: 1328 }, "0xaa");
  assert.match(check(policy, agent, { kind: "pay", asset: "USDC", amount: 1n, to: ADA, chainId: 1328 })!, /daily limit/);
  assert.equal(check(policy, agent, { kind: "pay", asset: "USDC", amount: 1n, to: ADA, chainId: 11142220 }), null);
  // legacy rows without chainId count as Sei
  record(policy, agent, { kind: "pay", asset: "USDC", amount: 3_000_000n, to: ADA }, "0xbb");
  assert.equal(check(policy, agent, { kind: "pay", asset: "USDC", amount: 1n, to: ADA, chainId: 11142220 }), null);
});

test("escrow created on Sei cannot release through a Celo server, and the reverse", async () => {
  const { agent } = newAgent(policy, { name: "esc", rules: rules() });
  const seiDeps = fakeDeps(); const celoDeps = fakeDeps(undefined, true);
  const e = escrowCreate(seiDeps, agent, { to: ADA, asset: "USDC", amount: "1", proofHash: proofHash("delivered") });
  assert.equal(e.chainId, 1328);
  await assert.rejects(() => escrowRelease(celoDeps, agent, { id: e.id, deliverable: "delivered" }), /created on chain 1328.*chain 11142220/);
  assert.deepEqual(sent, [], "cross-chain release paid nothing");
  const released = await escrowRelease(seiDeps, agent, { id: e.id, deliverable: "delivered" });
  assert.equal(released.status, "released");
  const c = escrowCreate(celoDeps, agent, { to: ADA, asset: "USDC", amount: "1", proofHash: proofHash("shipped") });
  assert.equal(c.chainId, 11142220);
  await assert.rejects(() => escrowRelease(seiDeps, agent, { id: c.id, deliverable: "shipped" }), /created on chain 11142220/);
  assert.throws(() => escrowCreate(celoDeps, agent, { to: ADA, asset: "SEI", amount: "1", proofHash: proofHash("x") }), /USDC only/);
});
