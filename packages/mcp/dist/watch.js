// Webhooks for a merchant backend. Runs next to the backend with the merchant's own seed, scans the
// pool, and POSTs a signed event when an invoice is paid or a payment arrives. A Batin server can't
// do this for you: only the holder of the view key can see what arrived.
//   batin-signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, `${t}.${body}`)>
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { scanEvents, invoiceKeys, DEPLOYMENT } from "batin-sdk";
import { readJson, writeJson } from "./store.js";
import { ASSETS, formatAmount, parseAmount } from "./policy.js";
import { addressOf } from "./service.js";
export const loadInvoices = () => readJson("invoices.json", () => []);
export const saveInvoices = (v) => writeJson("invoices.json", v);
export function sign(secret, body, t = Math.floor(Date.now() / 1000)) {
    return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
}
/** For the receiving backend: true if the header matches the body and is at most `toleranceS` old. */
export function verifySignature(secret, body, header, toleranceS = 300, now = Math.floor(Date.now() / 1000)) {
    const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header.trim());
    if (!m)
        return false;
    const t = Number(m[1]);
    if (Math.abs(now - t) > toleranceS)
        return false;
    const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"), "hex");
    const got = Buffer.from(m[2], "hex");
    return want.length === got.length && timingSafeEqual(want, got);
}
export async function deliver(url, secret, ev, f = fetch, tries = 4) {
    const body = JSON.stringify(ev);
    for (let i = 0; i < tries; i++) {
        try {
            const r = await f(url, { method: "POST", headers: { "content-type": "application/json", "batin-signature": sign(secret, body), "batin-event-id": ev.id }, body });
            if (r.ok)
                return true;
        }
        catch { }
        await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    }
    return false;
}
/** One pass: returns the events to send and updates invoices/state in place. */
export function detect(deps, invoices, state, now = new Date()) {
    const ev = deps.wallet.cache?.events;
    const st = deps.wallet.state;
    if (!ev || !st)
        return [];
    const out = [];
    const seen = new Set(state.seen);
    for (const n of st.notes) {
        const k = n.commitment.toString();
        if (n.kind !== "note" || seen.has(k))
            continue;
        seen.add(k);
        const asset = n.note.tokenId === 1n ? "SEI" : "USDC";
        out.push({ id: randomUUID(), type: "payment.received", createdAt: now.toISOString(), data: { address: addressOf(deps.wallet.keys), asset, amount: formatAmount(n.note.amount, asset), leafIndex: n.leafIndex } });
    }
    for (const inv of invoices) {
        if (inv.paidAt)
            continue;
        const keys = invoiceKeys(deps.seed, inv.ref);
        const r = scanEvents(ev, keys, DEPLOYMENT.chainId, DEPLOYMENT.pool);
        const got = r.notes.filter((n) => n.kind === "note" && n.note.tokenId === ASSETS[inv.asset].tokenId).reduce((t, n) => t + n.note.amount, 0n);
        if (got >= parseAmount(inv.amount, inv.asset)) {
            inv.paidAt = now.toISOString();
            out.push({ id: randomUUID(), type: "invoice.paid", createdAt: now.toISOString(), data: { ref: inv.ref, asset: inv.asset, amount: inv.amount, received: formatAmount(got, inv.asset), due: inv.due ?? null, address: inv.address } });
        }
    }
    state.seen = [...seen];
    return out;
}
export async function watch(deps, o) {
    const log = o.log ?? ((s) => process.stderr.write(s + "\n"));
    let first = !readJson("watch-state.json", () => null);
    for (;;) {
        try {
            await deps.wallet.sync();
            deps.persist();
            const invoices = loadInvoices();
            const state = readJson("watch-state.json", () => ({ seen: [] }));
            let events = detect(deps, invoices, state);
            // The first run marks existing notes as seen instead of announcing the whole history.
            if (first && events.length)
                events = events.filter((e) => e.type !== "payment.received");
            for (const e of events)
                log(`${e.type} ${JSON.stringify(e.data)} -> ${(await deliver(o.webhook, o.secret, e)) ? "delivered" : "FAILED"}`);
            saveInvoices(invoices);
            writeJson("watch-state.json", state);
        }
        catch (e) {
            log("watch: " + (e?.message ?? e));
        }
        first = false;
        if (o.once)
            return;
        await new Promise((r) => setTimeout(r, o.intervalS * 1000));
    }
}
