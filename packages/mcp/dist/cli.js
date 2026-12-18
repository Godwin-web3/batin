#!/usr/bin/env node
// batin-mcp: MCP server and admin commands. Testnet only (Sei Atlantic-2 by
// default, Celo Sepolia with BATIN_CHAIN=celo-sepolia). Not audited.
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BatinWallet, generateSeed, makeBackup, deriveKeys, invoiceKeys } from "batin-sdk";
import { writeFileSync } from "node:fs";
import { buildServer, VERSION } from "./server.js";
import { serveHttp } from "./http.js";
import { makeDeps, addressOf, invoice, loadSeed, resolveChain, poolForChain } from "./service.js";
import { newAgent, revokeAgent, parseAmount, formatAmount, ASSETS } from "./policy.js";
import { loadPolicy, savePolicy, home } from "./store.js";
import { watch, loadInvoices, saveInvoices } from "./watch.js";
import { runPayroll } from "./payroll.js";
const out = (s) => process.stdout.write(s + "\n");
const err = (s) => process.stderr.write(s + "\n");
const HELP = `batin-mcp ${VERSION}: private payments for AI agents (testnet only, not audited)

Chain (one per server instance; escrows and daily limits stay bound to their chain)
  BATIN_CHAIN=sei            Sei Atlantic-2 (1328), SEI + USDC. Default.
  BATIN_CHAIN=celo-sepolia   Celo Sepolia (11142220), USDC only (SEI is refused).
                             Also needs BATIN_RELAY_URL, the solver celo-relay that
                             sponsors submission, e.g.
                             BATIN_RELAY_URL=https://batin.online/api/solver/celo-relay
  BATIN_RPC=<url>            optional RPC override for the chosen chain.

Run the server
  batin-mcp                     MCP over stdio. Needs BATIN_AGENT_KEY and the wallet seed.
  batin-mcp http [--port 8787]  MCP over HTTP on 127.0.0.1; agents send their key as a Bearer token.

Wallet seed (one of)
  BATIN_SEED=<64 hex>   or   BATIN_BACKUP_FILE=<path> BATIN_PASSPHRASE=<passphrase>
  batin-mcp seed new --backup <path>   new wallet, written as an encrypted backup (uses BATIN_PASSPHRASE)
  batin-mcp address                    this wallet's batin1 address

Agents (keys are shown once; only a hash is stored in ${"$"}BATIN_MCP_HOME/agents.json)
  batin-mcp agent add --name <n> [--usdc-per 1 --usdc-daily 5] [--sei-per .. --sei-daily ..]
                      [--to batin1...]... [--host api.example.com]... [--links] [--days 30]
                      (--sei-* limits only apply when BATIN_CHAIN=sei; Celo is USDC only)
  batin-mcp agent list
  batin-mcp agent revoke <id or name>

Payroll (put it in cron for a recurring run; reruns skip rows already paid today)
  batin-mcp payroll --csv people.csv [--asset USDC] [--out results.csv] [--dry-run]

Invoices and webhooks
  batin-mcp invoice new --ref INV-1 --asset USDC --amount 5 [--due 2026-12-01]
  batin-mcp invoice list
  batin-mcp invoice sweep                    move paid invoice money into the main wallet
  batin-mcp watch --webhook <url> [--interval 30]   needs BATIN_WEBHOOK_SECRET
`;
async function main() {
    const [cmd = "stdio", sub, ...rest] = process.argv.slice(2);
    if (cmd === "--help" || cmd === "-h" || cmd === "help")
        return out(HELP);
    if (cmd === "--version")
        return out(VERSION);
    if (cmd === "agent") {
        const p = loadPolicy();
        if (sub === "list") {
            for (const a of p.agents)
                out(`${a.id}  ${a.name.padEnd(16)} ${a.revokedAt ? "revoked" : a.expiresAt && Date.parse(a.expiresAt) < Date.now() ? "expired" : "active"}  per ${fmtRules(a.rules.perPayment)}  daily ${fmtRules(a.rules.daily)}  to ${a.rules.recipients.length}  hosts ${a.rules.hosts.join(",") || "-"}  links ${a.rules.links ? "yes" : "no"}${a.expiresAt ? "  until " + a.expiresAt.slice(0, 10) : ""}`);
            if (!p.agents.length)
                out("No agents yet.");
            return;
        }
        if (sub === "revoke") {
            const a = revokeAgent(p, rest[0] ?? "");
            savePolicy(p);
            return out(`Revoked ${a.name} (${a.id}). Its key stops working on the next call.`);
        }
        if (sub === "add") {
            const { values: v } = parseArgs({ args: rest, options: {
                    name: { type: "string" }, "usdc-per": { type: "string" }, "usdc-daily": { type: "string" }, "sei-per": { type: "string" }, "sei-daily": { type: "string" },
                    to: { type: "string", multiple: true }, host: { type: "string", multiple: true }, links: { type: "boolean" }, days: { type: "string" },
                } });
            const rules = { perPayment: {}, daily: {}, recipients: v.to ?? [], hosts: (v.host ?? []).map((h) => h.toLowerCase()), links: !!v.links };
            for (const a of ["USDC", "SEI"]) {
                const per = v[`${a.toLowerCase()}-per`], daily = v[`${a.toLowerCase()}-daily`];
                if (!per && !daily)
                    continue;
                if (!per || !daily)
                    throw new Error(`give both --${a.toLowerCase()}-per and --${a.toLowerCase()}-daily`);
                rules.perPayment[a] = parseAmount(per, a).toString();
                rules.daily[a] = parseAmount(daily, a).toString();
            }
            if (resolveChain().chain === "celo-sepolia" && (v["sei-per"] || v["sei-daily"]))
                err("Note: BATIN_CHAIN=celo-sepolia is USDC only; the SEI limits are stored but only apply when the server runs with BATIN_CHAIN=sei.");
            const { agent, key } = newAgent(p, { name: v.name ?? "", rules, days: v.days ? Number(v.days) : undefined });
            savePolicy(p);
            out(`Agent ${agent.name} (${agent.id}) added.`);
            out(`Key (shown once, give it only to this agent): ${key}`);
            return;
        }
        throw new Error("agent add | list | revoke");
    }
    if (cmd === "seed" && sub === "new") {
        const { values: v } = parseArgs({ args: rest, options: { backup: { type: "string" } } });
        const pass = process.env.BATIN_PASSPHRASE;
        if (!v.backup || !pass)
            throw new Error("usage: BATIN_PASSPHRASE=... batin-mcp seed new --backup <path>");
        const seed = generateSeed();
        writeFileSync(v.backup, JSON.stringify(await makeBackup(seed, pass)), { mode: 0o600, flag: "wx" });
        const k = deriveKeys(seed);
        return out(`Wrote ${v.backup}. Address: ${addressOf(k)}`);
    }
    if (cmd === "address")
        return out(addressOf(deriveKeys(await loadSeed())));
    if (cmd === "invoice") {
        if (sub === "list") {
            for (const i of loadInvoices())
                out(`${i.ref.padEnd(14)} ${i.amount} ${i.asset}  chain ${i.chainId ?? 1328}  ${i.paidAt ? "paid " + i.paidAt.slice(0, 10) : "open"}${i.due ? "  due " + i.due : ""}`);
            return;
        }
        const seed = await loadSeed();
        if (sub === "new") {
            const { values: v } = parseArgs({ args: rest, options: { ref: { type: "string" }, asset: { type: "string" }, amount: { type: "string" }, due: { type: "string" } } });
            const asset = (v.asset ?? "USDC").toUpperCase();
            if (!(asset in ASSETS))
                throw new Error("asset is SEI or USDC");
            const list = loadInvoices();
            if (list.some((i) => i.ref === v.ref))
                throw new Error(`invoice ${v.ref} already exists`);
            const cfg = resolveChain();
            const r = invoice({ seed, wallet: new BatinWallet(deriveKeys(seed), { client: null, prover: null }), chain: cfg.chain, chainId: cfg.chainId, pool: poolForChain(cfg), label: cfg.label }, { ref: v.ref ?? "", asset, amount: v.amount ?? "", due: v.due, own: true });
            list.push({ ref: v.ref, asset, amount: v.amount, due: v.due, createdAt: new Date().toISOString(), address: r.address, chainId: Number(cfg.chainId) });
            saveInvoices(list);
            return out(r.url);
        }
        if (sub === "sweep") {
            const deps = await makeDeps();
            await deps.wallet.sync();
            const paid = loadInvoices().filter((i) => i.paidAt);
            const otherChain = paid.filter((i) => (i.chainId ?? 1328) !== Number(deps.chainId));
            if (otherChain.length)
                err(`Skipping ${otherChain.length} paid invoice(s) from another chain; sweep them with BATIN_CHAIN set to that chain.`);
            for (const inv of paid.filter((i) => (i.chainId ?? 1328) === Number(deps.chainId))) {
                const w = new BatinWallet(invoiceKeys(seed, inv.ref), { client: deps.wallet.client, prover: deps.wallet.prover, cache: deps.wallet.cache, pool: deps.pool, chainId: deps.chainId, fromBlock: deps.wallet.fromBlock, allowOtherPool: deps.chain !== "sei", useArchive: false });
                await w.sync();
                const bal = w.balance(ASSETS[inv.asset].tokenId);
                if (bal === 0n)
                    continue;
                const tx = await w.payAddress(ASSETS[inv.asset].tokenId, bal, deps.wallet.address);
                const { hash } = await deps.submit(tx);
                await deps.wallet.client.waitForTransactionReceipt({ hash });
                out(`${inv.ref}: moved ${formatAmount(bal, inv.asset)} ${inv.asset} (${hash})`);
            }
            deps.persist();
            return;
        }
        throw new Error("invoice new | list | sweep");
    }
    if (cmd === "watch") {
        const { values: v } = parseArgs({ args: [sub, ...rest].filter(Boolean), options: { webhook: { type: "string" }, interval: { type: "string" }, once: { type: "boolean" } } });
        const secret = process.env.BATIN_WEBHOOK_SECRET;
        if (!v.webhook || !secret)
            throw new Error("usage: BATIN_WEBHOOK_SECRET=... batin-mcp watch --webhook <url>");
        return watch(await makeDeps(), { webhook: v.webhook, secret, intervalS: Number(v.interval ?? 30), once: v.once });
    }
    if (cmd === "payroll") {
        const { values: v } = parseArgs({ args: [sub, ...rest].filter(Boolean), options: { csv: { type: "string" }, asset: { type: "string" }, out: { type: "string" }, "dry-run": { type: "boolean" } } });
        if (!v.csv)
            throw new Error("usage: batin-mcp payroll --csv people.csv [--asset USDC] [--out results.csv] [--dry-run]");
        const asset = (v.asset ?? "USDC").toUpperCase();
        return runPayroll(await makeDeps(), { csv: v.csv, asset, out: v.out ?? v.csv.replace(/\.csv$/i, "") + "-results.csv", dryRun: v["dry-run"] });
    }
    if (cmd === "http") {
        const { values: v } = parseArgs({ args: [sub, ...rest].filter(Boolean), options: { port: { type: "string" } } });
        const port = Number(v.port ?? 8787);
        const deps = await makeDeps();
        serveHttp(deps, port);
        return err(`batin-mcp ${VERSION} on http://127.0.0.1:${port}/mcp, paying on ${deps.label} (data in ${home()})`);
    }
    if (cmd === "stdio") {
        const deps = await makeDeps();
        await buildServer(deps, () => process.env.BATIN_AGENT_KEY).connect(new StdioServerTransport());
        return;
    }
    throw new Error(`unknown command "${cmd}". Try --help.`);
}
function fmtRules(r) {
    const s = Object.keys(r).map((a) => `${formatAmount(BigInt(r[a]), a)} ${a}`).join(" + ");
    return s || "none";
}
main().catch((e) => { err(String(e?.message ?? e)); process.exit(1); });
