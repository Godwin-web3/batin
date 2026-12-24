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
  // Redeployed 2026-12-24: depth-27 multi-asset pool, instant shield, no
  // ASP (native SEI 1, USDC 2). Legacy depth-20 pool below stays exitable.
  pool: "0x5c21f349Ce0C2e3156aAc55a094B84789d46F673",
  verifier: "0xabe9158801C1FD7C4D4e550c2A44DB324EBb92Cb",
  poseidon: "0x7E2364aF14A317EdCc107ECbC64C6BeD10A62614",
  usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED",
  aspPoster: "0x0D95C73Fb35C8a42b4A812F7E9cc142cB9436D6c",
  /** Legacy BatinNames on Atlantic-2. NOT canonical: names moved to Base
   *  (NAMES_REGISTRY below) so claiming never needs SEI. Kept for records. */
  names: "0x31d63959a43a2F9d823DCA1DA1B52457a4b1AECF",
  namesFromBlock: 291606657,
  deployBlock: 291722173,
  depth: 27,
  generation: 3,
} as const;

/** The first pool (12-input circuit, with aspRoot). Retired 27 Nov 2026; notes in it do not move to the new pool. */
export const LEGACY_POOL = {
  pool: "0x5cCd205EED235d74f31A3c350Ece94AF11E07E72",
  verifier: "0x7dd09F80AF704A475caaDB45cB723C1F944B44F1",
  deployBlock: 284163530,
  retired: "27 Nov 2026",
} as const;

/** Legacy depth-20 pools superseded 2026-12-24 (Sei/Elysium/BNB; Celo
 *  redeploy pending gas). Notes there do not move to the new pools and
 *  each old pool is its own frozen anonymity set — but balances stay
 *  exitable: Settings → Emergency exit → "Old pool" syncs these and
 *  self-submits the exit. Never deposit/shield into them. */
export const LEGACY_POOLS = {
  sei: { pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D", deployBlock: 286080094, depth: 20 },
  elysium: { pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", deployBlock: 36435780, depth: 20 },
  bnb: { pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", deployBlock: 148706406, depth: 20 },
  celo: { pool: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45", deployBlock: 44304227, depth: 20 },
} as const;

export const DEPLOY_TXS = {
  pool: "0x8d3732f3bc9a5c0f9f5563aa230de1a761c8bd6654bb7f733ca32f38d8bc0f96",
  verifier: "0xc0dce31ccfb8590a13916e7c54ac2794299f584b1f8714fe96d120c795757d03",
  poseidon: "0xb64d0407a884c71eb83fee89ff837e5f97ad73469a49e4046b911b10f5e30056",
} as const;

export const ASSETS = {
  1: { id: 1n, symbol: "SEI", name: "Sei", decimals: 18, minUnshieldFee: 10n ** 16n, presets: ["0.1", "0.5", "1", "5"] },
  2: { id: 2n, symbol: "USDC", name: "USD Coin (testnet)", decimals: 6, minUnshieldFee: 50_000n, presets: ["1", "5", "10", "50"] },
  // Multi-asset pool registry (docs/multi-asset-pool.md). cNGN fee/presets
  // are nominal naira, never copied from USDC values.
  3: { id: 3n, symbol: "USDG", name: "Global Dollar", decimals: 6, minUnshieldFee: 50_000n, presets: ["1", "5", "10", "50"] },
  4: { id: 4n, symbol: "cNGN", name: "cNGN", decimals: 6, minUnshieldFee: 75_000_000n, presets: ["1000", "5000", "10000", "50000"] },
} as const;
export type AssetId = 1 | 2 | 3 | 4;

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
  // Redeployed 2026-12-21: depth-27 multi-asset pool, instant shield, no ASP
  // (native ETH 1, USDC 2, MockUSDG 3; leaf fee 0, no sunset). The 15 Dec
  // depth-20 pool 0x8C60…ecB27 is superseded — old-shield rescue only.
  pool: "0xCbdDF68bb92B75e094533de26b0e287b9fB435BF",
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  mockUsdg: "0xE7fC362c1389BfbA9c799E312f31F2F746a53361",
  wrapper: "0x3aeA3E8a51e4A8724c7aC6dbAEaB12Be4e8Bdf28",
  deployBlock: 74840287,
  depth: 27,
  generation: 3,
} as const;
export const baseTxUrl = (h: string) => `${BASE_NETWORK.explorer}/tx/${h}`;

/**
 * Canonical BatinNames registry: Base (Base Sepolia testnet; Base mainnet
 * for beta). One registry for every chain — a name resolves to the same
 * Batin identity everywhere, and the names desk submits claims on Base so
 * users claim with whatever supported private balance they hold, with no
 * SEI and no registry-chain gas. First basic name free in beta.
 * Legacy Sei registry (CONTRACTS.names) is not read for resolution.
 */
export const NAMES_REGISTRY = {
  chainId: BASE_NETWORK.chainId,
  rpc: BASE_NETWORK.rpc,
  explorer: BASE_NETWORK.explorer,
  address: "0xb0b9a375564402ee8e231d87c8c5b0ccec65a96e",
  fromBlock: 75730474,
  deployTx: "0x1085123efb9349c4d21ec562e85713e9133af9279b135d08d28653eee7eda89f",
} as const;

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
  // Redeployed 2026-12-24: depth-27 multi-asset, instant shield, no ASP.
  pool: "0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e",
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2",
  deployBlock: 38018803,
  depth: 27,
  generation: 3,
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
  // Redeployed 2026-12-24: depth-27 multi-asset, instant shield, no ASP.
  pool: "0xd8048a234ad66586c70Fd71dCAe04049217e2330",
  usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2",
  deployBlock: 150343371,
  depth: 27,
  generation: 3,
} as const;
export const bnbTxUrl = (h: string) => `${BNB_NETWORK.explorer}/tx/${h}`;

/**
 * Private Celo balance (testnet prototype): a sixth Batin pool on Celo
 * Sepolia (11142220) — same seed/circuit, separate anonymity set. Asset 2
 * is real Celo Sepolia USDC (6dp, verified symbol USDC), counted in the
 * unified total like Base. Sends/claims sponsored by the solver celo-relay
 * (fee 0); Sei links land via the private-celo solver-inventory quote, NOT
 * CCTP, solver trusted after the Sei claim.
 * Pool redeployed 2026-12-24 depth-27 instant shield, no ASP; record:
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
  // Redeployed 2026-12-24: depth-27 multi-asset, instant shield, no ASP.
  pool: "0xcDDFf1160357Ae8980364844A2a90bD7e875843c",
  usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E",
  deployBlock: 44837591,
  depth: 27,
  generation: 3,
} as const;
export const celoTxUrl = (h: string) => `${CELO_NETWORK.explorer}/tx/${h}`;
/** Viem chain object from the SDK, like BASE_SEPOLIA/ELYSIUM_TESTNET/BNB_TESTNET. */
export { CELO_SEPOLIA } from "@batin/sdk";

/**
 * Private Robinhood balance (testnet): depth-27 multi-asset pool on
 * Robinhood Chain testnet (46630), deployed + proof-loop proven
 * 2026-12-21. Asset 3 is MockUSDG (test token, never in totals); real
 * Paxos USDG is a mainnet gate. Instant shield, no ASP. Record:
 * deployments/robinhood-testnet.json. Shown by default (stablecoin-first
 * testnet); NEXT_PUBLIC_ROBINHOOD_ENABLED=0 hides it.
 */
export const ROBINHOOD_ENABLED = process.env.NEXT_PUBLIC_ROBINHOOD_ENABLED !== "0";
export const ROBINHOOD_NETWORK = {
  name: "Robinhood Chain testnet",
  chainId: 46630,
  rpc: "https://rpc.testnet.chain.robinhood.com",
  explorer: "https://explorer.testnet.chain.robinhood.com",
  faucet: "https://faucet.testnet.chain.robinhood.com/",
} as const;
export const ROBINHOOD_CONTRACTS = {
  pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
  mockUsdg: "0x6A57A748771f2d499E4B499B51075feB382218A2",
  deployBlock: 167618583,
  depth: 27,
  generation: 3,
} as const;
export const robinhoodTxUrl = (h: string) => `${ROBINHOOD_NETWORK.explorer}/tx/${h}`;
export { ROBINHOOD_TESTNET } from "@batin/sdk";

/**
 * Per-chain asset registry: the one place that says which assets each
 * deployed pool actually holds (docs/multi-asset-pool.md). Every screen's
 * asset list, Home row, shield-address watcher and status read is driven
 * from here, so a redeploy that adds an asset (USDG on Base, cNGN after
 * the issuer talk) is a registry entry, not a screen rewrite.
 *
 * Rules that keep this honest:
 * - Only list an asset once its pool is deployed with that asset in the
 *   constructor allowlist and `token` is the exact token the pool
 *   registered for the id (clients verify assetToken(id) against this).
 *   Listing an undeployed asset would show fake money routes.
 * - `usdTotal` is only for dollar stablecoins with real value: USDC and
 *   USDG. cNGN is naira and must NEVER be folded into the dollar total;
 *   MockUSDC and native gas assets never count either. sumUsdTotal
 *   (lib/wallet/asset-rows) enforces this even if an entry is wrong.
 * - `escrow` is the per-asset EscrowShield factory (one per asset per
 *   chain). Absent means no fixed shield address is deployed for that
 *   asset yet, so the app must not publish one. The old single-factory
 *   escrows stay paused (components/app/Deposit.tsx).
 * - `autoShieldMin` is the smallest public balance the watcher shields
 *   by itself, in the asset's own units (cNGN: naira, not dollars).
 */
export type ChainKey = "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood";

export interface ChainAsset {
  asset: AssetId;
  /** Symbol on this chain (MockUSDC on Elysium/BNB, XLM for Stellar native). */
  symbol: string;
  /** Decimals on this chain; defaults to ASSETS[asset].decimals. Stellar is 7. */
  decimals?: number;
  /** ERC-20/SAC token the pool registered for this id; null for native. */
  token: string | null;
  /** Test money with no value (MockUSDC). Never in any total. */
  mock?: boolean;
  /** Not offered in the UI (Godwin 2026-12-24: USDG on Base doesn't make
   *  sense). Registry entry stays so an existing balance is still shown
   *  on Home and remains sendable/withdrawable/exitable, and the shield
   *  watcher still sweeps public deposits; pickers/Add/Receive hide it. */
  hidden?: boolean;
  /** Counts toward the unified dollar total. Dollar stablecoins only. */
  usdTotal?: boolean;
  /** Watcher auto-shield floor in raw units; absent = never auto-shield. */
  autoShieldMin?: bigint;
  /** Per-asset escrow factory, once deployed. See rules above. */
  escrow?: { factory: string; poseidon5: string; maxFeeAbs: bigint };
  /** Previous-generation factory (pre-2026-12-24 rotation): sweep-event
   *  recovery only, never publish addresses from it. */
  legacyEscrowFactory?: string;
}

export const CHAIN_ASSETS: Record<ChainKey, readonly ChainAsset[]> = {
  // Sei Atlantic-2 pool: native SEI + Circle testnet USDC.
  // Stablecoin-first: native SEI is gas/network label only, never a
  // user-facing asset row/picker (legacy SEI notes still exit via Exit).
  sei: [
    { asset: 2, symbol: "USDC", token: CONTRACTS.usdc, usdTotal: true, autoShieldMin: 500_000n,
      escrow: { factory: "0x3a80A5ed68f886A32f1ead4F00D8a80Af4150A9B", poseidon5: "0xd87c6a7530d172f84053fd8e78be031523c3749b", maxFeeAbs: 1_000_000n } },
  ],
  // Base Sepolia depth-27 multi-asset pool (2026-12-21): Circle testnet
  // USDC + MockUSDG (mock, never in totals), each with its per-asset
  // escrow factory. Native ETH (1) is in the pool allowlist but has no
  // escrow/UI route yet, so it is not listed as a holdable asset here.
  base: [
    { asset: 2, symbol: "USDC", token: BASE_CONTRACTS.usdc, usdTotal: true, autoShieldMin: 500_000n,
      escrow: { factory: "0xe631891AFb78EB35d3a3261c07D944B69aA5CBa5", poseidon5: "0xc479ABfb05501EBAdC2B11973Da8360641e98cd2", maxFeeAbs: 1_000_000n }, legacyEscrowFactory: "0x188F5828d11f6c9b3E093F6dd9e3CFf81E7Bc3A1" },
    { asset: 3, symbol: "USDG", token: BASE_CONTRACTS.mockUsdg, mock: true, hidden: true, autoShieldMin: 500_000n,
      escrow: { factory: "0x2627bA4E8CeFcC2DDBA44d18aFeB177f500345ee", poseidon5: "0xc479ABfb05501EBAdC2B11973Da8360641e98cd2", maxFeeAbs: 1_000_000n }, legacyEscrowFactory: "0xbE26214FF631b5D8BaBaaD3E80A0f5d96286f605" },
  ],
  // Stellar testnet pool: USDC + XLM, 7 decimals. XLM is never
  // auto-shielded (the deposit account needs its reserve).
  stellar: [
    { asset: 2, symbol: "USDC", decimals: 7, token: STELLAR_CONTRACTS.usdcSac, usdTotal: true, autoShieldMin: 5_000_000n },
    { asset: 1, symbol: "XLM", decimals: 7, token: STELLAR_CONTRACTS.xlmSac },
  ],
  elysium: [
    { asset: 2, symbol: "USDC", token: ELYSIUM_CONTRACTS.usdc, mock: true, autoShieldMin: 500_000n,
      escrow: { factory: "0xC24E1B0963979b309faaA05F3B28E238E86cab47", poseidon5: "0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b", maxFeeAbs: 1_000_000n } },
  ],
  bnb: [
    { asset: 2, symbol: "USDC", token: BNB_CONTRACTS.usdc, mock: true, autoShieldMin: 500_000n,
      escrow: { factory: "0x8b3fF82D02C976FD1929e91249cF88419BA2120A", poseidon5: "0x2ef273470de68ca8642112b82c61e61dbf8eccf4", maxFeeAbs: 1_000_000n } },
  ],
  celo: [
    { asset: 2, symbol: "USDC", token: CELO_CONTRACTS.usdc, usdTotal: true, autoShieldMin: 500_000n,
      escrow: { factory: "0xC06160e86f8a48893ae69a298Ad492E5103e8662", poseidon5: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f", maxFeeAbs: 1_000_000n }, legacyEscrowFactory: "0xfa9fb7bc847068e5edf177152a6c7c51c1c1ed5a" },
  ],
  // Robinhood Chain testnet depth-27 pool: MockUSDG only in UI (native
  // ETH is gas only, like SEI). Mock, never in totals.
  robinhood: [
    { asset: 3, symbol: "USDG", token: ROBINHOOD_CONTRACTS.mockUsdg, mock: true, autoShieldMin: 500_000n,
      escrow: { factory: "0x43c8FDADf76688C46234EF4f70f0aebb07612b77", poseidon5: "0x51e3bca940aebf614b994fcfac9ab2db6e0e792d", maxFeeAbs: 1_000_000n }, legacyEscrowFactory: "0x6c90875714f92934a0134b725d639ef83548897e" },
  ],
};

export const chainAssets = (chain: ChainKey): readonly ChainAsset[] => CHAIN_ASSETS[chain];

export const chainAsset = (chain: ChainKey, asset: number): ChainAsset | undefined =>
  CHAIN_ASSETS[chain].find((a) => a.asset === asset);

export const isChainAsset = (chain: ChainKey, asset: number): boolean => !!chainAsset(chain, asset);

/** Symbol for an asset on a chain. Unknown ids stay unknown — never
 *  relabelled as a known asset (docs/multi-asset-pool.md). */
export const chainAssetSymbol = (chain: ChainKey, asset: number): string =>
  chainAsset(chain, asset)?.symbol ?? (ASSETS[asset as AssetId]?.symbol ?? `asset ${asset}`);

export const chainAssetDecimals = (chain: ChainKey, asset: AssetId): number =>
  chainAsset(chain, asset)?.decimals ?? ASSETS[asset].decimals;

/** True when this (chain, asset) may count toward the dollar total. */
export const countsInUsdTotal = (chain: ChainKey, asset: number): boolean => {
  const a = chainAsset(chain, asset);
  return !!a?.usdTotal && !a.mock && asset !== 4 && asset !== 1;
};

export const isAssetId = (n: number): n is AssetId => n === 1 || n === 2 || n === 3 || n === 4;
