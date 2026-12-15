// Stellar testnet pool config (phase 1 deployment, proven live 2026-12-15).
// TESTNET ONLY — resolveStellarConfig refuses any other passphrase. A mainnet
// config needs the multi-party ceremony + audit first; do not add one casually.
// Ported from the phase-2 spike SDK (batin-stellar-spike/sdk), TypeScript,
// reusing the EVM SDK's keys/poseidon/merkle/note format: one seed, same
// batin1 address, separate pool/anonymity set per chain.
import * as StellarSdk from "@stellar/stellar-sdk";
import { ASSET_USDC } from "../constants.ts";
import { assertStellarPoolId } from "./link.ts";

/** Stellar pool asset ids: 1 = XLM SAC (EVM pools use 1 for the native asset
 *  too), 2 = USDC SAC. Both SACs are 7-decimal; note amounts are pool-native
 *  units and never mix with the EVM pools' 6-decimal USDC notes. */
export const STELLAR_ASSET_XLM = 1n;
export const STELLAR_ASSET_USDC = ASSET_USDC; // 2n, same id as every pool
export const STELLAR_DECIMALS = 7;

export interface StellarAssetConfig {
  tokenId: bigint;
  symbol: string;
  decimals: number;
  sac: string;
  issuer?: string;
}

export interface StellarConfig {
  network: "stellar-testnet";
  networkPassphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  friendbotUrl: string;
  /** Soroban pool contract id (C... strkey). A different pool is a different anonymity set. */
  pool: string;
  /** Pool create ledger. Event sync starts here; Soroban RPC retains ~7 days
   *  of events, so older pools need an archive/indexer (see events.ts). */
  deployLedger: number;
  assets: Record<string, StellarAssetConfig>;
}

export const STELLAR_TESTNET: StellarConfig = Object.freeze({
  network: "stellar-testnet",
  networkPassphrase: StellarSdk.Networks.TESTNET, // "Test SDF Network ; September 2015"
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  pool: "CBS5ID4Y7X4GMMDOBPVRWV7AYHMALE5ZJ7ZIP75S4WQUO5BZYD4CP6K5",
  deployLedger: 6265134,
  assets: Object.freeze({
    [STELLAR_ASSET_XLM.toString()]: Object.freeze({
      tokenId: STELLAR_ASSET_XLM, symbol: "XLM", decimals: STELLAR_DECIMALS,
      sac: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    }),
    [STELLAR_ASSET_USDC.toString()]: Object.freeze({
      tokenId: STELLAR_ASSET_USDC, symbol: "USDC", decimals: STELLAR_DECIMALS,
      sac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    }),
  }),
});

/** Merge overrides over the testnet defaults and validate. Overrides exist so
 *  a redeployed testnet pool / private RPC can be targeted explicitly. */
export function resolveStellarConfig(overrides: Partial<StellarConfig> = {}): StellarConfig {
  const cfg: StellarConfig = { ...STELLAR_TESTNET, ...overrides };
  if (cfg.networkPassphrase !== StellarSdk.Networks.TESTNET) {
    throw new Error("Batin Stellar SDK is testnet-only: refusing non-testnet passphrase");
  }
  if (cfg.network !== "stellar-testnet") {
    throw new Error(`unsupported network label: ${cfg.network} (testnet only)`);
  }
  assertStellarPoolId(cfg.pool);
  if (!Number.isInteger(cfg.deployLedger) || cfg.deployLedger < 1) {
    throw new RangeError("deployLedger must be a positive integer");
  }
  return cfg;
}

export function stellarAssetConfig(cfg: StellarConfig, tokenId: bigint): StellarAssetConfig {
  const a = cfg.assets[BigInt(tokenId).toString()];
  if (!a) throw new RangeError(`pool holds XLM (1) and USDC (2) only, got tokenId ${tokenId}`);
  return a;
}

// ---- amounts: 7-decimal SAC units <-> decimal strings ----
export function parseStellarUnits(str: string, decimals: number = STELLAR_DECIMALS): bigint {
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{1,${decimals}}))?$`).exec(String(str).trim());
  if (!m) throw new RangeError(`bad amount "${str}" (max ${decimals} decimals)`);
  return BigInt(m[1]) * 10n ** BigInt(decimals) + BigInt((m[2] ?? "").padEnd(decimals, "0") || "0");
}

export function formatStellarUnits(units: bigint, decimals: number = STELLAR_DECIMALS): string {
  const neg = units < 0n;
  const v = neg ? -units : units;
  const base = 10n ** BigInt(decimals);
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${v / base}${frac ? "." + frac : ""}`;
}

/** Parse a USDC decimal string into 7-decimal Stellar pool units. */
export const parseStellarUsdc = (s: string): bigint => parseStellarUnits(s, STELLAR_DECIMALS);
export const formatStellarUsdc = (u: bigint): string => formatStellarUnits(u, STELLAR_DECIMALS);
