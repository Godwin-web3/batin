export type Asset = "SEI" | "USDC";
export declare const ASSETS: Record<Asset, {
    tokenId: bigint;
    decimals: number;
}>;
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
export interface Spend {
    agentId: string;
    at: string;
    asset: Asset;
    amount: string;
    kind: "pay" | "link" | "x402";
    to: string;
    tx: string; /** Chain the spend landed on. Missing in old ledgers = Sei Atlantic-2 (1328), the only chain then. */
    chainId?: number;
}
export interface PolicyFile {
    v: 1;
    agents: Agent[];
    ledger: Spend[];
}
export declare const emptyPolicy: () => PolicyFile;
export declare const hashKey: (key: string) => string;
export declare function parseAmount(s: string, asset: Asset): bigint;
export declare function formatAmount(v: bigint, asset: Asset): string;
export declare function newAgent(p: PolicyFile, o: {
    name: string;
    rules: AgentRules;
    days?: number;
    now?: Date;
}): {
    agent: Agent;
    key: string;
};
export declare function revokeAgent(p: PolicyFile, idOrName: string, now?: Date): Agent;
/** Finds the agent for a presented key. Constant-time compare on the hashes. */
export declare function agentForKey(p: PolicyFile, key: string | undefined, now?: Date): {
    agent: Agent;
} | {
    error: string;
};
/** Daily totals are per chain: a Sei spend must not eat a Celo daily limit, or the reverse.
 *  Ledger rows written before chainId existed were Sei (1328). No chainId = count every chain. */
export declare function spentToday(p: PolicyFile, agentId: string, asset: Asset, now?: Date, chainId?: number): bigint;
export interface SpendRequest {
    kind: "pay" | "link" | "x402";
    asset: Asset;
    amount: bigint;
    to?: string;
    host?: string;
    chainId?: number;
}
/** Null if allowed; otherwise a plain reason the agent can show. */
export declare function check(p: PolicyFile, agent: Agent, r: SpendRequest, now?: Date): string | null;
export declare function record(p: PolicyFile, agent: Agent, r: SpendRequest, tx: string, now?: Date): void;
