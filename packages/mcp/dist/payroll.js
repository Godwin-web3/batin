// Server-side payroll runs: pay every row of a CSV (name, address, amount) from the operator's
// wallet, one private payment each, and write a results file. Put it in cron for a recurring run.
// A row that already succeeded in a results file from the same day is skipped, so a rerun is safe.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { decodeAddress } from "batin-sdk";
import { parseAmount, formatAmount, ASSETS } from "./policy.js";
import { assertAssetAllowed } from "./service.js";
export function parseCsv(text, asset) {
    const rows = [], errors = [];
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
    lines.forEach((raw, i) => {
        const l = raw.trim();
        if (!l || l.startsWith("#"))
            return;
        const c = l.split(/[,;\t]/).map((x) => x.trim().replace(/^"|"$/g, ""));
        if (i === 0 && /name|address|amount/i.test(l) && !c.some((x) => x.startsWith("batin1")))
            return;
        const [name, address, amount] = c.length >= 3 ? c : ["", c[0], c[1]];
        try {
            decodeAddress(address ?? "");
        }
        catch {
            errors.push(`line ${i + 1}: not a batin1 address`);
            return;
        }
        try {
            rows.push({ line: i + 1, name: name ?? "", address, amount: parseAmount(amount ?? "", asset) });
        }
        catch {
            errors.push(`line ${i + 1}: bad amount`);
        }
    });
    if (rows.length > 200)
        errors.push("at most 200 people per run");
    return { rows, errors };
}
export async function runPayroll(deps, o) {
    assertAssetAllowed(deps.chain, o.asset); // SEI payroll cannot run on Celo Sepolia
    const log = o.log ?? ((s) => process.stderr.write(s + "\n"));
    const { rows, errors } = parseCsv(readFileSync(o.csv, "utf8"), o.asset);
    if (errors.length)
        throw new Error(errors.join("\n"));
    const total = rows.reduce((t, r) => t + r.amount, 0n);
    await deps.wallet.sync();
    const have = deps.wallet.balance(ASSETS[o.asset].tokenId);
    log(`${rows.length} people, ${formatAmount(total, o.asset)} ${o.asset}; hidden balance ${formatAmount(have, o.asset)} ${o.asset}`);
    if (total > have)
        throw new Error("not enough in the hidden balance for this run");
    if (o.dryRun)
        return;
    const today = new Date().toISOString().slice(0, 10);
    const done = new Set();
    if (existsSync(o.out))
        for (const l of readFileSync(o.out, "utf8").split("\n").slice(1)) {
            const c = l.split(",");
            if (c[0]?.startsWith(today) && c[5] === "paid")
                done.add(`${c[1]}|${c[2]}|${c[3]}`);
        }
    const out = ["at,line,address,amount,asset,status,tx"];
    for (const r of rows) {
        const key = `${r.line}|${r.address}|${formatAmount(r.amount, o.asset)}`;
        if (done.has(key)) {
            out.push(`${today},${r.line},${r.address},${formatAmount(r.amount, o.asset)},${o.asset},paid,already`);
            continue;
        }
        try {
            await deps.wallet.sync();
            const tx = await deps.wallet.payAddress(ASSETS[o.asset].tokenId, r.amount, decodeAddress(r.address));
            const { hash } = await deps.submit(tx);
            const rc = await deps.wallet.client.waitForTransactionReceipt({ hash });
            if (rc.status !== "success")
                throw new Error("reverted");
            await deps.wallet.sync(rc.blockNumber);
            out.push(`${new Date().toISOString()},${r.line},${r.address},${formatAmount(r.amount, o.asset)},${o.asset},paid,${hash}`);
            log(`paid ${r.name || r.address.slice(0, 14)} ${formatAmount(r.amount, o.asset)} ${o.asset}`);
        }
        catch (e) {
            out.push(`${new Date().toISOString()},${r.line},${r.address},${formatAmount(r.amount, o.asset)},${o.asset},failed,${String(e?.message ?? e).replace(/[,\n]/g, " ").slice(0, 120)}`);
            log(`FAILED line ${r.line}: ${e?.message ?? e}`);
            writeFileSync(o.out, out.join("\n") + "\n");
            deps.persist();
            throw new Error(`stopped at line ${r.line}; rerun to continue (paid rows are skipped)`);
        }
        writeFileSync(o.out, out.join("\n") + "\n");
    }
    deps.persist();
}
