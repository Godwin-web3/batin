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
 *  wrapper mints + shields into the Base Sepolia Batin pool for a batin1 address.
 *  "private-stellar": CCTP burn on Sei, mint to the relayer on Stellar testnet,
 *  cctp_shield + ASP approve into the Stellar pool for a batin1 address
 *  (chainId 0, chainName "Stellar Testnet"; fee/payoutAmount 6-dec USDC,
 *  stellar.payoutAmount7 is the 7-decimal pool amount). */
export type QuoteMode = "public" | "private-base" | "private-stellar" | "private-elysium" | "private-bnb" | "private-celo";

/** Persisted CCTP leg state for private-stellar quotes (stage-by-stage, for
 *  restart recovery). Note blindings are NOT stored: they derive
 *  deterministically from the solver seed + quote id (src/stellarRoute.ts),
 *  so this ledger stays non-secret-bearing. */
export interface StellarState {
  stage:
    | "quoted" | "unshielding" | "unshielded" | "burning" | "burned" | "attested"
    | "minting" | "minted" | "shielding" | "shielded" | "approving" | "approved";
  poolId: string;
  /** Stellar cctp_relayer account (G...) the mint forwards to. Public. */
  relayer: string;
  /** ASP poster account (G...), separate key from the relayer. Public. */
  aspPoster: string;
  /** Live Iris CCTP fee priced at quote time (6-dec), solver service fee, and
   *  the burn maxFee (= cctpFee exactly, so feeExecuted can never exceed it). */
  cctpFee: string;
  serviceFee: string;
  maxFee: string;
  minimumFeeBps: number;
  /** Note amount in 7-decimal Stellar pool units: payoutAmount * 10. */
  payoutAmount7: string;
  /** Note commitments fixed at quote time; commitment0 rides in the CCTP hook
   *  so the attested message binds the burn to this exact note. */
  commitment0: string;
  commitment1: string;
  txs: {
    unshield: string | null;
    burn: string | null;
    mint: string | null;
    cctpShield: string | null;
    aspApprove: string | null;
  };
  /** {stage, at} persisted BEFORE each external tx; a crash with an intent
   *  marker but no tx hash parks the quote in needsReconciliation. */
  intent: { stage: string; at: string } | null;
  /** Attested CCTP message once complete (public chain data). */
  attestation: { message: string; attestation: string } | null;
  messageHash: string | null;
  feeExecuted: string | null;
  mintAmount7: string | null;
  depositId: string | null;
  firstLeaf: string | null;
}

/** Persisted CCTP leg state for private-base quotes (stage-by-stage, for restart recovery). */
export interface CctpState {
  stage: "quoted" | "unshielding" | "unshielded" | "burning" | "burned" | "forwarded" | "approved";
  unshieldTxHash: string | null;
  burnTxHash: string | null;
  forwardTxHash: string | null;
  /** Persisted BEFORE each money-moving send. Intent with no hash parks
   *  the quote (never blind re-send) until chain/Iris reconciliation by
   *  the deterministic nonce below proves the send did/did not land. */
  intent?: { stage: string; at: string } | null;
  /** Deterministic sender nonces, persisted with intent and REUSED on any
   *  re-send, so at most one tx per money step can ever land. */
  unshieldNonce?: number | null;
  burnNonce?: number | null;
  forwardNonce?: number | null;
  /** sha256(quoteId|payout|destination|commitments): burn idempotency key. */
  burnIdempotencyKey?: string | null;
  /** Sei head when burn intent was persisted; reconciliation scan start. */
  intentBlock?: string | null;
  /** True when forwarding failed and the solver called wrapper.execute itself. */
  selfRelayed: boolean;
  depositId: string | null;
  commitments: [string, string] | null;
  /** Actual upfront forwarding fee paid on Sei, USDC base units. */
  feePaid: string | null;
}

/** Persisted leg state for private-elysium quotes (solver-inventory shield). */
export interface ElysiumState {
  stage: "quoted" | "minting" | "minted" | "shielding" | "shielded" | "approving" | "approved";
  depositId: string | null;
  commitments: [string, string] | null;
  txs: { mint: string | null; shield: string | null; aspApprove: string | null };
  intent: { stage: string; at: string } | null;
}

export interface Quote {
  id: string;
  status: QuoteStatus;
  /** Asset the quote is denominated in: 2 USDC, 3 USDG, 4 cNGN. Absent on
   *  quotes persisted before assetId existed; those were USDC-only and
   *  their signature covers the legacy field set (see canonicalQuoteFields).
   *  New quotes always carry it and it is part of the signed fields, so
   *  flipping a USDC quote to cNGN (or deleting the field) breaks the HMAC. */
  assetId?: number;
  /** Absent on quotes persisted before private-base existed; treat as "public". */
  mode?: QuoteMode;
  chainId: number;
  chainName: string;
  /** Public mode: destination EVM address. Private modes: receiver batin1 address. */
  destinationAddress: string;
  cctp?: CctpState | null;
  /** Private-stellar leg state. Null/absent for other modes. */
  stellar?: StellarState | null;
  /** Private-elysium leg state. Null/absent for other modes. */
  elysium?: ElysiumState | null;
  /** Private-bnb leg state (same solver-inventory shape). Null/absent otherwise. */
  bnb?: ElysiumState | null;
  /** Private-celo leg state (same solver-inventory shape). Null/absent otherwise. */
  celo?: ElysiumState | null;
  /** Private-stellar trust disclosure, shipped in every such quote. */
  trustDisclosure?: string | null;
  /** Durable inventory reservation (public + private-elysium/bnb/celo).
   *  Signed when present. Released on expiry/definite failure/refund,
   *  moved to paidOut exactly once on paid. */
  reservation?: { chainId: number; amount: string } | null;
  reservationReleased?: boolean;
  /** Hash of the creating client key (never the raw IP). Internal. */
  clientKeyHash?: string | null;
  /** Auto-refund of the Sei claim when inventory cannot pay. */
  claimVerification?: { at: string; ok: boolean } | null;
  refund?: {
    stage: "queued" | "intent" | "sent" | "done" | "parked";
    txHash: string | null;
    amount: string;
    reason: string;
    at: string;
  } | null;
  /** Internal idempotency handle. Never exposed by the API (see publicQuote). */
  idempotencyKey?: string | null;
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
  /** Last on-chain balance reconciled against (base units), if ever. */
  onChain?: string | null;
  reconciledAt?: string | null;
  /** reserved - onChain when positive: reservations the wallet cannot
   *  currently honour. New quotes are refused while a deficit stands. */
  deficit?: string;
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
  /** Durable quote-creation budget (survives cold starts): fixed window
   *  counters, global + per hashed client key. */
  creationBudget?: {
    windowStart: number;
    count: number;
    perClient: Record<string, { windowStart: number; count: number }>;
  };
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
  /** Re-verify on-chain, at payout time, that this quote's exact Sei note
   *  exists (amount/token/commitment). Guards against a tampered state
   *  store flipping quoted -> claim_seen. Absent = demo/test watcher. */
  verifyClaim?(quote: Quote): Promise<boolean>;
}

/** Returns the receiver's Sei claim when inventory cannot pay. Intent is
 *  persisted via onStage BEFORE the refund tx is sent. */
export interface RefundAdapter {
  refund(
    quote: Quote,
    onStage: (patch: Partial<NonNullable<Quote["refund"]>>) => void | Promise<void>,
  ): Promise<{ txHash: string }>;
}

export interface PayRequest {
  chainId: number;
  to: string;
  amount: string;
  idempotencyKey: string;
  onBroadcast?: (txHash: string) => void | Promise<void>;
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
  /** Live on-chain USDC balance of the payout wallet, for inventory
   *  reconciliation. Absent = ledger-only (demo/mock). */
  inventoryBalance?(chainId: number): Promise<bigint>;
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
  /** Private claiming into the Stellar testnet pool (solver-level flag, same on every row). */
  privateStellarAvailable: boolean;
  /** Private claiming into the Elysium testnet pool via solver inventory (MockUSDC). */
  privateElysiumAvailable: boolean;
  /** Private claiming into the BNB testnet pool via solver inventory (MockUSDC). */
  privateBnbAvailable: boolean;
  /** Private claiming into the Celo Sepolia pool via solver inventory (real testnet USDC). */
  privateCeloAvailable: boolean;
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
    onStage: (patch: Partial<CctpState>) => void | Promise<void>,
  ): Promise<{ txHash: string }>;
}

/** Private-stellar (CCTP Sei -> Stellar) leg contract. Implemented by
 *  PrivateStellarExecutor (src/privateStellar.ts) and by a mock for demo
 *  mode/tests. quoteFee prices the live Iris fee (16->27) + service fee,
 *  capped, and fixes the note commitments; execute runs watcher-claim intake
 *  (unshield) -> burn -> attestation -> mint_and_forward -> cctp_shield ->
 *  ASP approve and is resumable from quote.stellar. */
export interface PrivateStellarAdapter {
  quoteFee(input: {
    quoteId: string;
    invoiceRef: string | null;
    amountIn: string;
    receiverBatinAddress: string;
  }): Promise<{
    fee: string;
    payoutAmount: string;
    payoutAmount7: string;
    cctpFee: string;
    serviceFee: string;
    maxFee: string;
    minimumFeeBps: number;
    commitment0: string;
    commitment1: string;
    poolId: string;
    relayer: string;
    aspPoster: string;
    trustDisclosure: string;
  }>;
  execute(
    quote: Quote,
    onStage: (patch: Partial<StellarState>) => void | Promise<void>,
  ): Promise<{ txHash: string }>;
  /** Public descriptor for /health + /chains (no secrets). */
  info?(): Record<string, unknown>;
}

/** Private-elysium leg contract. Implemented by PrivateElysiumExecutor
 *  (src/privateElysium.ts) and a mock. No CCTP on Elysium: solver shields
 *  MockUSDC inventory to the receiver and ASP-approves; fee 0 testnet. */
export interface PrivateElysiumAdapter {
  quoteFee(input: {
    quoteId: string;
    invoiceRef: string | null;
    amountIn: string;
    receiverBatinAddress: string;
  }): Promise<{ fee: string; payoutAmount: string; trustDisclosure: string }>;
  execute(
    quote: Quote,
    onStage: (patch: Partial<ElysiumState>) => void | Promise<void>,
  ): Promise<{ txHash: string }>;
  info?(): Record<string, unknown>;
  /** Live on-chain inventory balance for durable reservation checks. */
  inventoryBalance?(): Promise<bigint>;
  /** True when inventory is freely mintable testnet MockUSDC: reservation
   *  is accounting/caps, scarcity does not apply. */
  mintableInventory?: boolean;
}

/** Private-bnb leg: same contract as private-elysium (solver-inventory MockUSDC shield, no CCTP on BNB). */
export type PrivateBnbAdapter = PrivateElysiumAdapter;
export type BnbState = ElysiumState;

/** Private-celo leg: same contract shape as private-elysium, but the inventory is real Celo Sepolia testnet USDC (no mint top-up). */
export type PrivateCeloAdapter = PrivateElysiumAdapter;
export type CeloState = ElysiumState;
