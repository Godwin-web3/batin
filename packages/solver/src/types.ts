// Shared solver types. All amounts are USDC base-unit integer strings
// (6 decimals); math is BigInt, never floats.

export type QuoteStatus =
  | "quoted"
  | "claim_seen"
  | "paying"
  | "paid"
  | "failed"
  | "expired";

export interface SeiClaim {
  seenAt: string;
  amount: string;
  tokenId: string;
  noteCommitment: string | null;
  seiTxHash: string | null;
  source: string;
}

/** "public": v1 inventory payout to an EVM address. "private-base": CCTP burn on Sei,
 *  wrapper mints + shields into the Base Sepolia Batin pool for a batin1 address. */
export type QuoteMode = "public" | "private-base";

/** Persisted CCTP leg state for private-base quotes (stage-by-stage, for restart recovery). */
export interface CctpState {
  stage: "quoted" | "unshielding" | "unshielded" | "burning" | "burned" | "forwarded" | "approved";
  unshieldTxHash: string | null;
  burnTxHash: string | null;
  forwardTxHash: string | null;
  /** True when forwarding failed and the solver called wrapper.execute itself. */
  selfRelayed: boolean;
  depositId: string | null;
  commitments: [string, string] | null;
  /** Actual upfront forwarding fee paid on Sei, USDC base units. */
  feePaid: string | null;
}

export interface Quote {
  id: string;
  status: QuoteStatus;
  /** Absent on quotes persisted before private-base existed; treat as "public". */
  mode?: QuoteMode;
  chainId: number;
  chainName: string;
  /** Public mode: destination EVM address. Private-base: receiver batin1 address. */
  destinationAddress: string;
  cctp?: CctpState | null;
  /** USDC base units the receiver claims into the one-time Batin address on Sei. */
  amountIn: string;
  fee: string;
  payoutAmount: string;
  /** One-time Batin receiving address for this quote only (batin1...). */
  batinReceivingAddress: string;
  batinReceivingAddressIsPlaceholder: boolean;
  /** Short invoice ref the one-time keys derive from (see seiWatcher.quoteRef). Null in demo/mock mode. */
  invoiceRef: string | null;
  /** Internal watcher handle. Never exposed by the API (see publicQuote). */
  viewKeyRef: string | null;
  createdAt: string;
  expiresAt: string;
  seiClaim: SeiClaim | null;
  payoutTxHash: string | null;
  payoutAttempts: number;
  needsReconciliation: boolean;
  lastError: string | null;
  history: { status: QuoteStatus; at: string }[];
  signature: string;
}

export interface Inventory {
  available: string;
  reserved: string;
  paidOut: string;
}

/** Persisted Sei-watcher state: scan cursor + notes already acted on. */
export interface WatcherState {
  /** Last Sei block included in the pool-event scan (decimal string), or null before first sync. */
  cursorBlock: string | null;
  /** Note commitments (0x hex) the watcher has already reported to the solver. */
  seenCommitments: string[];
  /** Nullifiers (0x hex) of those notes, kept for audit. */
  seenNullifiers: string[];
}

export interface LedgerData {
  version: 1;
  inventory: Record<string, Inventory>;
  quotes: Record<string, Quote>;
  watcher: WatcherState;
}

/** What the Sei watcher reports when a note lands at a quote's one-time address. */
export interface ClaimSeenEvent {
  quoteId: string;
  amount?: string;
  tokenId?: string;
  noteCommitment?: string | null;
  seiTxHash?: string | null;
  source?: string;
}

export interface ReceivingAddress {
  address: string;
  viewKeyRef: string | null;
  isPlaceholder?: boolean;
  ref?: string | null;
}

/**
 * Sei-side watcher contract. The real implementation (SeiPoolWatcher) derives
 * a one-time receiving address per quote from the solver seed and scans the
 * Batin pool for the incoming note. MockSeiWatcher only simulates arrivals
 * for demo mode and tests.
 */
export interface SeiWatcher {
  createReceivingAddress(draft: {
    quoteId: string;
    amountIn: string;
    chainId: number;
  }): Promise<ReceivingAddress>;
  watchQuote(quote: Quote, onClaimSeen: (claim: ClaimSeenEvent) => Promise<Quote>): void;
  start?(): void;
  stop(): void;
  simulateClaim?(
    quote: Quote,
    opts?: { amount?: string; tokenId?: string },
  ): Promise<void>;
}

export interface PayRequest {
  chainId: number;
  to: string;
  amount: string;
  idempotencyKey: string;
  onBroadcast?: (txHash: string) => void;
}

export type TxStatus = "confirmed" | "reverted" | "pending" | "not_found";

/**
 * Destination-chain payout contract. pay() resolves once the transfer is
 * confirmed and calls onBroadcast as soon as a tx hash exists, so the solver
 * can persist it before confirmation. It throws an error with
 * definiteFailure=true only when the money definitely did not move; any
 * other throw is "unknown" and parks the quote for reconciliation.
 */
export interface PayoutAdapter {
  pay(req: PayRequest): Promise<{ txHash: string }>;
  getTxStatus?(chainId: number, txHash: string): Promise<TxStatus>;
}

export interface ChainInfo {
  chainId: number;
  name: string;
  asset: string;
  usdcAddress: string;
  explorerUrl: string;
  enabled: boolean;
  available: boolean;
  inventoryAvailable: string;
  inventoryReserved: string;
  minClaim: string;
  maxClaim: string;
  feeBps: number;
  feeMin: string;
  demoInventory: boolean;
  /** Private claiming into this chain's Batin pool via CCTP (Base Sepolia only for now). */
  privateBaseAvailable: boolean;
}

/** Private-base (CCTP) leg contract. Implemented by CctpPrivateBaseExecutor (src/cctp.ts)
 *  and by a mock for demo mode/tests. quoteFee prices the actual Circle forwarding cost
 *  (signed-quote simulation of the wrapper shield), capped; execute runs
 *  unshield -> burn -> forward -> ASP approve and is resumable from quote.cctp. */
export interface PrivateBaseAdapter {
  quoteFee(input: {
    quoteId: string;
    invoiceRef: string | null;
    amountIn: string;
    receiverBatinAddress: string;
  }): Promise<{ fee: string; payoutAmount: string }>;
  execute(
    quote: Quote,
    onStage: (patch: Partial<CctpState>) => void,
  ): Promise<{ txHash: string }>;
}
