// The money side of the server: one Batin wallet (the operator's seed), the agent rules, and the
// spend ledger. Tools call these functions; nothing here trusts the agent's word about limits.
import { readFileSync } from "node:fs";
import {
  BatinWallet, PoolEventCache, batinSubmitter, decodeAddress, deriveKeys, encodeAddress, publicClient, restoreBackup,
  pickRequirements, payRequirements, invoiceLabel, invoiceKeys, requestFor, formatRequest, DEPLOYMENT,
  type Submitter, type Prover, type AccountKeys, type PaymentRequirements,
} from "batin-sdk";
import type { PublicClient } from "viem";
import { check, record, spentToday, formatAmount, parseAmount, ASSETS, type Agent, type Asset, type PolicyFile, type SpendRequest } from "./policy.ts";
import { loadPolicy, savePolicy, exclusive, readJson, writeJson } from "./store.ts";
import { nodeProver } from "./prover.ts";
import { createEscrow, checkRelease, type Escrow } from "./escrow.ts";

export const APP_ORIGIN = "https://batin.online";


export async function loadSeed(env = process.env): Promise<Uint8Array> {
  if (env.BATIN_SEED) {
    const h = env.BATIN_SEED.replace(/^0x/, "");
    if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new Error("BATIN_SEED must be 32 bytes of hex");
    return Uint8Array.from(Buffer.from(h, "hex"));
  }
  if (env.BATIN_BACKUP_FILE && env.BATIN_PASSPHRASE) {
    return restoreBackup(JSON.parse(readFileSync(env.BATIN_BACKUP_FILE, "utf8")), { passphrase: env.BATIN_PASSPHRASE });
  }
  throw new Error("Set BATIN_SEED, or BATIN_BACKUP_FILE and BATIN_PASSPHRASE (a Batin backup file and its passphrase).");
}

export interface Deps { wallet: BatinWallet; submit: Submitter; seed: Uint8Array; persist: () => void; policy: () => PolicyFile; save: (p: PolicyFile) => void; fetch: typeof fetch }

export async function makeDeps(): Promise<Deps> {
  const seed = await loadSeed();
  const client = publicClient(process.env.BATIN_RPC || undefined) as PublicClient;
  let cache: PoolEventCache | undefined;
  try { const raw = readJson<string | null>("events.json", () => null); if (raw) cache = PoolEventCache.fromJSON(raw); } catch { cache = undefined; }
  const prover: Prover = await nodeProver();
  const wallet = new BatinWallet(deriveKeys(seed), { client, prover, cache });
  return {
    wallet, seed, submit: batinSubmitter(), fetch: globalThis.fetch,
    persist: () => { if (wallet.cache) writeJson("events.json", wallet.cache.toJSON()); },
    policy: loadPolicy, save: savePolicy,
  };
}

export const addressOf = (k: AccountKeys) => encodeAddress({ ownerPub: k.ownerPub, viewPub: k.viewPub });
const assetOf = (tokenId: bigint): Asset => (tokenId === 1n ? "SEI" : "USDC");

export async function balances(d: Deps) {
  await d.wallet.sync();
  d.persist();
  return { address: addressOf(d.wallet.keys), SEI: formatAmount(d.wallet.balance(1n), "SEI"), USDC: formatAmount(d.wallet.balance(2n), "USDC") };
}

/** Check, reserve, run, record. The reservation stops two calls from both fitting under a limit. */
async function spend<T extends { hash: string }>(d: Deps, agent: Agent, r: SpendRequest, run: () => Promise<T>): Promise<T> {
  return exclusive(async () => {
    const p = d.policy();
    const fresh = p.agents.find((a) => a.id === agent.id) ?? agent;
    const why = check(p, fresh, r);
    if (why) throw new Error(why);
    record(p, fresh, r, "pending");
    d.save(p);
    try {
      const out = await run();
      const q = d.policy();
      const s = q.ledger.findLast((x) => x.agentId === agent.id && x.tx === "pending");
      if (s) s.tx = out.hash;
      d.save(q);
      return out;
    } catch (e) {
      const q = d.policy();
      const i = q.ledger.findLastIndex((x) => x.agentId === agent.id && x.tx === "pending");
      if (i >= 0) q.ledger.splice(i, 1);
      d.save(q);
      throw e;
    }
  });
}

async function submitAndWait(d: Deps, tx: Parameters<Submitter>[0]) {
  const { hash } = await d.submit(tx);
  const rc = await d.wallet.client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`transaction reverted: ${hash}`);
  await d.wallet.sync(rc.blockNumber);
  d.persist();
  return hash;
}

export async function pay(d: Deps, agent: Agent, o: { to: string; asset: Asset; amount: string }) {
  const to = o.to.trim();
  decodeAddress(to);
  const amount = parseAmount(o.amount, o.asset);
  return spend(d, agent, { kind: "pay", asset: o.asset, amount, to }, async () => {
    await d.wallet.sync();
    const tx = await d.wallet.payAddress(ASSETS[o.asset].tokenId, amount, decodeAddress(to));
    return { hash: await submitAndWait(d, tx) };
  });
}

export async function createLink(d: Deps, agent: Agent, o: { asset: Asset; amount: string }) {
  const amount = parseAmount(o.amount, o.asset);
  return spend(d, agent, { kind: "link", asset: o.asset, amount }, async () => {
    await d.wallet.sync();
    const { url, tx } = await d.wallet.createPaymentLink(ASSETS[o.asset].tokenId, amount, undefined, APP_ORIGIN);
    return { hash: await submitAndWait(d, tx), url };
  });
}

/** Receiving only: an invoice link to this wallet, or to the invoice's own address with `own`. */
export function invoice(d: Deps, o: { ref: string; asset: Asset; amount: string; due?: string; own?: boolean }) {
  const label = invoiceLabel({ ref: o.ref, due: o.due });
  const keys = o.own ? invoiceKeys(d.seed, o.ref) : d.wallet.keys;
  const r = requestFor({ ownerPub: keys.ownerPub, viewPub: keys.viewPub }, DEPLOYMENT.chainId, DEPLOYMENT.pool, { tokenId: ASSETS[o.asset].tokenId, amount: parseAmount(o.amount, o.asset), label });
  return { url: formatRequest(r, APP_ORIGIN), address: addressOf(keys), label };
}

export function report(d: Deps, agent: Agent) {
  const p = d.policy();
  const today = (a: Asset) => formatAmount(spentToday(p, agent.id, a), a);
  const lim = (v: string | undefined, a: Asset) => (v === undefined ? "not allowed" : formatAmount(BigInt(v), a));
  return {
    agent: agent.name, expiresAt: agent.expiresAt,
    SEI: { spentToday: today("SEI"), dailyLimit: lim(agent.rules.daily.SEI, "SEI"), perPayment: lim(agent.rules.perPayment.SEI, "SEI") },
    USDC: { spentToday: today("USDC"), dailyLimit: lim(agent.rules.daily.USDC, "USDC"), perPayment: lim(agent.rules.perPayment.USDC, "USDC") },
    recipients: agent.rules.recipients, hosts: agent.rules.hosts, links: agent.rules.links,
    recent: p.ledger.filter((s) => s.agentId === agent.id).slice(-10).map((s) => ({ at: s.at, kind: s.kind, asset: s.asset, amount: formatAmount(BigInt(s.amount), s.asset), to: s.to, tx: s.tx })),
  };
}

/** x402-style fetch: if the URL answers 402 with a Batin requirement, pay within the rules and retry. */
export async function paidFetch(d: Deps, agent: Agent, o: { url: string; method?: string; body?: string; maxAmount?: string }) {
  const u = new URL(o.url);
  if (u.protocol !== "https:" && !(u.hostname === "localhost" || u.hostname === "127.0.0.1")) throw new Error("only https URLs");
  const init: RequestInit = { method: o.method ?? "GET", body: o.body, headers: o.body ? { "content-type": "application/json" } : undefined };
  const first = await d.fetch(u, init);
  if (first.status !== 402) return { status: first.status, paid: null, body: (await first.text()).slice(0, 20_000) };
  const req: PaymentRequirements | null = pickRequirements(await first.json().catch(() => null));
  if (!req) throw new Error("the server asked for payment, but not in a way Batin can pay");
  const asset = assetOf(BigInt(req.tokenId));
  const amount = BigInt(req.maxAmountRequired);
  if (o.maxAmount !== undefined && amount > parseAmount(o.maxAmount, asset)) throw new Error(`the price, ${formatAmount(amount, asset)} ${asset}, is above the most you said to pay`);
  const paid = await spend(d, agent, { kind: "x402", asset, amount, host: u.hostname.toLowerCase() }, async () => {
    await d.wallet.sync();
    const r = await payRequirements(d.wallet, d.submit, req, { origin: APP_ORIGIN });
    d.persist();
    return r;
  });
  const second = await d.fetch(u, { ...init, headers: { ...(init.headers as any), "x-payment": paid.header } });
  return { status: second.status, paid: { asset, amount: formatAmount(amount, asset), tx: paid.hash, receipt: paid.link }, body: (await second.text()).slice(0, 20_000) };
}

// Escrow pay-on-proof: reservation under agent limits; funds move only on
// matching deliverable hash. Server-enforced v1, not on-chain escrow.
const escrows=()=>readJson<Escrow[]>("escrows.json",()=>[]);
export function escrowCreate(d:Deps,agent:Agent,o:{to:string;asset:Asset;amount:string;proofHash:string;hours?:number}){
  const p=d.policy(); const why=check(p,agent,{kind:"pay",asset:o.asset,amount:parseAmount(o.amount,o.asset),to:o.to.trim()});
  if(why) throw new Error(why);
  const list=escrows(); const e=createEscrow(list,{agentId:agent.id,to:o.to.trim(),asset:o.asset,amount:o.amount,proofHash:o.proofHash,hours:o.hours});
  writeJson("escrows.json",list); return e;
}
export async function escrowRelease(d:Deps,agent:Agent,o:{id:string;deliverable:string}){
  const list=escrows(); const e=checkRelease(list,o.id,o.deliverable);
  if(e.agentId!==agent.id) throw new Error("escrow belongs to another agent");
  const r=await pay(d,agent,{to:e.to,asset:e.asset,amount:e.amount});
  e.status="released"; e.tx=r.hash; writeJson("escrows.json",list); return e;
}
export function escrowList(agent:Agent){ return escrows().filter(e=>e.agentId===agent.id); }
