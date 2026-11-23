import { BatinWallet, type Submitter, type AccountKeys } from "batin-sdk";
import { type Agent, type Asset, type PolicyFile } from "./policy.ts";
export declare const APP_ORIGIN = "https://batin.vercel.app";
export declare function loadSeed(env?: NodeJS.ProcessEnv): Promise<Uint8Array>;
export interface Deps {
    wallet: BatinWallet;
    submit: Submitter;
    seed: Uint8Array;
    persist: () => void;
    policy: () => PolicyFile;
    save: (p: PolicyFile) => void;
    fetch: typeof fetch;
}
export declare function makeDeps(): Promise<Deps>;
export declare const addressOf: (k: AccountKeys) => string;
export declare function balances(d: Deps): Promise<{
    address: string;
    SEI: string;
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
/** Receiving only: an invoice link to this wallet, or to the invoice's own address with `own`. */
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
};
export declare function report(d: Deps, agent: Agent): {
    agent: string;
    expiresAt: string | null;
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
