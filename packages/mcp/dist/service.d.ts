import { BatinWallet, type Submitter, type AccountKeys } from "batin-sdk";
import { type Agent, type Asset, type PolicyFile } from "./policy.ts";
import { type Escrow } from "./escrow.ts";
export declare const APP_ORIGIN = "https://batin.online";
export type BatinChain = "sei" | "celo-sepolia";
export interface ChainConfig {
    chain: BatinChain;
    chainId: bigint;
    label: string;
}
export declare function resolveChain(env?: NodeJS.ProcessEnv): ChainConfig;
/** Celo mode is USDC only: asset id 1 there is native CELO, not SEI, and this
 *  server does not expose it. Refuse plainly instead of mislabelling it. */
export declare function assertAssetAllowed(chain: BatinChain, asset: Asset): void;
/** Solver relay submitter: POST the proved tx to `<relay>/transact`, the same
 *  shape the solver's base/elysium/bnb/celo relays accept. The relay sponsors
 *  gas; it cannot change the proved payment. */
export declare function relaySubmitter(relayUrl: string, f?: typeof fetch): Submitter;
export declare function submitterFor(cfg: ChainConfig, env?: NodeJS.ProcessEnv): Submitter;
/** Pool address for a chain, from batin-sdk. Throws plainly if the SDK build
 *  in use predates the Celo deployment. */
export declare function poolForChain(cfg: ChainConfig): string;
export declare function loadSeed(env?: NodeJS.ProcessEnv): Promise<Uint8Array>;
export interface Deps {
    wallet: BatinWallet;
    submit: Submitter;
    seed: Uint8Array;
    persist: () => void;
    policy: () => PolicyFile;
    save: (p: PolicyFile) => void;
    fetch: typeof fetch;
    chain: BatinChain;
    chainId: bigint;
    pool: string;
    label: string;
}
export declare function makeDeps(): Promise<Deps>;
export declare const addressOf: (k: AccountKeys) => string;
export declare function balances(d: Deps): Promise<{
    chain: BatinChain;
    chainId: number;
    label: string;
    address: string;
    SEI?: string | undefined;
    USDC: string;
}>;
export declare function pay(d: Deps, agent: Agent, o: {
    to: string;
    asset: Asset;
    amount: string;
}): Promise<{
    hash: `0x${string}`;
}>;
export declare function createLink(d: Deps, agent: Agent, o: {
    asset: Asset;
    amount: string;
}): Promise<{
    hash: `0x${string}`;
    url: string;
}>;
/** Receiving only: an invoice link to this wallet, or to the invoice's own address with `own`.
 *  The request names this server's chain and pool, so it can only be paid there. */
export declare function invoice(d: Deps, o: {
    ref: string;
    asset: Asset;
    amount: string;
    due?: string;
    own?: boolean;
}): {
    url: string;
    address: string;
    label: string;
    chain: BatinChain;
    chainId: number;
};
export declare function report(d: Deps, agent: Agent): {
    agent: string;
    expiresAt: string | null;
    chain: BatinChain;
    chainId: number;
    label: string;
    SEI: {
        spentToday: string;
        dailyLimit: string;
        perPayment: string;
    };
    USDC: {
        spentToday: string;
        dailyLimit: string;
        perPayment: string;
    };
    recipients: string[];
    hosts: string[];
    links: boolean;
    recent: {
        at: string;
        kind: "link" | "pay" | "x402";
        asset: Asset;
        amount: string;
        to: string;
        tx: string;
        chainId: number;
    }[];
};
/** x402-style fetch: if the URL answers 402 with a Batin requirement, pay within the rules and retry. */
export declare function paidFetch(d: Deps, agent: Agent, o: {
    url: string;
    method?: string;
    body?: string;
    maxAmount?: string;
}): Promise<{
    status: number;
    paid: null;
    body: string;
} | {
    status: number;
    paid: {
        asset: Asset;
        amount: string;
        tx: `0x${string}`;
        receipt: string;
    };
    body: string;
}>;
export declare function escrowCreate(d: Deps, agent: Agent, o: {
    to: string;
    asset: Asset;
    amount: string;
    proofHash: string;
    hours?: number;
}): Escrow;
export declare function escrowRelease(d: Deps, agent: Agent, o: {
    id: string;
    deliverable: string;
}): Promise<Escrow>;
/** All of the agent's escrows, each tagged with its chain (old rows = Sei),
 *  so an escrow held on the other chain is visible, not silently missing. */
export declare function escrowList(agent: Agent): {
    id: string;
    agentId: string;
    to: string;
    asset: "SEI" | "USDC";
    amount: string;
    proofHash: string;
    status: "held" | "released" | "cancelled" | "expired";
    createdAt: string;
    expiresAt: string;
    tx?: string;
    chainId: number;
}[];
