// Files under BATIN_MCP_HOME (default ~/.batin-mcp), created with owner-only permissions.
//   agents.json   agent key hashes, rules, and the spend ledger
//   events.json   cached public pool events
//   circuit/      proving files, checked by SHA-256
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { emptyPolicy, type PolicyFile } from "./policy.ts";

export function home(): string {
  const h = process.env.BATIN_MCP_HOME || join(homedir(), ".batin-mcp");
  mkdirSync(h, { recursive: true, mode: 0o700 });
  return h;
}
export const path = (name: string) => join(home(), name);

export function readJson<T>(name: string, fallback: () => T): T {
  const p = path(name);
  if (!existsSync(p)) return fallback();
  return JSON.parse(readFileSync(p, "utf8")) as T;
}
export function writeJson(name: string, value: unknown) {
  const p = path(name), tmp = p + ".tmp";
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, p);
  try { chmodSync(p, 0o600); } catch {}
}
export const loadPolicy = () => readJson<PolicyFile>("agents.json", emptyPolicy);
export const savePolicy = (p: PolicyFile) => writeJson("agents.json", p);

/** Serialises spends: notes can't be spent by two proofs at once, and limits must see every spend. */
let chain: Promise<unknown> = Promise.resolve();
export function exclusive<T>(f: () => Promise<T>): Promise<T> {
  const run = chain.then(f, f);
  chain = run.catch(() => {});
  return run;
}
