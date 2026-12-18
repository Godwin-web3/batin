// The money side of the server: one Batin wallet (the operator's seed), the agent rules, and the
// spend ledger. Tools call these functions; nothing here trusts the agent's word about limits.
//
// One server instance pays on ONE chain, picked by BATIN_CHAIN:
//   sei (default)   Sei Atlantic-2 (1328), SEI + USDC, shared-pool relayer.
//   celo-sepolia    Celo Sepolia (11142220), USDC only (real testnet USDC),
//                   submitted through the solver celo-relay named by BATIN_RELAY_URL.
// Each pool is a separate anonymity set; escrows and daily limits are bound to
// the chain they were created on, so switching BATIN_CHAIN never moves a Sei
// obligation onto Celo or the reverse.
import { readFileSync } from "node:fs";
import { BatinWallet, PoolEventCache, batinSubmitter, decodeAddress, deriveKeys, encodeAddress, publicClient, restoreBackup, pickRequirements, payRequirements, invoiceLabel, invoiceKeys, requestFor, formatRequest, provedTxToJSON, DEPLOYMENT, } from "batin-sdk";
// CELO_SEPOLIA / CELO_SEPOLIA_DEPLOYMENT live in batin-sdk (packages/sdk/src/chain.ts).
// They are read off the namespace, not named-imported, so this package still
// loads and serves Sei with an older published batin-sdk that predates them;
// celo-sepolia mode then fails plainly at startup instead of at import time.
import * as sdk from "batin-sdk";
import { check, record, spentToday, formatAmount, parseAmount, ASSETS } from "./policy.js";
import { loadPolicy, savePolicy, exclusive, readJson, writeJson } from "./store.js";
import { nodeProver } from "./prover.js";
import { createEscrow, checkRelease } from "./escrow.js";
export const APP_ORIGIN = "https://batin.online";
export function resolveChain(env = process.env) {
    const v = (env.BATIN_CHAIN ?? "sei").trim().toLowerCase();
    if (v === "" || v === "sei")
        return { chain: "sei", chainId: 1328n, label: "Sei Atlantic-2 (testnet)" };
    if (v === "celo-sepolia")
        return { chain: "celo-sepolia", chainId: 11142220n, label: "Celo Sepolia (testnet)" };
    throw new Error(`BATIN_CHAIN must be "sei" or "celo-sepolia", not "${env.BATIN_CHAIN}"`);
}
/** Celo mode is USDC only: asset id 1 there is native CELO, not SEI, and this
 *  server does not expose it. Refuse plainly instead of mislabelling it. */
export function assertAssetAllowed(chain, asset) {
    if (chain === "celo-sepolia" && asset === "SEI") {
        throw new Error("SEI is not available on Celo Sepolia; this server pays USDC only (BATIN_CHAIN=celo-sepolia). Restart with BATIN_CHAIN=sei to pay SEI.");
    }
}
/** Solver relay submitter: POST the proved tx to `<relay>/transact`, the same
 *  shape the solver's base/elysium/bnb/celo relays accept. The relay sponsors
 *  gas; it cannot change the proved payment. */
export function relaySubmitter(relayUrl, f = globalThis.fetch) {
    const base = relayUrl.replace(/\/$/, "");
    return async (tx) => {
        const r = await f(`${base}/transact`, {
            method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(provedTxToJSON(tx)),
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok || typeof body.hash !== "string") {
            throw new Error(body.error ?? body.message ?? `relay ${base}/transact answered HTTP ${r.status} without a transaction hash`);
        }
        return { hash: body.hash };
    };
}
export function submitterFor(cfg, env = process.env) {
    if (env.BATIN_RELAY_URL)
        return relaySubmitter(env.BATIN_RELAY_URL);
    if (cfg.chain === "sei")
        return batinSubmitter();
    // Never fall back to the Sei relayer for a Celo payment: it would submit to
    // the wrong pool on the wrong chain.
    throw new Error("BATIN_CHAIN=celo-sepolia needs BATIN_RELAY_URL pointing at the solver celo-relay, for example BATIN_RELAY_URL=https://batin.online/api/solver/celo-relay. There is no default Celo relayer yet.");
}
/** Pool address for a chain, from batin-sdk. Throws plainly if the SDK build
 *  in use predates the Celo deployment. */
export function poolForChain(cfg) {
    if (cfg.chain === "sei")
        return DEPLOYMENT.pool;
    const deployment = sdk.CELO_SEPOLIA_DEPLOYMENT;
    if (!deployment)
        throw new Error("the batin-sdk build in use has no Celo Sepolia deployment (CELO_SEPOLIA) yet; update batin-sdk, or run with BATIN_CHAIN=sei.");
    if (BigInt(deployment.chainId) !== cfg.chainId)
        throw new Error(`batin-sdk Celo deployment is for chain ${deployment.chainId}, not ${cfg.chainId}; refusing to mix chains.`);
    return deployment.pool;
}
export async function loadSeed(env = process.env) {
    if (env.BATIN_SEED) {
        const h = env.BATIN_SEED.replace(/^0x/, "");
        if (!/^[0-9a-fA-F]{64}$/.test(h))
            throw new Error("BATIN_SEED must be 32 bytes of hex");
        return Uint8Array.from(Buffer.from(h, "hex"));
    }
    if (env.BATIN_BACKUP_FILE && env.BATIN_PASSPHRASE) {
        return restoreBackup(JSON.parse(readFileSync(env.BATIN_BACKUP_FILE, "utf8")), { passphrase: env.BATIN_PASSPHRASE });
    }
    throw new Error("Set BATIN_SEED, or BATIN_BACKUP_FILE and BATIN_PASSPHRASE (a Batin backup file and its passphrase).");
}
export async function makeDeps() {
    const cfg = resolveChain();
    const submit = submitterFor(cfg); // fail fast on a missing relay, before seed/prover work
    if (cfg.chain !== "sei")
        poolForChain(cfg); // and on an SDK build without the Celo deployment
    const seed = await loadSeed();
    const prover = await nodeProver();
    // Pool events are per chain; a Sei cache must never be read as Celo events.
    const cacheFile = cfg.chain === "sei" ? "events.json" : `events-${cfg.chain}.json`;
    let cache;
    try {
        const raw = readJson(cacheFile, () => null);
        if (raw)
            cache = PoolEventCache.fromJSON(raw);
    }
    catch {
        cache = undefined;
    }
    let wallet;
    let pool;
    if (cfg.chain === "sei") {
        const client = publicClient(process.env.BATIN_RPC || undefined);
        wallet = new BatinWallet(deriveKeys(seed), { client, prover, cache });
        pool = DEPLOYMENT.pool;
    }
    else {
        const celo = sdk.CELO_SEPOLIA;
        const deployment = sdk.CELO_SEPOLIA_DEPLOYMENT;
        if (!celo || !deployment) {
            throw new Error("the batin-sdk build in use has no Celo Sepolia deployment (CELO_SEPOLIA) yet; update batin-sdk, or run with BATIN_CHAIN=sei.");
        }
        poolForChain(cfg); // validates the SDK deployment is really for this chain
        // Cast: older published batin-sdk builds type publicClient(rpc) only; the
        // chain argument is what selects Celo Sepolia in current builds.
        const client = publicClient(process.env.BATIN_RPC || undefined, celo);
        wallet = new BatinWallet(deriveKeys(seed), {
            client, prover, cache,
            pool: deployment.pool, chainId: cfg.chainId, fromBlock: BigInt(deployment.deployBlock),
            allowOtherPool: true, useArchive: false, // the event archive is the Sei pool's
        });
        pool = deployment.pool;
    }
    return {
        wallet, seed, submit, fetch: globalThis.fetch,
        chain: cfg.chain, chainId: cfg.chainId, pool, label: cfg.label,
        persist: () => { if (wallet.cache)
            writeJson(cacheFile, wallet.cache.toJSON()); },
        policy: loadPolicy, save: savePolicy,
    };
}
export const addressOf = (k) => encodeAddress({ ownerPub: k.ownerPub, viewPub: k.viewPub });
const assetOf = (tokenId) => (tokenId === 1n ? "SEI" : "USDC");
export async function balances(d) {
    await d.wallet.sync();
    d.persist();
    // No SEI row on Celo: asset id 1 there is CELO, which this server does not expose.
    return {
        chain: d.chain, chainId: Number(d.chainId), label: d.label, address: addressOf(d.wallet.keys),
        ...(d.chain === "sei" ? { SEI: formatAmount(d.wallet.balance(1n), "SEI") } : {}),
        USDC: formatAmount(d.wallet.balance(2n), "USDC"),
    };
}
/** Check, reserve, run, record. The reservation stops two calls from both fitting under a limit. */
async function spend(d, agent, r, run) {
    const req = { ...r, chainId: Number(d.chainId) };
    return exclusive(async () => {
        const p = d.policy();
        const fresh = p.agents.find((a) => a.id === agent.id) ?? agent;
        const why = check(p, fresh, req);
        if (why)
            throw new Error(why);
        record(p, fresh, req, "pending");
        d.save(p);
        try {
            const out = await run();
            const q = d.policy();
            const s = q.ledger.findLast((x) => x.agentId === agent.id && x.tx === "pending");
            if (s)
                s.tx = out.hash;
            d.save(q);
            return out;
        }
        catch (e) {
            const q = d.policy();
            const i = q.ledger.findLastIndex((x) => x.agentId === agent.id && x.tx === "pending");
            if (i >= 0)
                q.ledger.splice(i, 1);
            d.save(q);
            throw e;
        }
    });
}
async function submitAndWait(d, tx) {
    const { hash } = await d.submit(tx);
    const rc = await d.wallet.client.waitForTransactionReceipt({ hash });
    if (rc.status !== "success")
        throw new Error(`transaction reverted: ${hash}`);
    await d.wallet.sync(rc.blockNumber);
    d.persist();
    return hash;
}
export async function pay(d, agent, o) {
    assertAssetAllowed(d.chain, o.asset);
    const to = o.to.trim();
    decodeAddress(to);
    const amount = parseAmount(o.amount, o.asset);
    return spend(d, agent, { kind: "pay", asset: o.asset, amount, to }, async () => {
        await d.wallet.sync();
        const tx = await d.wallet.payAddress(ASSETS[o.asset].tokenId, amount, decodeAddress(to));
        return { hash: await submitAndWait(d, tx) };
    });
}
export async function createLink(d, agent, o) {
    assertAssetAllowed(d.chain, o.asset);
    const amount = parseAmount(o.amount, o.asset);
    return spend(d, agent, { kind: "link", asset: o.asset, amount }, async () => {
        await d.wallet.sync();
        const { url, tx } = await d.wallet.createPaymentLink(ASSETS[o.asset].tokenId, amount, undefined, APP_ORIGIN);
        return { hash: await submitAndWait(d, tx), url };
    });
}
/** Receiving only: an invoice link to this wallet, or to the invoice's own address with `own`.
 *  The request names this server's chain and pool, so it can only be paid there. */
export function invoice(d, o) {
    assertAssetAllowed(d.chain, o.asset);
    const label = invoiceLabel({ ref: o.ref, due: o.due });
    const keys = o.own ? invoiceKeys(d.seed, o.ref) : d.wallet.keys;
    const r = requestFor({ ownerPub: keys.ownerPub, viewPub: keys.viewPub }, d.chainId, d.pool, { tokenId: ASSETS[o.asset].tokenId, amount: parseAmount(o.amount, o.asset), label });
    return { url: formatRequest(r, APP_ORIGIN), address: addressOf(keys), label, chain: d.chain, chainId: Number(d.chainId) };
}
export function report(d, agent) {
    const p = d.policy();
    const today = (a) => formatAmount(spentToday(p, agent.id, a, new Date(), Number(d.chainId)), a);
    const lim = (v, a) => (v === undefined ? "not allowed" : formatAmount(BigInt(v), a));
    return {
        agent: agent.name, expiresAt: agent.expiresAt, chain: d.chain, chainId: Number(d.chainId), label: d.label,
        SEI: { spentToday: today("SEI"), dailyLimit: lim(agent.rules.daily.SEI, "SEI"), perPayment: lim(agent.rules.perPayment.SEI, "SEI") },
        USDC: { spentToday: today("USDC"), dailyLimit: lim(agent.rules.daily.USDC, "USDC"), perPayment: lim(agent.rules.perPayment.USDC, "USDC") },
        recipients: agent.rules.recipients, hosts: agent.rules.hosts, links: agent.rules.links,
        recent: p.ledger.filter((s) => s.agentId === agent.id).slice(-10).map((s) => ({ at: s.at, kind: s.kind, asset: s.asset, amount: formatAmount(BigInt(s.amount), s.asset), to: s.to, tx: s.tx, chainId: s.chainId ?? 1328 })),
    };
}
/** x402-style fetch: if the URL answers 402 with a Batin requirement, pay within the rules and retry. */
export async function paidFetch(d, agent, o) {
    const u = new URL(o.url);
    if (u.protocol !== "https:" && !(u.hostname === "localhost" || u.hostname === "127.0.0.1"))
        throw new Error("only https URLs");
    const init = { method: o.method ?? "GET", body: o.body, headers: o.body ? { "content-type": "application/json" } : undefined };
    const first = await d.fetch(u, init);
    if (first.status !== 402)
        return { status: first.status, paid: null, body: (await first.text()).slice(0, 20_000) };
    const req = pickRequirements(await first.json().catch(() => null));
    if (!req)
        throw new Error("the server asked for payment, but not in a way Batin can pay");
    // A requirement for another pool/chain must never be paid from this wallet:
    // the seller would claim on its chain and this payment would land on ours.
    if (BigInt(req.chainId) !== d.chainId || req.pool.toLowerCase() !== d.pool.toLowerCase()) {
        throw new Error(`the server asks for payment on chain ${req.chainId} (pool ${req.pool}); this server pays on ${d.label}, chain ${d.chainId}. Not paying.`);
    }
    const asset = assetOf(BigInt(req.tokenId));
    assertAssetAllowed(d.chain, asset);
    const amount = BigInt(req.maxAmountRequired);
    if (o.maxAmount !== undefined && amount > parseAmount(o.maxAmount, asset))
        throw new Error(`the price, ${formatAmount(amount, asset)} ${asset}, is above the most you said to pay`);
    const paid = await spend(d, agent, { kind: "x402", asset, amount, host: u.hostname.toLowerCase() }, async () => {
        await d.wallet.sync();
        const r = await payRequirements(d.wallet, d.submit, req, { origin: APP_ORIGIN });
        d.persist();
        return r;
    });
    const second = await d.fetch(u, { ...init, headers: { ...init.headers, "x-payment": paid.header } });
    return { status: second.status, paid: { asset, amount: formatAmount(amount, asset), tx: paid.hash, receipt: paid.link }, body: (await second.text()).slice(0, 20_000) };
}
// Escrow pay-on-proof: reservation under agent limits; funds move only on
// matching deliverable hash. Server-enforced v1, not on-chain escrow.
const escrows = () => readJson("escrows.json", () => []);
export function escrowCreate(d, agent, o) {
    assertAssetAllowed(d.chain, o.asset);
    const p = d.policy();
    const why = check(p, agent, { kind: "pay", asset: o.asset, amount: parseAmount(o.amount, o.asset), to: o.to.trim(), chainId: Number(d.chainId) });
    if (why)
        throw new Error(why);
    const list = escrows();
    const e = createEscrow(list, { agentId: agent.id, to: o.to.trim(), asset: o.asset, amount: o.amount, proofHash: o.proofHash, chainId: Number(d.chainId), hours: o.hours });
    writeJson("escrows.json", list);
    return e;
}
export async function escrowRelease(d, agent, o) {
    const list = escrows();
    const e = checkRelease(list, o.id, o.deliverable, Number(d.chainId));
    if (e.agentId !== agent.id)
        throw new Error("escrow belongs to another agent");
    const r = await pay(d, agent, { to: e.to, asset: e.asset, amount: e.amount });
    e.status = "released";
    e.tx = r.hash;
    writeJson("escrows.json", list);
    return e;
}
/** All of the agent's escrows, each tagged with its chain (old rows = Sei),
 *  so an escrow held on the other chain is visible, not silently missing. */
export function escrowList(agent) { return escrows().filter(e => e.agentId === agent.id).map(e => ({ ...e, chainId: e.chainId ?? 1328 })); }
