// Files under BATIN_MCP_HOME (default ~/.batin-mcp), created with owner-only permissions.
//   agents.json   agent key hashes, rules, and the spend ledger
//   events.json   cached public pool events
//   circuit/      proving files, checked by SHA-256
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { emptyPolicy } from "./policy.js";
export function home() {
    const h = process.env.BATIN_MCP_HOME || join(homedir(), ".batin-mcp");
    mkdirSync(h, { recursive: true, mode: 0o700 });
    return h;
}
export const path = (name) => join(home(), name);
export function readJson(name, fallback) {
    const p = path(name);
    if (!existsSync(p))
        return fallback();
    return JSON.parse(readFileSync(p, "utf8"));
}
export function writeJson(name, value) {
    const p = path(name), tmp = p + ".tmp";
    writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(tmp, p);
    try {
        chmodSync(p, 0o600);
    }
    catch { }
}
export const loadPolicy = () => readJson("agents.json", emptyPolicy);
export const savePolicy = (p) => writeJson("agents.json", p);
/** Serialises spends: notes can't be spent by two proofs at once, and limits must see every spend. */
let chain = Promise.resolve();
export function exclusive(f) {
    const run = chain.then(f, f);
    chain = run.catch(() => { });
    return run;
}
