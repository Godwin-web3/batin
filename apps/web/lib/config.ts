// Public, non-secret deployment facts. Testnet only. The relayer and ASP keys live in Vercel env vars.
export const NETWORK = {
  name: "Sei Atlantic-2",
  chainId: 1328,
  rpc: "https://evm-rpc-testnet.sei-apis.com",
  explorer: "https://testnet.seiscan.io",
  faucet: "https://testnet.dashboard.sei.io/faucet",
  usdcFaucet: "https://faucet.circle.com",
} as const;

export const CONTRACTS = {
  pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D",
  verifier: "0x47a494a1D490c719A310c5371E2edd199f49eEB0",
  poseidon: "0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614",
  usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED",
  aspPoster: "0x0D95C73Fb35C8a42b4A812F7E9cc142cB9436D6c",
  /** BatinNames on Atlantic-2. The name and the receive address are public. The sender is not stored. */
  names: "0x77d98db7E14250E6E753B40DD2e0614725269687",
  /** First block that can contain a BatinNames log. */
  namesFromBlock: 284915289,
  deployBlock: 286080094,
} as const;

/** The first pool (12-input circuit, with aspRoot). Retired 27 Nov 2026; notes in it do not move to the new pool. */
export const LEGACY_POOL = {
  pool: "0x5cCd205EED235d74f31A3c350Ece94AF11E07E72",
  verifier: "0x7dd09F80AF704A475caaDB45cB723C1F944B44F1",
  deployBlock: 284163530,
  retired: "27 Nov 2026",
} as const;

export const DEPLOY_TXS = {
  pool: "0x8d3732f3bc9a5c0f9f5563aa230de1a761c8bd6654bb7f733ca32f38d8bc0f96",
  verifier: "0xc0dce31ccfb8590a13916e7c54ac2794299f584b1f8714fe96d120c795757d03",
  poseidon: "0xb64d0407a884c71eb83fee89ff837e5f97ad73469a49e4046b911b10f5e30056",
} as const;

export const ASSETS = {
  1: { id: 1n, symbol: "SEI", name: "Sei", decimals: 18, minUnshieldFee: 10n ** 16n, presets: ["0.1", "0.5", "1", "5"] },
  2: { id: 2n, symbol: "USDC", name: "USD Coin (testnet)", decimals: 6, minUnshieldFee: 50_000n, presets: ["1", "5", "10", "50"] },
} as const;
export type AssetId = 1 | 2;

export const addr = (a: string) => `${NETWORK.explorer}/address/${a}`;
export const txUrl = (h: string) => `${NETWORK.explorer}/tx/${h}`;
export const SITE = { name: "Batin", tagline: "Money with an inner side." } as const;

/**
 * Cross-chain claim solver (testnet prototype). Unset by default: with no
 * solver configured the claim screen is exactly as before, Sei balance only.
 *
 * The browser never talks to the solver's own hostname: it calls the
 * same-origin /api/solver proxy, and the server forwards to SOLVER_URL
 * (falling back to NEXT_PUBLIC_SOLVER_URL). That way a stale tab or a
 * rotated solver hostname cannot strand the claim picker on a dead URL.
 * NEXT_PUBLIC_SOLVER_ENABLED=1 turns the picker on without baking any
 * hostname into the bundle; NEXT_PUBLIC_SOLVER_URL still enables it for
 * deployments configured before the proxy existed.
 */
const solverConfigured =
  process.env.NEXT_PUBLIC_SOLVER_ENABLED === "1" || !!process.env.NEXT_PUBLIC_SOLVER_URL?.trim();
export const SOLVER_URL: string | null = solverConfigured ? "/api/solver" : null;

/**
 * Private Base balance (phase 3, testnet prototype): the same seed/passkey
 * controls a second Batin pool on Base Sepolia — a separate anonymity set.
 * USDC claimed "privately on Base" shields here via CCTP; no Base wallet or
 * ETH is needed to receive. Withdrawals are submitted by the solver as a
 * gas sponsor (see engine.withdrawBase). Record: deployments/base-sepolia.json.
 */
export const BASE_NETWORK = {
  name: "Base Sepolia",
  chainId: 84532,
  // PublicNode, not sepolia.base.org: the official RPC caps eth_getLogs at
  // 200 blocks, so a phone a few days behind needed ~1,500 ranges and Base
  // sync appeared to stop. PublicNode allows 10,000-block ranges (verified
  // 2026-12-18, CORS open); archive leaves are still root-verified on-device.
  rpc: "https://base-sepolia-rpc.publicnode.com",
  explorer: "https://sepolia.basescan.org",
} as const;
export const BASE_CONTRACTS = {
  pool: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27",
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  wrapper: "0x0a69AAEe3E0eB235188A549D8bd73AF793433879",
  deployBlock: 72085444,
} as const;
export const baseTxUrl = (h: string) => `${BASE_NETWORK.explorer}/tx/${h}`;

/**
 * Private Stellar balance (testnet prototype): a third Batin pool, a Soroban
 * contract on Stellar testnet — same seed/circuit, separate anonymity set.
 * Wired: balance via event archive + RPC tail, Sei links claim privately via
 * solver CCTP quote, sends/s1 claims sponsored by solver stellar-relay,
 * Add shields from a seed-derived Stellar deposit account (ASP approval via
 * solver, separate key). Sends out of Stellar to Sei/Base not yet a service.
 *
 * Off by default. NEXT_PUBLIC_STELLAR_ENABLED=1 turns Stellar on for preview
 * builds only; production stays off until Godwin approves.
 */
export const STELLAR_ENABLED = process.env.NEXT_PUBLIC_STELLAR_ENABLED === "1";
export const STELLAR_NETWORK = {
  name: "Stellar testnet",
  explorer: "https://stellar.expert/explorer/testnet",
} as const;
export const STELLAR_CONTRACTS = {
  pool: "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5",
  usdcSac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  xlmSac: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
} as const;
export const stellarTxUrl = (h: string) => `${STELLAR_NETWORK.explorer}/tx/${h}`;

/**
 * Private Elysium balance (testnet prototype): a fourth Batin pool on
 * Elysium testnet (99801) — same seed/circuit, separate anonymity set.
 * Asset 2 is MockUSDC: there is no canonical USDC on Elysium testnet and
 * Elysium is not a CCTP domain, so the mock has no value. Sends/claims are
 * sponsored by the solver elysium-relay (fee 0); Add shields MockUSDC from
 * a browser wallet (public mint). Sei links can land here via the solver's
 * private-elysium quote: solver inventory, NOT CCTP — after the Sei claim
 * the solver is trusted to pay the receiver's private Elysium balance.
 * Record: deployments/elysium-testnet.json.
 */
export const ELYSIUM_ENABLED = process.env.NEXT_PUBLIC_ELYSIUM_ENABLED === "1";
export const ELYSIUM_NETWORK = {
  name: "Elysium testnet",
  chainId: 99801,
  rpc: "https://testnet-rpc.elysium.kinetiq.xyz",
  explorer: "https://elysium.kinetiq.xyz/testnet-explorer",
} as const;
export const ELYSIUM_CONTRACTS = {
  pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2",
  deployBlock: 36435780,
} as const;
export const elysiumTxUrl = (h: string) => `${ELYSIUM_NETWORK.explorer}/tx/${h}`;

/**
 * Private BNB balance (testnet prototype): a fifth Batin pool on BNB Smart
 * Chain testnet (97), deployed + smoke-proven 2026-12-16 — same seed/circuit,
 * separate anonymity set. Asset 2 is MockUSDC (no canonical USDC on BNB
 * testnet, CCTP does not serve BNB Chain — mock, no value, never in the
 * unified total). Sends/claims sponsored by solver bnb-relay (fee 0); Sei
 * links land via private-bnb solver-inventory quote, NOT CCTP, solver trusted
 * after Sei claim. Record: deployments/bnb-testnet.json.
 */
export const BNB_ENABLED = process.env.NEXT_PUBLIC_BNB_ENABLED === "1";
export const BNB_NETWORK = {
  name: "BNB Smart Chain testnet",
  chainId: 97,
  rpc: "https://bsc-testnet-rpc.publicnode.com",
  explorer: "https://testnet.bscscan.com",
} as const;
export const BNB_CONTRACTS = {
  pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2",
  deployBlock: 148706406,
} as const;
export const bnbTxUrl = (h: string) => `${BNB_NETWORK.explorer}/tx/${h}`;

/**
 * Private Celo balance (testnet prototype): a sixth Batin pool on Celo
 * Sepolia (11142220) — same seed/circuit, separate anonymity set. Asset 2
 * is real Celo Sepolia USDC (6dp, verified symbol USDC), counted in the
 * unified total like Base. Sends/claims sponsored by the solver celo-relay
 * (fee 0); Sei links land via the private-celo solver-inventory quote, NOT
 * CCTP, solver trusted after the Sei claim.
 * Pool deployed 2026-12-18 at block 44304227; record:
 * deployments/celo-sepolia.json.
 */
export const CELO_ENABLED = process.env.NEXT_PUBLIC_CELO_ENABLED === "1";
export const CELO_NETWORK = {
  name: "Celo Sepolia",
  chainId: 11142220,
  rpc: "https://forno.celo-sepolia.celo-testnet.org",
  explorer: "https://celo-sepolia.blockscout.com",
} as const;
export const CELO_CONTRACTS = {
  pool: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45",
  usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E",
  deployBlock: 44304227,
} as const;
export const celoTxUrl = (h: string) => `${CELO_NETWORK.explorer}/tx/${h}`;
/** Viem chain object from the SDK, like BASE_SEPOLIA/ELYSIUM_TESTNET/BNB_TESTNET. */
export { CELO_SEPOLIA } from "@batin/sdk";
