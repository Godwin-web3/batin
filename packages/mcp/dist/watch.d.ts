import { type Asset } from "./policy.ts";
import type { Deps } from "./service.ts";
export interface Invoice {
    ref: string;
    asset: Asset;
    amount: string;
    due?: string;
    createdAt: string;
    address: string;
    paidAt?: string;
    notified?: boolean; /** Chain the invoice asks to be paid on. Missing in old files = Sei (1328). */
    chainId?: number;
}
interface WatchState {
    seen: string[];
}
export interface WebhookEvent {
    id: string;
    type: "invoice.paid" | "payment.received";
    createdAt: string;
    data: Record<string, unknown>;
}
export declare const loadInvoices: () => Invoice[];
export declare const saveInvoices: (v: Invoice[]) => void;
export declare function sign(secret: string, body: string, t?: number): string;
/** For the receiving backend: true if the header matches the body and is at most `toleranceS` old. */
export declare function verifySignature(secret: string, body: string, header: string, toleranceS?: number, now?: number): boolean;
export declare function deliver(url: string, secret: string, ev: WebhookEvent, f?: typeof fetch, tries?: number): Promise<boolean>;
/** One pass: returns the events to send and updates invoices/state in place. */
export declare function detect(deps: Pick<Deps, "wallet" | "seed">, invoices: Invoice[], state: WatchState, now?: Date): WebhookEvent[];
export declare function watch(deps: Deps, o: {
    webhook: string;
    secret: string;
    intervalS: number;
    once?: boolean;
    log?: (s: string) => void;
}): Promise<void>;
export {};
