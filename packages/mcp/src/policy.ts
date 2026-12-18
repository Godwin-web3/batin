// Agent keys and spending rules. Each agent gets its own random key; the server stores only its
// SHA-256 hash with the agent's rules. Every spend is checked here BEFORE anything is proved or
// sent, and recorded after it lands. This is server-side enforcement: it binds an agent that can
// only reach the money through this server. It is not a cryptographic limit inside the proof.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type Asset = "SEI" | "USDC";
export const ASSETS: Record<Asset, { tokenId: bigint; decimals: number }> = {
  SEI: { tokenId: 1n, decimals: 18 },
  USDC: { tokenId: 2n, decimals: 6 },
};

export interface AgentRules {
  /** Largest single payment, in base units, per asset. Missing asset = the agent can't spend it. */
  perPayment: Partial<Record<Asset, string>>;
  /** Total per UTC day, in base units, per asset. */
  daily: Partial<Record<Asset, string>>;
  /** batin1 addresses the agent may pay directly. Empty = none. */
  recipients: string[];
  /** Hosts the agent may pay through x402 (exact host names). Empty = none. */
  hosts: string[];
  /** May the agent create claim links (money anyone holding the link can take)? */
  links: boolean;
}
export interface Agent {
  id: string;
  name: string;
  keyHash: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  rules: AgentRules;
}
export interface Spend { agentId: string; at: string; asset: Asset; amount: string; kind: "pay" | "link" | "x402"; to: string; tx: string; /** Chain the spend landed on. Missing in old ledgers = Sei Atlantic-2 (1328), the only chain then. */ chainId?: number }
export interface PolicyFile { v: 1; agents: Agent[]; ledger: Spend[] }

export const emptyPolicy = (): PolicyFile => ({ v: 1, agents: [], ledger: [] });
export const hashKey = (key: string) => createHash("sha256").update(key, "utf8").digest("hex");

export function parseAmount(s: string, asset: Asset): bigint {
  const t = s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new TypeError(`bad amount "${s}"`);
  const [w, f = ""] = t.split(".");
  const d = ASSETS[asset].decimals;
  if (f.length > d) throw new TypeError(`${asset} has ${d} decimals`);
  return BigInt(w) * 10n ** BigInt(d) + BigInt((f + "0".repeat(d)).slice(0, d) || "0");
}
export function formatAmount(v: bigint, asset: Asset): string {
  const d = ASSETS[asset].decimals, s = v.toString().padStart(d + 1, "0");
  const f = s.slice(-d).replace(/0+$/, "");
  return s.slice(0, -d) + (f ? "." + f : "");
}

export function newAgent(p: PolicyFile, o: { name: string; rules: AgentRules; days?: number; now?: Date }): { agent: Agent; key: string } {
  const name = o.name.trim();
  if (!/^[\w .-]{1,40}$/.test(name)) throw new TypeError("name: 1 to 40 letters, digits, space, . _ -");
  if (p.agents.some((a) => a.name === name && !a.revokedAt)) throw new Error(`an active agent is already called "${name}"`);
  const now = o.now ?? new Date();
  const key = "bak_" + randomBytes(32).toString("base64url");
  const agent: Agent = {
    id: "ag_" + randomBytes(6).toString("hex"), name, keyHash: hashKey(key), createdAt: now.toISOString(),
    expiresAt: o.days ? new Date(now.getTime() + o.days * 86_400_000).toISOString() : null, revokedAt: null, rules: o.rules,
  };
  p.agents.push(agent);
  return { agent, key };
}

export function revokeAgent(p: PolicyFile, idOrName: string, now = new Date()): Agent {
  const a = p.agents.find((x) => (x.id === idOrName || x.name === idOrName) && !x.revokedAt);
  if (!a) throw new Error(`no active agent "${idOrName}"`);
  a.revokedAt = now.toISOString();
  return a;
}

/** Finds the agent for a presented key. Constant-time compare on the hashes. */
export function agentForKey(p: PolicyFile, key: string | undefined, now = new Date()): { agent: Agent } | { error: string } {
  if (!key || !key.startsWith("bak_")) return { error: "missing agent key" };
  const h = Buffer.from(hashKey(key), "hex");
  const a = p.agents.find((x) => { const y = Buffer.from(x.keyHash, "hex"); return y.length === h.length && timingSafeEqual(y, h); });
  if (!a) return { error: "unknown agent key" };
  if (a.revokedAt) return { error: "this agent key was revoked" };
  if (a.expiresAt && Date.parse(a.expiresAt) <= now.getTime()) return { error: "this agent key has expired" };
  return { agent: a };
}

const day = (d: Date) => d.toISOString().slice(0, 10);
/** Daily totals are per chain: a Sei spend must not eat a Celo daily limit, or the reverse.
 *  Ledger rows written before chainId existed were Sei (1328). No chainId = count every chain. */
export function spentToday(p: PolicyFile, agentId: string, asset: Asset, now = new Date(), chainId?: number): bigint {
  const today = day(now);
  return p.ledger.filter((s) => s.agentId === agentId && s.asset === asset && s.at.slice(0, 10) === today && (chainId === undefined || (s.chainId ?? 1328) === chainId)).reduce((t, s) => t + BigInt(s.amount), 0n);
}

export interface SpendRequest { kind: "pay" | "link" | "x402"; asset: Asset; amount: bigint; to?: string; host?: string; chainId?: number }

/** Null if allowed; otherwise a plain reason the agent can show. */
export function check(p: PolicyFile, agent: Agent, r: SpendRequest, now = new Date()): string | null {
  if (agent.revokedAt) return "this agent key was revoked";
  if (agent.expiresAt && Date.parse(agent.expiresAt) <= now.getTime()) return "this agent key has expired";
  if (r.amount <= 0n) return "amount must be above zero";
  const per = agent.rules.perPayment[r.asset], daily = agent.rules.daily[r.asset];
  if (per === undefined || daily === undefined) return `this agent may not spend ${r.asset}`;
  if (r.amount > BigInt(per)) return `above this agent's limit of ${formatAmount(BigInt(per), r.asset)} ${r.asset} per payment`;
  const used = spentToday(p, agent.id, r.asset, now, r.chainId);
  if (used + r.amount > BigInt(daily)) return `above this agent's daily limit: ${formatAmount(used, r.asset)} of ${formatAmount(BigInt(daily), r.asset)} ${r.asset} used today`;
  if (r.kind === "pay" && !agent.rules.recipients.includes(r.to ?? "")) return "that recipient isn't on this agent's allowlist";
  if (r.kind === "link" && !agent.rules.links) return "this agent may not create claim links";
  if (r.kind === "x402" && !agent.rules.hosts.includes((r.host ?? "").toLowerCase())) return "that host isn't on this agent's allowlist";
  return null;
}

export function record(p: PolicyFile, agent: Agent, r: SpendRequest, tx: string, now = new Date()) {
  p.ledger.push({ agentId: agent.id, at: now.toISOString(), asset: r.asset, amount: r.amount.toString(), kind: r.kind, to: r.kind === "x402" ? r.host ?? "" : r.kind === "link" ? "link" : r.to ?? "", tx, ...(r.chainId === undefined ? {} : { chainId: r.chainId }) });
}
