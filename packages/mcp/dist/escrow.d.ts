export interface Escrow {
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
    chainId?: number;
}
export declare const proofHash: (deliverable: string) => string;
export declare function createEscrow(list: Escrow[], o: {
    agentId: string;
    to: string;
    asset: "SEI" | "USDC";
    amount: string;
    proofHash: string;
    chainId: number;
    hours?: number;
    now?: Date;
}): Escrow;
export declare function checkRelease(list: Escrow[], id: string, deliverable: string, chainId: number, now?: Date): Escrow;
