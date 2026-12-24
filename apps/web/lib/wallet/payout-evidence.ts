// On-chain solver payout verification for known testnet chains (Duke
// smaller note). Unknown chains return unverified: the UI labels those
// payouts solver-reported instead of presenting them as proven.
import { createPublicClient, http, type PublicClient } from "viem";
import { verifySolverPayoutEvidence, type PayoutEvidenceCheck, type SolverQuote } from "@batin/sdk";
import {
  BASE_CONTRACTS, BASE_NETWORK, BNB_CONTRACTS, BNB_NETWORK,
  CELO_CONTRACTS, CELO_NETWORK, ELYSIUM_CONTRACTS, ELYSIUM_NETWORK,
  ROBINHOOD_CONTRACTS, ROBINHOOD_NETWORK,
} from "@/lib/config";

const CHAINS: Record<number, { rpc: string; pool: string; token: string }> = {
  [BASE_NETWORK.chainId]: { rpc: BASE_NETWORK.rpc, pool: BASE_CONTRACTS.pool, token: BASE_CONTRACTS.usdc },
  [ELYSIUM_NETWORK.chainId]: { rpc: ELYSIUM_NETWORK.rpc, pool: ELYSIUM_CONTRACTS.pool, token: ELYSIUM_CONTRACTS.usdc },
  [BNB_NETWORK.chainId]: { rpc: BNB_NETWORK.rpc, pool: BNB_CONTRACTS.pool, token: BNB_CONTRACTS.usdc },
  [CELO_NETWORK.chainId]: { rpc: CELO_NETWORK.rpc, pool: CELO_CONTRACTS.pool, token: CELO_CONTRACTS.usdc },
  [ROBINHOOD_NETWORK.chainId]: { rpc: ROBINHOOD_NETWORK.rpc, pool: ROBINHOOD_CONTRACTS.pool, token: ROBINHOOD_CONTRACTS.mockUsdg },
};

export async function verifyPayoutOnChain(quote: SolverQuote): Promise<PayoutEvidenceCheck> {
  const cfg = CHAINS[quote.chainId];
  if (!cfg) return { verified: false, reason: "no known RPC/pool/token for this chain" };
  const client = createPublicClient({ transport: http(cfg.rpc, { retryCount: 2, timeout: 15_000 }) }) as PublicClient;
  return verifySolverPayoutEvidence(quote, { client, tokenAddress: cfg.token, poolAddress: cfg.pool });
}
