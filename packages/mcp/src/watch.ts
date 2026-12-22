// Webhooks for a merchant backend. Runs next to the backend with the merchant's own seed, scans the
// pool, and POSTs a signed event when an invoice is paid or a payment arrives. A Batin server can't
// do this for you: only the holder of the view key can see what arrived.
//   batin-signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, `${t}.${body}`)>
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { scanEvents, invoiceKeys } from "batin-sdk";
import { readJson, writeJson } from "./store.ts";
import { ASSETS, formatAmount, parseAmount, type Asset } from "./policy.ts";
import type { Deps } from "./service.ts";
import { addressOf } from "./service.ts";

export interface Invoice { ref: string; asset: Asset; amount: string; due?: string; createdAt: string; address: string; paidAt?: string; notified?: boolean; /** Chain the invoice asks to be paid on. Missing in old files = Sei (1328). */ chainId?: number }
interface WatchState { seen: string[] }
export interface WebhookEvent { id: string; type: "invoice.paid" | "payment.received"; createdAt: string; data: Record<string, unknown> }

export const loadInvoices = () => readJson<Invoice[]>("invoices.json", () => []);
export const saveInvoices = (v: Invoice[]) => writeJson("invoices.json", v);

export function sign(secret: string, body: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}

/** For the receiving backend: true if the header matches the body and is at most `toleranceS` old. */
export function verifySignature(secret: string, body: string, header: string, toleranceS = 300, now = Math.floor(Date.now() / 1000)): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header.trim());
  if (!m) return false;
  const t = Number(m[1]);
  if (Math.abs(now - t) > toleranceS) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"), "hex");
  const got = Buffer.from(m[2], "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}

export async function deliver(url: string, secret: string, ev: WebhookEvent, f: typeof fetch = fetch, tries = 4): Promise<boolean> {
  const body = JSON.stringify(ev);
  for (let i = 0; i < tries; i++) {
    try {
      const r = await f(url, { method: "POST", headers: { "content-type": "application/json", "batin-signature": sign(secret, body), "batin-event-id": ev.id }, body });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
  }
  return false;
}

/** One pass: returns the events to send and updates invoices/state in place. */
export function detect(deps: Pick<Deps, "wallet" | "seed">, invoices: Invoice[], state: WatchState, now = new Date()): WebhookEvent[] {
  const ev = deps.wallet.cache?.events;
  const st = deps.wallet.state;
  if (!ev || !st) return [];
  const out: WebhookEvent[] = [];
  const seen = new Set(state.seen);
  // The wallet knows its chain/pool (Sei by default, Celo Sepolia with
  // BATIN_CHAIN=celo-sepolia). Asset id 1 is SEI on Sei, CELO on Celo.
  const chainId = deps.wallet.chainId ?? 1328n;
  for (const n of st.notes) {
    const k = n.commitment.toString();
    if (n.kind !== "note" || seen.has(k)) continue;
    seen.add(k);
    if (n.note.tokenId !== 1n && n.note.tokenId !== 2n) continue; // USDG/cNGN: never mislabel as USDC
    const asset: Asset = n.note.tokenId === 1n ? "SEI" : "USDC";
    const label = n.note.tokenId === 1n && chainId === 11142220n ? "CELO" : asset;
    out.push({ id: randomUUID(), type: "payment.received", createdAt: now.toISOString(), data: { address: addressOf(deps.wallet.keys), asset: label, amount: formatAmount(n.note.amount, asset), leafIndex: n.leafIndex, chainId: Number(chainId) } });
  }
  for (const inv of invoices) {
    if (inv.paidAt) continue;
    if ((inv.chainId ?? 1328) !== Number(chainId)) continue; // paid on another chain is not paid here
    const keys = invoiceKeys(deps.seed, inv.ref);
    const r = scanEvents(ev, keys, chainId, deps.wallet.pool);
    const got = r.notes.filter((n) => n.kind === "note" && n.note.tokenId === ASSETS[inv.asset].tokenId).reduce((t, n) => t + n.note.amount, 0n);
    if (got >= parseAmount(inv.amount, inv.asset)) {
      inv.paidAt = now.toISOString();
      out.push({ id: randomUUID(), type: "invoice.paid", createdAt: now.toISOString(), data: { ref: inv.ref, asset: inv.asset, amount: inv.amount, received: formatAmount(got, inv.asset), due: inv.due ?? null, address: inv.address, chainId: Number(chainId) } });
    }
  }
  state.seen = [...seen];
  return out;
}

export async function watch(deps: Deps, o: { webhook: string; secret: string; intervalS: number; once?: boolean; log?: (s: string) => void }) {
  const log = o.log ?? ((s: string) => process.stderr.write(s + "\n"));
  let first = !readJson<WatchState | null>("watch-state.json", () => null);
  for (;;) {
    try {
      await deps.wallet.sync();
      deps.persist();
      const invoices = loadInvoices();
      const state = readJson<WatchState>("watch-state.json", () => ({ seen: [] }));
      let events = detect(deps, invoices, state);
      // The first run marks existing notes as seen instead of announcing the whole history.
      if (first && events.length) events = events.filter((e) => e.type !== "payment.received");
      for (const e of events) log(`${e.type} ${JSON.stringify(e.data)} -> ${(await deliver(o.webhook, o.secret, e)) ? "delivered" : "FAILED"}`);
      saveInvoices(invoices);
      writeJson("watch-state.json", state);
    } catch (e: any) { log("watch: " + (e?.message ?? e)); }
    first = false;
    if (o.once) return;
    await new Promise((r) => setTimeout(r, o.intervalS * 1000));
  }
}
