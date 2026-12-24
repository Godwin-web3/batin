// Shield address: plain USDC transfer in from any exchange/wallet; this
// watcher sweeps >=0.5 into the pool as the receiver's private note and
// ASP-approves. Receiver offline. Registry persists receiver->address map.
//
// Per chain:
//  - Base/Elysium/BNB/Celo: per-user CREATE2 ShieldVault (operator sweep).
//  - Sei: per-user operator EOA derived from the CUSTODY seed (separate
//    from the quote/prover seeds; seeds.ts). A factory
//    deploy costs ~0.05 test SEI at Atlantic-2's 50 gwei base fee and the
//    solver float cannot carry it yet; the EOA needs no deploy and the
//    operator trust is the same as the vault's (operator could redirect
//    the sweep; testnet only, bonded/verified sweeper before mainnet).
//    Sweep gas (approve+shield ~835k) is topped up from the solver float.
//  - Stellar: per-user operator account derived from the CUSTODY seed,
//    friendbot-created with a USDC trustline at registration; watcher
//    shields to the receiver and ASP-approves. Same operator trust: the
//    operator holds the account key until sweep. A Soroban forwarder
//    contract is the mainnet shape; this is the honest testnet sweep.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, defineChain, http, keccak256, parseAbi,
  toBytes, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as StellarSdk from "@stellar/stellar-sdk";
import { decodeAddress, escrowShieldAddress, escrowShieldAddressV2, escrowShieldAddressV2Legacy, randomField, verifyShieldAuth, BatinStellarWallet, type Prover } from "../../sdk/src/index.ts";
import type { StellarKeypair } from "../../sdk/src/stellar/pool.ts";
import { SolverError } from "./errors.ts";
import type { ShieldRequester } from "./shieldRequest.ts";
import { readLeafFeeWei, shieldValue } from "./leafFee.ts";

/** Operator address derivation (custody seed). Exported for tests and
 *  rotation tooling: given a seed, which Sei/Stellar shield address does
 *  a receiver key map to? Seed itself is never returned or logged. */
export function deriveShieldOperatorAddress(
  custodySeed: Uint8Array, chain: "sei" | "stellar", key: string,
): string {
  const domain = chain === "sei" ? "batin-shield-sei-v1\0" : "batin-shield-stellar-v1\0";
  const digest = createHash("sha256").update(domain).update(custodySeed).update(key).digest();
  return chain === "sei"
    ? privateKeyToAccount(("0x" + digest.toString("hex")) as Hex).address
    : (StellarSdk.Keypair.fromRawEd25519Seed(digest as never) as StellarKeypair).publicKey();
}

export const SHIELD_FACTORIES: Record<string, Hex | null> = {
  sei: null, // operator EOA instead (see header); factory when float allows
  base: "0xd6fcd7ecd8b59039746d7c2c2e8168ba07577f0f",
  elysium: "0x58d8a470ba0d2265822c8e7b3208144154184f80",
  bnb: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f",
  celo: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
};
/** Permissionless escrow shield factories (2026-12-18): client-derived
 *  CREATE2 escrow per (ownerPub, slot); ANYONE can sweep for a capped fee,
 *  note bound to the receiver on-chain. Batin's watcher sweeps fee-0 as a
 *  convenience; if it is down, anyone else (or the receiver's app) can. */
export const ESCROW_FACTORIES: Record<string, { factory: Hex; poseidon5: Hex }> = {
  sei: { factory: "0x5fd3ef1d3ba08ead04c2b1b8ed330d0d4cc740fb", poseidon5: "0xd87c6a7530d172f84053fd8e78be031523c3749b" },
  base: { factory: "0x7831446973ee1b2cac98350aa84a0fd3f9e0d912", poseidon5: "0xd35e3ca3766cf55c67e1324868d4408d1ed706c0" },
  elysium: { factory: "0xac9307943e9a873cc76a963f3fea8c1185c73e5d", poseidon5: "0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b" },
  bnb: { factory: "0xd6fcd7ecd8b59039746d7c2c2e8168ba07577f0f", poseidon5: "0x2ef273470de68ca8642112b82c61e61dbf8eccf4" },
  celo: { factory: "0xfa9fb7bc847068e5edf177152a6c7c51c1c1ed5a", poseidon5: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f" },
};
/** Fixed per-asset escrow generation (freeze contracts): one factory per
 *  (chain, asset), instant-shield pool, fee paid at sweep (watcher sweeps
 *  fee 0), rolling 24h fee cap, Swept re-emits blinding for recovery.
 *  Registry is chain -> assetId -> factory/token; env ESCROW_REGISTRY_JSON
 *  overrides/merges per chain for redeploys. */
export interface EscrowAssetCfg { factory: Hex; token: Hex; poseidon5: Hex; maxFeeAbs: string }
export interface EscrowChainCfg { pool: Hex; assets: Record<string, EscrowAssetCfg> }
export const DEFAULT_ESCROW_REGISTRY: Record<string, EscrowChainCfg> = {
  // Redeployed 2026-12-24 depth-27 pools (asset 2 USDC factories).
  sei: {
    pool: "0x5c21f349Ce0C2e3156aAc55a094B84789d46F673",
    assets: { "2": { factory: "0x3a80A5ed68f886A32f1ead4F00D8a80Af4150A9B", token: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", poseidon5: "0xd87c6a7530d172f84053fd8e78be031523c3749b", maxFeeAbs: "1000000" } },
  },
  elysium: {
    pool: "0x2E8E84011E50933a7e27dc34d36a3F6353dBE04e",
    assets: { "2": { factory: "0xC24E1B0963979b309faaA05F3B28E238E86cab47", token: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b", maxFeeAbs: "1000000" } },
  },
  bnb: {
    pool: "0xd8048a234ad66586c70Fd71dCAe04049217e2330",
    assets: { "2": { factory: "0x8b3fF82D02C976FD1929e91249cF88419BA2120A", token: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x2ef273470de68ca8642112b82c61e61dbf8eccf4", maxFeeAbs: "1000000" } },
  },
  celo: {
    pool: "0xcDDFf1160357Ae8980364844A2a90bD7e875843c",
    assets: { "2": { factory: "0xC06160e86f8a48893ae69a298Ad492E5103e8662", token: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", poseidon5: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f", maxFeeAbs: "1000000" } },
  },
  base: {
    pool: "0xCbdDF68bb92B75e094533de26b0e287b9fB435BF",
    assets: {
      "2": { factory: "0xe631891AFb78EB35d3a3261c07D944B69aA5CBa5", token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", poseidon5: "0xc479ABfb05501EBAdC2B11973Da8360641e98cd2", maxFeeAbs: "1000000" },
      "3": { factory: "0x2627bA4E8CeFcC2DDBA44d18aFeB177f500345ee", token: "0xE7fC362c1389BfbA9c799E312f31F2F746a53361", poseidon5: "0xc479ABfb05501EBAdC2B11973Da8360641e98cd2", maxFeeAbs: "1000000" },
    },
  },
  // Robinhood Chain testnet gen-3 pool, MockUSDG asset 3 only
  // (deployments/robinhood-testnet.json). Instant shield, no ASP stage:
  // the generic v2 watcher sweeps it like Base.
  robinhood: {
    pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
    assets: {
      "3": { factory: "0x43c8FDADf76688C46234EF4f70f0aebb07612b77", token: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x51e3bca940aebf614b994fcfac9ab2db6e0e792d", maxFeeAbs: "1000000" },
    },
  },
};

/** Previous V2 factories (pre-2026-12-24 BabyJubJub rotation). Shield
 *  addresses published under these keep forwarding: the watcher derives
 *  them with the legacy creation-code pin and sweeps them exactly like
 *  current escrows. Never publish new addresses from this registry. */
export const LEGACY_ESCROW_REGISTRY: Record<string, EscrowChainCfg> = {
  base: {
    pool: "0xCbdDF68bb92B75e094533de26b0e287b9fB435BF",
    assets: {
      "2": { factory: "0x188F5828d11f6c9b3E093F6dd9e3CFf81E7Bc3A1", token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", poseidon5: "0xc479ABfb05501EBAdC2B11973Da8360641e98cd2", maxFeeAbs: "1000000" },
      "3": { factory: "0xbE26214FF631b5D8BaBaaD3E80A0f5d96286f605", token: "0xE7fC362c1389BfbA9c799E312f31F2F746a53361", poseidon5: "0xc479ABfb05501EBAdC2B11973Da8360641e98cd2", maxFeeAbs: "1000000" },
    },
  },
  robinhood: {
    pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
    assets: {
      "3": { factory: "0x6c90875714f92934a0134b725d639ef83548897e", token: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x51e3bca940aebf614b994fcfac9ab2db6e0e792d", maxFeeAbs: "1000000" },
    },
  },
};

export function parseEscrowRegistry(json: string | null | undefined): Record<string, EscrowChainCfg> {
  const out: Record<string, EscrowChainCfg> = JSON.parse(JSON.stringify(DEFAULT_ESCROW_REGISTRY));
  if (!json) return out;
  const parsed = JSON.parse(json);
  for (const [chain, cfg] of Object.entries<any>(parsed)) {
    if (!cfg?.pool || !cfg?.assets) throw new Error(`ESCROW_REGISTRY_JSON: ${chain} needs pool + assets`);
    out[chain] = cfg;
  }
  return out;
}
const ESCROW_FACTORY_V2_ABI = parseAbi(["function deploy(uint256,uint256,uint256,uint256) returns (address)"]);
const ESCROW_V2_ABI = parseAbi([
  // Freeze TxArgs carries outputCount; fee paid to sweeper at sweep time.
  "function sweep((uint256[2],uint256[2][2],uint256[2]),(bytes32,bytes32[2],bytes32[2],int256,uint256,uint256,uint256),(address,address,bytes,bytes),uint256,uint256) payable returns (uint256)",
  "function availableBalance() view returns (uint256)",
  "event Swept(address indexed sweeper, uint256 netAmount, uint256 fee, uint256 firstLeafIndex, uint256 blinding)",
]);
const ESCROW_FACTORY_ABI = parseAbi(["function deploy(uint256,uint256) returns (address)"]);
const ESCROW_ABI = parseAbi([
  // Payable: msg.value must equal pool.leafFeeWei(), forwarded to pool.shield.
  "function sweep((uint256[2],uint256[2][2],uint256[2]),(bytes32,bytes32[2],bytes32[2],int256,uint256,uint256),(address,address,bytes,bytes),uint256,uint256) payable returns (uint256)",
  // Fee is reserved at sweep, claimable only after ASP approval; refund is
  // timelocked (REFUND_DELAY) and restores the gross amount to the escrow.
  "function claimFee(uint256)",
  "function refund(uint256)",
  "function sweeps(uint256) view returns (address,uint64,uint256)",
  "function REFUND_DELAY() view returns (uint256)",
  "function availableBalance() view returns (uint256)",
]);
const POOL_STATE_ABI = parseAbi([
  "function deposits(uint256) view returns (bytes32,address,uint8,uint8,uint80)",
]);
/** EscrowShield.REFUND_DELAY fallback for legacy escrows without the view. */
export const ESCROW_REFUND_DELAY_SEC = 7 * 24 * 60 * 60;

/** What to do with a swept escrow deposit's reserved fee, from on-chain
 *  state. Pure so the claim/refund timing is unit-testable.
 *  depositState: BatinPool DepositState 0 None, 1 Pending, 2 Approved, 3 Refunded. */
export function escrowFeeAction(input: {
  sweeper: string; sweptAtSec: number; refundDelaySec: number;
  depositState: number; nowSec: number;
}): "claim" | "refund" | "wait" | "done" {
  if (/^0x0{40}$/i.test(input.sweeper)) return "done"; // no live record
  if (input.depositState === 2) return "claim"; // ASP approved: fee earned
  if (input.depositState === 3) return "done"; // refunded: fee forfeited to escrow
  if (input.depositState === 1) {
    // Still pending: only the timelocked gross refund may move it, so a
    // sweep -> refund loop can never extract the fee early.
    return input.nowSec >= input.sweptAtSec + input.refundDelaySec ? "refund" : "wait";
  }
  return "wait"; // None: RPC lag right after the sweep; look again next cycle
}
/** Legacy depth-20 pools: old escrow/vault sweeps still land here. */
const LEGACY_POOLS: Record<string, Hex> = {
  sei: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D",
  base: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27",
  elysium: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
  bnb: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca",
  celo: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45",
};
const CHAINS: Record<string, { id: number; rpc: string; usdc: Hex; pool: Hex }> = {
  sei: { id: 1328, rpc: "https://evm-rpc-testnet.sei-apis.com", usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", pool: "0x5c21f349Ce0C2e3156aAc55a094B84789d46F673" }, // depth-27 pool 2026-12-24; legacy escrows derive from ESCROW_FACTORIES + legacy pool below
  base: { id: 84532, rpc: "https://base-sepolia-rpc.publicnode.com", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", pool: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27" },
  elysium: { id: 99801, rpc: "https://testnet-rpc.elysium.kinetiq.xyz", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" },
  bnb: { id: 97, rpc: "https://bsc-testnet-rpc.publicnode.com", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" },
  celo: { id: 11142220, rpc: "https://forno.celo-sepolia.celo-testnet.org", usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", pool: "0xcDDFf1160357Ae8980364844A2a90bD7e875843c" },
  // usdc field = MockUSDG (asset 3); no legacy vault/escrow factory here,
  // this entry exists so the generic per-asset escrow watcher can build
  // clients for robinhood:3.
  robinhood: { id: 46630, rpc: "https://rpc.testnet.chain.robinhood.com", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca" },
};
const FACTORY_ABI = parseAbi([
  "function vaultAddress(bytes32) view returns (address)",
  "function deploy(bytes32) returns (address)",
]);
// Payable: operator fronts pool.leafFeeWei() as msg.value, forwarded to shield.
const VAULT_ABI = parseAbi(["function sweep(bytes,uint256) payable"]);
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);
const MIN = 500_000n; // 0.5 USDC (6-dec chains)
const MIN_STELLAR = 5_000_000n; // 0.5 USDC (7-dec SAC)
const MAX = 500_000_000n;
const MAX_STELLAR = 5_000_000_000n;
const STELLAR_HORIZON = "https://horizon-testnet.stellar.org";
const STELLAR_USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
// Sei sweep gas: approve ~107k + shield ~728k at ~51 gwei.
const SEI_SWEEP_WEI = 55_000_000_000_000_000n; // 0.055 SEI: approve 120k + shield 800k gas caps at 51 gwei = 0.0469, plus headroom

export type ShieldSlot = {
  id: string; label: string; mode: "fresh" | "rotated";
  createdAt: string; expiresAt: string | null;
  status: "active" | "expired" | "rotated";
  vaults: Record<string, string>;
  escrowSlot?: number;
  legacyVaults?: Record<string, string>;
};
type Entry = {
  receiver: string; vaults: Record<string, string>;
  createdAt?: string; lastActiveAt?: string;
  escrowSlot?: number; nextEscrowSlot?: number;
  legacyVaults?: Record<string, string>;
  // Optional rotating shield addresses: the standing address above stays
  // for long-term senders; fresh slots are per sender/request so payments
  // cannot be linked by reusing one address. Expired/rotated slots keep
  // forwarding (watcher still sweeps) so money sent to an old address is
  // never stranded — expiry only means "stop sharing this one".
  slots?: ShieldSlot[]; standingGen?: number;
};
const MAX_SLOTS = 24;
type PendingEntry = {
  chain: string; id: string; commitments: string[];
  escrow?: string; sweptAt?: number; stage?: "approve" | "claim";
};
// Hard caps so one registry cannot grow the sweep cycle without bound:
// every slot/entry is balance-checked on every chain every cycle.
const MAX_TOTAL_SLOTS = 64;
const MAX_ENTRIES = 10_000;
// Registry anti-grief budgets (H5): new entries + slot rotations are
// signed by the receiver, but an attacker can mint own receivers free.
export const SHIELD_REGISTRATION_BUDGET = {
  globalPerHour: 60,
  perReceiverPerDay: 10,
};
/** Durable sweep meta: fair cursor, registration budget, empty-entry
 *  backoff and sweep intents. Persisted beside the registry files. */
export interface ShieldMeta {
  cursor: number;
  registrations: number[];
  perReceiver: Record<string, number[]>;
  backoff: Record<string, { streak: number; nextAt: number }>;
  intents: Record<string, { receiver: string; chain: string; addr: string; at: number }>;
}
export const emptyShieldMeta = (): ShieldMeta =>
  ({ cursor: 0, registrations: [], perReceiver: {}, backoff: {}, intents: {} });
/** Empty-check backoff: 15s doubling to a 5-minute cap (H5). */
export function emptyBackoffMs(streak: number): number {
  return Math.min(300_000, 15_000 * 2 ** Math.min(streak, 5));
}
/** Per-receiver receipt retention: an attacker cannot evict a victim's
 *  receipts from a single global cap (audit medium). */
export function capReceipts<T extends { receiver: string; at: string }>(
  receipts: T[], perReceiver = 100, global = 5000,
): T[] {
  const byReceiver = new Map<string, T[]>();
  for (const r of [...receipts].sort((a, b) => a.at.localeCompare(b.at))) {
    const list = byReceiver.get(r.receiver) ?? [];
    list.push(r);
    byReceiver.set(r.receiver, list.slice(-perReceiver));
  }
  return [...byReceiver.values()].flat()
    .sort((a, b) => a.at.localeCompare(b.at)).slice(-global);
}

export class ShieldAddresses {
  #file: string;
  #entries = new Map<string, Entry>();
  #key: Hex;
  /** Custody seed: Sei/Stellar operator derivation only. */
  #seed: Uint8Array;
  /** Previous custody seed, sweep-only during rotation (never registers). */
  #legacySeed: Uint8Array | null;
  /** Prover seed for the Stellar shield wallet (defaults to custody). */
  #proverSeed: Uint8Array;
  #prover: ShieldRequester;
  #groth16: Prover;
  #stellarAsp: StellarKeypair | null;
  #approve: (chain: string, id: bigint, commitments: string[]) => Promise<void>;
  #pendingFile: string;
  // Approvals/fee-claims that failed after the sweep landed persist and
  // retry every sweep cycle. stage "approve": ASP approval outstanding
  // (escrow entries also get the timelocked refund once REFUND_DELAY has
  // passed with the deposit still pending). stage "claim": approved (or
  // approval reported ok) but the escrow fee claim has not landed yet.
  #pending: PendingEntry[] = [];
  #busy = false;
  #stellarReady = new Set<string>();
  #receiptsFile: string;
  // assetId: 2 USDC, 3 USDG, 4 cNGN. Receipts recorded before assetId
  // existed have no field; those sweeps were USDC-only, so reads
  // normalise them to 2 (see receipts()).
  #receipts: {receiver:string;chain:string;assetId?:number;amount:string;tx:string;depositId:string|null;at:string}[] = [];
  #escrowRegistry: Record<string, EscrowChainCfg>;
  #rpcs: Record<string, string>;
  #onStateChange?: () => void;
  #metaFile: string;
  #meta: ShieldMeta = emptyShieldMeta();
  #onSweepIntent?: (intent: { receiver: string; chain: string; addr: string }) => Promise<void>;
  #registrationBudget: typeof SHIELD_REGISTRATION_BUDGET;

  constructor(opts: {
    file: string; evmPrivateKey: Hex; /* sweeper role key: escrow/vault/Sei sweeps + claimFee/refund; legacy ShieldVault operator is immutable */ seed: Uint8Array; /* custody seed */ legacyCustodySeed?: Uint8Array | null; proverSeed?: Uint8Array; prover: ShieldRequester;
    groth16: Prover; stellarAsp?: StellarKeypair | null;
    approve: (chain: string, id: bigint, commitments: string[]) => Promise<void>;
    escrowRegistry?: Record<string, EscrowChainCfg>;
    /** Per-chain RPC overrides (e.g. ROBINHOOD_RPC_URL); default: CHAINS rpc. */
    rpcs?: Record<string, string>;
    /** Called synchronously after every registry/pending/receipts file
     *  write. The serverless wrapper uses it to persist durable state
     *  incrementally, so a function killed mid-sweep loses as little
     *  receipt/pending state as possible. Must not throw. */
    onStateChange?: () => void;
    /** Awaited after a sweep intent is recorded, BEFORE the sweep tx:
     *  serverless flushes durable state here (fencing/intent, H5). */
    onSweepIntent?: (intent: { receiver: string; chain: string; addr: string }) => Promise<void>;
    registrationBudget?: Partial<typeof SHIELD_REGISTRATION_BUDGET>;
  }) {
    this.#onSweepIntent = opts.onSweepIntent;
    this.#registrationBudget = { ...SHIELD_REGISTRATION_BUDGET, ...opts.registrationBudget };
    this.#onStateChange = opts.onStateChange;
    this.#escrowRegistry = opts.escrowRegistry ?? DEFAULT_ESCROW_REGISTRY;
    this.#rpcs = opts.rpcs ?? {};
    this.#file = opts.file;
    this.#key = opts.evmPrivateKey;
    this.#seed = opts.seed;
    this.#legacySeed = opts.legacyCustodySeed ?? null;
    this.#proverSeed = opts.proverSeed ?? opts.seed;
    this.#prover = opts.prover;
    this.#groth16 = opts.groth16;
    this.#stellarAsp = opts.stellarAsp ?? null;
    this.#approve = opts.approve;
    // Approvals that failed after the sweep landed (e.g. ASP poster out of
    // gas) persist and retry every sweep cycle — money must never sit
    // pending because one approval call reverted.
    this.#pendingFile = this.#file.replace(/shield-addresses\.json$/, "shield-pending-approvals.json");
    this.#receiptsFile = this.#file.replace(/shield-addresses\.json$/, "shield-receipts.json");
    this.#metaFile = this.#file.replace(/shield-addresses\.json$/, "shield-meta.json");
    if (existsSync(this.#metaFile)) {
      try { this.#meta = { ...emptyShieldMeta(), ...JSON.parse(readFileSync(this.#metaFile, "utf8")) }; } catch {}
    }
    if (existsSync(this.#receiptsFile)) { try { this.#receipts = JSON.parse(readFileSync(this.#receiptsFile, "utf8")); } catch {} }
    if (existsSync(this.#pendingFile)) {
      try { this.#pending = JSON.parse(readFileSync(this.#pendingFile, "utf8")); } catch { /* start fresh */ }
    }
    if (existsSync(this.#file)) {
      try {
        for (const e of JSON.parse(readFileSync(this.#file, "utf8")) as Entry[]) {
          this.#entries.set(e.receiver, e);
        }
      } catch { /* start fresh */ }
    }
    // Backfill Sei/Stellar addresses for pre-existing registrations so
    // sweeps work even before the user reopens Add.
    for (const e of this.#entries.values()) {
      e.vaults.sei ??= this.#seiAccount(e.receiver).address;
      if (this.#stellarAsp) e.vaults.stellar ??= this.#stellarKeypair(e.receiver).publicKey();
    }
  }

  #record(receiver:string,chain:string,assetId:number,amount:bigint,tx:string,depositId:bigint|null){
    if (assetId !== 2 && assetId !== 3 && assetId !== 4) throw new Error(`shield receipt assetId must be 2, 3 or 4, got ${assetId}`);
    this.#receipts.push({receiver,chain,assetId,amount:amount.toString(),tx,depositId:depositId?.toString()??null,at:new Date().toISOString()});
    this.#receipts=capReceipts(this.#receipts);
    // A landed sweep clears its intent.
    for (const [k, intent] of Object.entries(this.#meta.intents)) {
      if (intent.receiver === receiver && intent.chain === chain) delete this.#meta.intents[k];
    }
    this.#saveMeta();
    writeFileSync(this.#receiptsFile, JSON.stringify(this.#receipts,null,2));
    this.#onStateChange?.();
  }
  /** Checkout paid detection: shield sweeps for a receiver since a time.
   *  Receipts name amounts/chains/txs for a receiver, so reading them needs
   *  the receiver's own view-key signature (action "receipts") or the
   *  server-to-server secret the web checkout route presents. A public
   *  batin1 address alone must never be enough. */
  receipts(body:any, opts:{serverSecretOk?:boolean}={}){
    const receiver=String(body?.receiver||""); const since=String(body?.since||"");
    try { decodeAddress(receiver); } catch { throw new SolverError("BAD_RECEIVER","Send a valid batin receiver.",422); }
    if(!opts.serverSecretOk && !verifyShieldAuth(receiver,"receipts","",body?.auth))
      throw new SolverError("UNAUTHORIZED","Receipts need the receiver's signature.",403);
    return { receipts: this.#receipts.filter(r=>r.receiver===receiver && (!since || r.at>=since)).map(r=>({ ...r, assetId: r.assetId ?? 2 })) };
  }
  #save() {
    writeFileSync(this.#file, JSON.stringify([...this.#entries.values()], null, 2));
    this.#onStateChange?.();
  }
  #saveMeta() {
    writeFileSync(this.#metaFile, JSON.stringify(this.#meta, null, 2));
    this.#onStateChange?.();
  }
  /** Registration budget check + record (H5). Throws 429 when spent. */
  #spendRegistrationBudget(receiver: string): void {
    const now = Date.now();
    this.#meta.registrations = this.#meta.registrations.filter((t) => now - t < 3_600_000);
    const mine = (this.#meta.perReceiver[receiver] ?? []).filter((t) => now - t < 86_400_000);
    if (this.#meta.registrations.length >= this.#registrationBudget.globalPerHour
      || mine.length >= this.#registrationBudget.perReceiverPerDay) {
      throw new SolverError("REGISTRATION_BUDGET",
        "Shield-address registration budget is used up for now. Retry later.", 429);
    }
    this.#meta.registrations.push(now);
    mine.push(now);
    this.#meta.perReceiver[receiver] = mine;
    // Prune stale receivers so meta cannot bloat.
    for (const [k, v] of Object.entries(this.#meta.perReceiver)) {
      if (!v.some((t) => now - t < 86_400_000)) delete this.#meta.perReceiver[k];
    }
    this.#saveMeta();
  }

  #derive(seed: Uint8Array, domain: string, receiver: string): Buffer {
    return createHash("sha256").update(domain).update(seed).update(receiver).digest();
  }
  /** Custody signer for `key`. When `expected` (the stored vault address)
   *  matches the legacy custody seed's derivation instead of the current
   *  one, sign with the legacy seed so pre-rotation shield addresses keep
   *  sweeping. New registrations always use the current custody seed. */
  #seiAccount(key: string, expected?: string) {
    const acct = privateKeyToAccount(("0x" + this.#derive(this.#seed, "batin-shield-sei-v1\0", key).toString("hex")) as Hex);
    if (expected && acct.address.toLowerCase() !== expected.toLowerCase() && this.#legacySeed) {
      const legacy = privateKeyToAccount(("0x" + this.#derive(this.#legacySeed, "batin-shield-sei-v1\0", key).toString("hex")) as Hex);
      if (legacy.address.toLowerCase() === expected.toLowerCase()) return legacy;
    }
    return acct;
  }
  #stellarKeypair(key: string, expected?: string): StellarKeypair {
    const kp = StellarSdk.Keypair.fromRawEd25519Seed(
      this.#derive(this.#seed, "batin-shield-stellar-v1\0", key) as never) as StellarKeypair;
    if (expected && kp.publicKey() !== expected && this.#legacySeed) {
      const legacy = StellarSdk.Keypair.fromRawEd25519Seed(
        this.#derive(this.#legacySeed, "batin-shield-stellar-v1\0", key) as never) as StellarKeypair;
      if (legacy.publicKey() === expected) return legacy;
    }
    return kp;
  }

  #clients(chainName: string) {
    const base = CHAINS[chainName];
    const c = this.#rpcs[chainName] ? { ...base, rpc: this.#rpcs[chainName] } : base;
    const chain = defineChain({
      id: c.id, name: chainName,
      nativeCurrency: { name: "Native", symbol: "NATIVE", decimals: 18 },
      rpcUrls: { default: { http: [c.rpc] } }, testnet: true,
    });
    return {
      cfg: c, chain,
      pub: createPublicClient({ chain, transport: http(c.rpc) }),
      wal: createWalletClient({ account: privateKeyToAccount(this.#key), chain, transport: http(c.rpc) }),
    };
  }

  #escrowFor(receiver: string, slot: number): Record<string, string> {
    const decoded = decodeAddress(receiver); const ownerPub = decoded.ownerPub;
    const out: Record<string, string> = {};
    for (const [name, cfg] of Object.entries(ESCROW_FACTORIES)) {
      out[name] = escrowShieldAddress(
        { factory: cfg.factory, pool: LEGACY_POOLS[name] ?? CHAINS[name].pool, usdc: CHAINS[name].usdc, poseidon5: cfg.poseidon5 },
        ownerPub, decoded.viewPub, BigInt(slot));
    }
    return out;
  }

  /** Per-(chain, asset) fixed escrow addresses, keyed "chain:assetId". */
  #escrowV2For(receiver: string, slot: number, registry: Record<string, EscrowChainCfg> = this.#escrowRegistry, legacy = false): Record<string, string> {
    const decoded = decodeAddress(receiver);
    const out: Record<string, string> = {};
    for (const [chain, cfg] of Object.entries(registry)) {
      for (const [assetId, a] of Object.entries(cfg.assets)) {
        out[`${chain}:${assetId}`] = (legacy ? escrowShieldAddressV2Legacy : escrowShieldAddressV2)(
          { factory: a.factory, pool: cfg.pool, assetId: BigInt(assetId), token: a.token, maxFeeAbs: BigInt(a.maxFeeAbs), poseidon5: a.poseidon5 },
          decoded.ownerPub, decoded.viewPub, BigInt(slot));
      }
    }
    return out;
  }

  async #vaultsFor(key: string, receiver?: string, escrowSlot = 0): Promise<{ vaults: Record<string, string>; unavailable: string[] }> {
    const vaults: Record<string, string> = receiver
      ? this.#escrowFor(receiver, escrowSlot)
      : { sei: this.#seiAccount(key).address };
    const unavailable: string[] = [];
    if (this.#stellarAsp) {
      vaults.stellar = this.#stellarKeypair(key).publicKey();
      await this.#ensureStellarAccount(key).catch((e) =>
        console.error("shield-address stellar setup:", (e as Error).message));
    } else unavailable.push("stellar");
    return { vaults, unavailable };
  }

  #standingKey(e: Entry): string {
    return e.standingGen ? `${e.receiver}#standing-${e.standingGen}` : e.receiver;
  }

  async register(body: any) {
    const receiver = String(body?.receiver ?? "");
    try { decodeAddress(receiver); } catch {
      throw new SolverError("BAD_RECEIVER", "receiver must be a batin1 address.", 400);
    }
    const action = String(body?.action ?? "standing");
    if (!["standing", "fresh", "expire", "rotate-standing", "delete"].includes(action))
      throw new SolverError("BAD_ACTION", "action must be standing, fresh, expire, rotate-standing, or delete.", 400);
    // Only the receiver's view-key holder may register/rotate/expire their
    // shield addresses. The batin1 address is public (handles, requests);
    // without this anyone could rotate a victim's standing address, expire
    // their slots, fill the registry, and bloat every sweep cycle.
    const slotId = action === "expire" ? String(body?.slotId ?? "") : "";
    if (!verifyShieldAuth(receiver, action, slotId, body?.auth))
      throw new SolverError("UNAUTHORIZED", "Shield-address changes need the receiver's signature.", 403);
    let entry = this.#entries.get(receiver);
    if (action === "delete") {
      // Signed deletion (H5): entry + slots leave the registry and the
      // sweep cycle. Funds sent to old addresses after deletion are not
      // swept by this watcher (escrows remain permissionlessly sweepable).
      if (entry) {
        this.#entries.delete(receiver);
        for (const [k, intent] of Object.entries(this.#meta.intents)) {
          if (intent.receiver === receiver) delete this.#meta.intents[k];
        }
        this.#save();
        this.#saveMeta();
      }
      return { receiver, deleted: true, shieldAddresses: {}, unavailable: [], slots: [] };
    }
    if (!entry && this.#entries.size >= MAX_ENTRIES)
      throw new SolverError("REGISTRY_FULL", "Shield-address registry is full.", 503);
    if (!entry) {
      this.#spendRegistrationBudget(receiver);
      const { vaults } = await this.#vaultsFor(receiver, receiver, 0);
      entry = {
        receiver, vaults, slots: [], escrowSlot: 0, nextEscrowSlot: 1,
        createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString(),
      };
      this.#entries.set(receiver, entry);
    } else if (action === "fresh" || action === "rotate-standing") {
      this.#spendRegistrationBudget(receiver);
    }
    entry.lastActiveAt = new Date().toISOString();
    entry.createdAt ??= entry.lastActiveAt;
    if (entry.escrowSlot === undefined) {
      // Migrate pre-escrow registration: old operator vaults keep forwarding
      // (legacyVaults), standing address becomes the client-derived escrow.
      entry.legacyVaults = entry.vaults;
      entry.escrowSlot = 0;
      entry.nextEscrowSlot = 1;
      entry.vaults = { ...this.#escrowFor(receiver, 0), stellar: entry.vaults.stellar };
      if (!entry.vaults.stellar) delete entry.vaults.stellar;
    }
    entry.slots ??= [];
    let unavailable: string[] = this.#stellarAsp ? [] : ["stellar"];
    if (action === "fresh") {
      if (entry.slots.length >= MAX_TOTAL_SLOTS)
        throw new SolverError("TOO_MANY_SLOTS", `At most ${MAX_TOTAL_SLOTS} shield addresses per receiver.`, 422);
      if (entry.slots.filter((x) => x.status === "active").length >= MAX_SLOTS)
        throw new SolverError("TOO_MANY_SLOTS", `At most ${MAX_SLOTS} active fresh shield addresses — expire one first.`, 422);
      const id = createHash("sha256").update(receiver).update(String(Date.now()))
        .update(Math.random().toString()).digest("hex").slice(0, 12);
      const key = `${receiver}#slot-${id}`;
      const escrowSlot = entry.nextEscrowSlot ?? 1;
      entry.nextEscrowSlot = escrowSlot + 1;
      const got = await this.#vaultsFor(key, receiver, escrowSlot); unavailable = got.unavailable;
      const days = Math.min(365, Math.max(1, Number(body?.expiresDays ?? 30) || 30));
      entry.slots.push({
        id, label: String(body?.label ?? "").slice(0, 48) || "Fresh address",
        mode: "fresh", createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + days * 86400_000).toISOString(),
        status: "active", vaults: got.vaults, escrowSlot,
      });
    } else if (action === "expire") {
      const slot = entry.slots.find((x) => x.id === String(body?.slotId ?? ""));
      if (!slot) throw new SolverError("BAD_SLOT", "No such shield address slot.", 404);
      slot.status = "expired"; // still forwards; stop sharing it
    } else if (action === "rotate-standing") {
      if (entry.slots.length >= MAX_TOTAL_SLOTS)
        throw new SolverError("TOO_MANY_SLOTS", `At most ${MAX_TOTAL_SLOTS} shield addresses per receiver.`, 422);
      // Old standing becomes a forwarding slot; new standing derives fresh.
      entry.slots.push({
        id: `standing-${entry.standingGen ?? 0}`, label: "Previous standing address",
        mode: "rotated", createdAt: new Date().toISOString(), expiresAt: null,
        status: "rotated", vaults: entry.vaults, escrowSlot: entry.escrowSlot,
        legacyVaults: entry.legacyVaults,
      });
      entry.standingGen = (entry.standingGen ?? 0) + 1;
      const escrowSlot = entry.nextEscrowSlot ?? 1;
      entry.nextEscrowSlot = escrowSlot + 1;
      entry.escrowSlot = escrowSlot;
      entry.legacyVaults = undefined;
      const got = await this.#vaultsFor(this.#standingKey(entry), receiver, escrowSlot);
      entry.vaults = got.vaults; unavailable = got.unavailable;
    }
    // Auto-expire fresh slots past their date (forwarding continues).
    const now = new Date().toISOString();
    for (const slot of entry.slots)
      if (slot.status === "active" && slot.expiresAt && slot.expiresAt < now) slot.status = "expired";
    this.#save();
    // shieldAddresses carries legacy chain keys plus "chain:assetId" keys
    // for the fixed per-asset escrows (the app publishes those; legacy
    // chain keys stay for watcher continuity / old-shield rescue).
    const standing = { ...entry.vaults, ...this.#escrowV2For(receiver, entry.escrowSlot ?? 0) };
    return {
      receiver, shieldAddresses: standing, unavailable,
      slots: entry.slots.map(({ id, label, mode, createdAt, expiresAt, status, vaults, escrowSlot }) =>
        ({ id, label, mode, createdAt, expiresAt, status,
           shieldAddresses: { ...vaults, ...(escrowSlot !== undefined ? this.#escrowV2For(receiver, escrowSlot) : {}) } })),
    };
  }

  /** Friendbot-create the operator account and add the USDC trustline. */
  async #ensureStellarAccount(key: string, expected?: string): Promise<void> {
    const readyKey = expected ?? key;
    if (this.#stellarReady.has(readyKey)) return;
    const kp = this.#stellarKeypair(key, expected);
    const horizon = new StellarSdk.Horizon.Server(STELLAR_HORIZON);
    let acct: any;
    try { acct = await horizon.loadAccount(kp.publicKey()); }
    catch {
      const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
      if (!r.ok) throw new Error(`friendbot ${r.status}`);
      acct = await horizon.loadAccount(kp.publicKey());
    }
    const hasTrust = (acct.balances ?? []).some(
      (b: any) => b.asset_code === "USDC" && b.asset_issuer === STELLAR_USDC_ISSUER);
    if (hasTrust) { this.#stellarReady.add(readyKey); return; }
    const tx = new StellarSdk.TransactionBuilder(acct, {
      fee: StellarSdk.BASE_FEE, networkPassphrase: StellarSdk.Networks.TESTNET,
    }).addOperation(StellarSdk.Operation.changeTrust({
      asset: new StellarSdk.Asset("USDC", STELLAR_USDC_ISSUER),
    })).setTimeout(120).build();
    tx.sign(kp as never);
    await horizon.submitTransaction(tx);
    this.#stellarReady.add(readyKey);
    console.log(`shield-address stellar account ready ${kp.publicKey()}`);
  }

  #savePending() {
    writeFileSync(this.#pendingFile, JSON.stringify(this.#pending, null, 2));
    this.#onStateChange?.();
  }

  #queuePending(entry: PendingEntry) {
    const existing = this.#pending.find((p) => p.chain === entry.chain && p.id === entry.id);
    if (existing) Object.assign(existing, entry);
    else this.#pending.push(entry);
    this.#savePending();
  }

  /** Approve a swept deposit; for escrow sweeps, then claim the reserved
   *  sweeper fee (payable only once the pool shows the deposit Approved).
   *  Failures persist in the pending file and retry every sweep cycle —
   *  money must never sit pending, and a fee must never be stranded,
   *  because one call reverted. */
  async #approveOrQueue(
    chain: string, id: bigint, commitments: string[],
    escrow?: { address: Hex; sweptAt: number },
  ) {
    try {
      await this.#approve(chain, id, commitments);
    } catch (e) {
      this.#queuePending({
        chain, id: id.toString(), commitments, stage: "approve",
        ...(escrow ? { escrow: escrow.address, sweptAt: escrow.sweptAt } : {}),
      });
      throw e;
    }
    if (escrow) {
      let settled: "done" | "wait";
      try {
        settled = await this.#settleEscrowFee(chain, escrow.address, id, { allowRefund: false });
      } catch (e) {
        this.#queuePending({
          chain, id: id.toString(), commitments, stage: "claim",
          escrow: escrow.address, sweptAt: escrow.sweptAt,
        });
        throw e;
      }
      if (settled === "wait") {
        // Approval reported ok but the pool does not show Approved yet
        // (RPC lag, or no relay wired for this chain): claim next cycles.
        this.#queuePending({
          chain, id: id.toString(), commitments, stage: "claim",
          escrow: escrow.address, sweptAt: escrow.sweptAt,
        });
      }
    }
  }

  /** Settle one escrow sweep's reserved fee from on-chain state:
   *  Approved -> claimFee to the recorded sweeper; still Pending past
   *  REFUND_DELAY (and allowRefund) -> timelocked refund, which restores
   *  the gross amount to the escrow for the next sweep cycle to re-sweep;
   *  otherwise "wait". Legacy escrows (pre-fix, no sweeps/claimFee: the fee
   *  was paid at sweep time) have nothing to claim; their refund is the
   *  same call, taken only after the same delay by policy. */
  async #settleEscrowFee(
    chainName: string, escrow: Hex, id: bigint,
    opts: { allowRefund: boolean; localSweptAt?: number },
  ): Promise<"done" | "wait"> {
    const { cfg, pub, wal } = this.#clients(chainName);
    let record: readonly [string, bigint, bigint] | null = null;
    try {
      record = await pub.readContract({
        address: escrow, abi: ESCROW_ABI, functionName: "sweeps", args: [id],
      }) as readonly [string, bigint, bigint];
    } catch { /* legacy escrow or RPC hiccup: handled below */ }
    const deposit = await pub.readContract({
      address: cfg.pool, abi: POOL_STATE_ABI, functionName: "deposits", args: [id],
    }) as readonly [string, string, number, number, bigint];
    const depositState = Number(deposit[3]);
    if (!record) {
      if (depositState !== 1) return "done"; // approved/refunded: nothing held
      const refundableAt = (opts.localSweptAt ?? 0) + ESCROW_REFUND_DELAY_SEC * 1000;
      if (!opts.allowRefund || Date.now() < refundableAt) return "wait";
      const hash = await wal.writeContract({
        address: escrow, abi: ESCROW_ABI, functionName: "refund", args: [id],
      });
      const rc = await pub.waitForTransactionReceipt({ hash });
      if (rc.status !== "success") throw new Error(`escrow refund reverted ${hash}`);
      console.log(`shield-address escrow refunded (legacy) ${chainName} escrow=${escrow} deposit=${id} tx=${hash}`);
      return "done";
    }
    const refundDelaySec = await pub.readContract({
      address: escrow, abi: ESCROW_ABI, functionName: "REFUND_DELAY",
    }).then((v) => Number(v as bigint)).catch(() => ESCROW_REFUND_DELAY_SEC);
    const action = escrowFeeAction({
      sweeper: record[0], sweptAtSec: Number(record[1]), refundDelaySec,
      depositState, nowSec: Math.floor(Date.now() / 1000),
    });
    if (action === "done") return "done";
    if (action === "wait") return "wait";
    if (action === "refund" && !opts.allowRefund) return "wait";
    const hash = await wal.writeContract({
      address: escrow, abi: ESCROW_ABI,
      functionName: action === "claim" ? "claimFee" : "refund", args: [id],
    });
    const rc = await pub.waitForTransactionReceipt({ hash });
    if (rc.status !== "success") throw new Error(`escrow ${action} reverted ${hash}`);
    console.log(action === "claim"
      ? `shield-address escrow fee claimed ${chainName} escrow=${escrow} deposit=${id} fee=${record[2]} tx=${hash}`
      : `shield-address escrow refunded gross after timelock ${chainName} escrow=${escrow} deposit=${id} tx=${hash}; re-sweep next cycle`);
    return "done";
  }

  /** Backfill Celo vault addresses for registrations made before Celo
   *  existed (standing + slots), so their Celo shield addresses appear
   *  and sweep without the user re-registering. The vault address is a
   *  factory read (async), so this runs in the sweep cycle, not the
   *  constructor; failures just retry next cycle. */
  async #backfillCeloVaults(): Promise<void> {
    const factory = SHIELD_FACTORIES.celo;
    if (!factory) return;
    let changed = false;
    for (const entry of this.#entries.values()) {
      const targets: { key: string; vaults: Record<string, string> }[] = [
        { key: this.#standingKey(entry), vaults: entry.vaults },
        ...(entry.slots ?? []).map((slot) => ({
          key: slot.mode === "fresh" ? `${entry.receiver}#slot-${slot.id}`
            : slot.id === "standing-0" ? entry.receiver : `${entry.receiver}#${slot.id}`,
          vaults: slot.vaults,
        })),
      ];
      for (const t of targets) {
        if (t.vaults.celo) continue;
        try {
          const { pub } = this.#clients("celo");
          t.vaults.celo = await pub.readContract({
            address: factory, abi: FACTORY_ABI, functionName: "vaultAddress",
            args: [keccak256(toBytes(t.key))],
          }) as string;
          changed = true;
        } catch (e) {
          console.error("shield-address celo backfill:", (e as Error).message);
        }
      }
    }
    if (changed) this.#save();
  }

  /** One watcher cycle. Serverless callers pass a budget: the cycle
   *  stops starting new pending retries / sweeps past budgetMs or the
   *  job caps and reports what remains, instead of running until the
   *  platform kills the function mid-sweep. Defaults = solver process
   *  behaviour (unbounded, 10s interval). A sweep already in flight is
   *  never interrupted; its own 90s race still applies. */
  async sweepAll(opts: {
    budgetMs?: number; maxJobs?: number; maxPending?: number;
    /** Fencing: return true when the sweep lease was lost; no new job starts. */
    shouldStop?: () => boolean;
  } = {}):
    Promise<{ skipped?: string; pendingTried: number; pendingLeft: number; jobsFound: number; jobsRun: number; jobsLeft: number; durationMs: number; parkedIntents?: number; backoffSkipped?: number }> {
    const cycleStart = Date.now();
    const stats = { pendingTried: 0, pendingLeft: this.#pending.length, jobsFound: 0, jobsRun: 0, jobsLeft: 0, durationMs: 0, parkedIntents: 0, backoffSkipped: 0 };
    if (this.#busy) return { skipped: "busy", ...stats };
    this.#busy = true;
    const deadline = opts.budgetMs ? cycleStart + opts.budgetMs : Infinity;
    try {
      for (const p of [...this.#pending].slice(0, opts.maxPending ?? Infinity)) {
        if (Date.now() >= deadline || opts.shouldStop?.()) break;
        stats.pendingTried++;
        const drop = () => {
          this.#pending = this.#pending.filter((x) => x !== p);
          this.#savePending();
        };
        try {
          if (p.stage === "claim" && p.escrow) {
            // Fee claim outstanding: claim once Approved; if the deposit
            // is still Pending past the refund timelock, refund gross to
            // the escrow instead (the sweep cycle below re-sweeps it).
            const settled = await this.#settleEscrowFee(p.chain, p.escrow as Hex, BigInt(p.id),
              { allowRefund: true, localSweptAt: p.sweptAt });
            if (settled === "done") {
              drop();
              console.log(`shield-address escrow fee settled ${p.chain} deposit=${p.id}`);
            }
            continue;
          }
          try {
            await this.#approve(p.chain, BigInt(p.id), p.commitments);
          } catch (approveErr) {
            // Approval still failing. If this was an escrow sweep and the
            // refund timelock has passed with the deposit still Pending,
            // refund gross to the escrow (re-swept below) rather than
            // retrying approval forever; if it actually landed Approved,
            // settle claims the fee. Either way the entry is resolved.
            if (p.escrow) {
              const settled = await this.#settleEscrowFee(p.chain, p.escrow as Hex, BigInt(p.id),
                { allowRefund: true, localSweptAt: p.sweptAt }).catch(() => "wait" as const);
              if (settled === "done") {
                drop();
                console.log(`shield-address pending escrow deposit resolved ${p.chain} deposit=${p.id}`);
                continue;
              }
            }
            throw approveErr;
          }
          if (p.escrow) {
            const settled = await this.#settleEscrowFee(p.chain, p.escrow as Hex, BigInt(p.id),
              { allowRefund: false, localSweptAt: p.sweptAt });
            if (settled === "wait") {
              p.stage = "claim";
              this.#savePending();
              continue;
            }
          }
          drop();
          console.log(`shield-address pending approval landed ${p.chain} deposit=${p.id}`);
        } catch (e) { console.error(`shield-address pending approval ${p.chain} ${p.id}:`, (e as Error).message); }
      }
      await this.#backfillCeloVaults();
      // Speed: checking every vault on every chain sequentially made one
      // cycle take minutes, so a funded shield address waited behind dozens
      // of empty balance reads. Check all balances in parallel first, then
      // sweep only the funded ones (sequential: one solver wallet, nonces).
      type Job = { name: string; addr: string; receiver: string; run: () => Promise<void> };
      const checks: (() => Promise<Job | null>)[] = [];
      // Fair sweep cursor (H5): rotate entry order each cycle so early
      // registrations cannot starve later victims under the job cap.
      const allEntries = [...this.#entries.values()];
      const cursor = allEntries.length ? this.#meta.cursor % allEntries.length : 0;
      const orderedEntries = [...allEntries.slice(cursor), ...allEntries.slice(0, cursor)];
      this.#meta.cursor = allEntries.length
        ? (cursor + Math.max(1, opts.maxJobs ?? 1)) % allEntries.length : 0;
      const noteCheck = (key: string, funded: boolean) => {
        if (funded) delete this.#meta.backoff[key];
        else {
          const streak = (this.#meta.backoff[key]?.streak ?? 0) + 1;
          this.#meta.backoff[key] = { streak, nextAt: Date.now() + emptyBackoffMs(streak) };
        }
      };
      const backoffDue = (key: string) => {
        const b = this.#meta.backoff[key];
        if (b && b.nextAt > Date.now()) { stats.backoffSkipped++; return false; }
        return true;
      };
      for (const entry of orderedEntries) {
        // Standing + every slot (expired/rotated keep forwarding).
        const targets: { key: string; vaults: Record<string, string>; escrowSlot?: number; legacy?: Record<string, string> }[] = [
          { key: this.#standingKey(entry), vaults: entry.vaults, escrowSlot: entry.escrowSlot, legacy: entry.legacyVaults },
          ...(entry.slots ?? []).map((slot) => ({
            key: slot.mode === "fresh" ? `${entry.receiver}#slot-${slot.id}`
              : slot.id === "standing-0" ? entry.receiver : `${entry.receiver}#${slot.id}`,
            vaults: slot.vaults, escrowSlot: slot.escrowSlot, legacy: slot.legacyVaults,
          })),
        ];
        for (const t of targets) {
          const allVaults = { ...(t.legacy ?? {}), ...t.vaults };
          for (const [name, addr] of Object.entries(allVaults)) {
            const isEscrow = name !== "stellar" && t.escrowSlot !== undefined
              && this.#escrowFor(entry.receiver, t.escrowSlot)[name]?.toLowerCase() === addr.toLowerCase();
            const run = () => name === "stellar" ? this.#sweepStellar(entry.receiver, t.key, addr)
              : isEscrow ? this.#sweepEscrow(name, entry.receiver, addr as Hex, t.escrowSlot!)
              : name === "sei" ? this.#sweepSei(entry.receiver, t.key, addr)
              : this.#sweepOne(name, entry.receiver, addr as Hex, t.key);
            const checkKey = `${entry.receiver}|${name}|${addr.toLowerCase()}`;
            checks.push(async (): Promise<Job | null> => {
              if (!backoffDue(checkKey)) return null;
              try {
                if (name === "stellar") {
                  if (!this.#stellarAsp) return null;
                  await this.#ensureStellarAccount(t.key, addr);
                  const horizon = new StellarSdk.Horizon.Server(STELLAR_HORIZON);
                  const acct: any = await horizon.loadAccount(addr);
                  const line = (acct.balances ?? []).find(
                    (b: any) => b.asset_code === "USDC" && b.asset_issuer === STELLAR_USDC_ISSUER);
                  const bal = line ? BigInt(Math.round(Number(line.balance) * 1e7)) : 0n;
                  noteCheck(checkKey, bal >= MIN_STELLAR);
                  return bal >= MIN_STELLAR ? { name, addr, receiver: entry.receiver, run } : null;
                }
                const { cfg, chain } = this.#clients(name);
                // Short timeout, no retries: a slow RPC must not hold the
                // whole cycle (and a funded address on a fast chain) hostage.
                const pub = createPublicClient({ chain, transport: http(cfg.rpc, { timeout: 4_000, retryCount: 0 }) });
                const bal = await pub.readContract({
                  address: cfg.usdc, abi: ERC20, functionName: "balanceOf", args: [addr as Hex],
                }) as bigint;
                noteCheck(checkKey, bal >= MIN);
                return bal >= MIN ? { name, addr, receiver: entry.receiver, run } : null;
              } catch (e) {
                console.error(`shield-address check ${name} ${addr}:`, (e as Error).message);
                return null;
              }
            });
          }
          // Fixed per-asset escrows: watch every registered (chain, asset)
          // token balance at the receiver's derived escrow for this slot.
          if (t.escrowSlot !== undefined) {
            for (const [registry, legacy] of [[this.#escrowRegistry, false], [LEGACY_ESCROW_REGISTRY, true]] as const) {
             for (const [chainName, cfg] of Object.entries(registry)) {
              for (const [assetId, a] of Object.entries(cfg.assets)) {
                const addr = this.#escrowV2For(entry.receiver, t.escrowSlot, registry, legacy)[`${chainName}:${assetId}`] as Hex;
                const run = () => this.#sweepEscrowV2(chainName, Number(assetId), entry.receiver, addr, t.escrowSlot!, registry);
                const checkKey = `${entry.receiver}|${chainName}:${assetId}|${addr.toLowerCase()}`;
                checks.push(async (): Promise<Job | null> => {
                  if (!backoffDue(checkKey)) return null;
                  try {
                    const { cfg: chainCfg, chain } = this.#clients(chainName);
                    const pub = createPublicClient({ chain, transport: http(chainCfg.rpc, { timeout: 4_000, retryCount: 0 }) });
                    const bal = await pub.readContract({
                      address: a.token, abi: ERC20, functionName: "balanceOf", args: [addr],
                    }) as bigint;
                    noteCheck(checkKey, bal >= MIN);
                    return bal >= MIN ? { name: `${chainName}:${assetId}`, addr, receiver: entry.receiver, run } : null;
                  } catch (e) {
                    console.error(`shield-address check ${chainName}:${assetId} ${addr}:`, (e as Error).message);
                    return null;
                  }
                });
              }
             }
            }
          }
        }
      }
      // Bounded concurrency (RPCs rate-limit bursts) and a hard deadline:
      // sweep whatever funded addresses were found within 12s; slow chains
      // simply get rechecked next cycle (10s later).
      const jobs: Job[] = [];
      let nextCheck = 0;
      const workers = Array.from({ length: 8 }, async () => {
        while (nextCheck < checks.length) {
          const job = await checks[nextCheck++]();
          if (job) jobs.push(job);
        }
      });
      await Promise.race([
        Promise.all(workers),
        new Promise((r) => setTimeout(r, Math.max(0, Math.min(12_000, deadline - Date.now())))),
      ]);
      stats.jobsFound = jobs.length;
      this.#saveMeta();
      for (const job of jobs.slice(0, opts.maxJobs ?? Infinity)) {
        if (Date.now() >= deadline || opts.shouldStop?.()) break;
        const intentKey = `${job.receiver}|${job.name}|${job.addr.toLowerCase()}`;
        const existing = this.#meta.intents[intentKey];
        if (existing && Date.now() - existing.at < 15 * 60_000) {
          // Intent without a recorded receipt: a sweep may be in flight
          // from a killed holder. Park this target, sweep others.
          stats.parkedIntents++;
          continue;
        }
        this.#meta.intents[intentKey] = {
          receiver: job.receiver, chain: job.name, addr: job.addr, at: Date.now(),
        };
        this.#saveMeta();
        stats.jobsRun++;
        try {
          // Durable intent BEFORE the money tx (serverless flush hook).
          await this.#onSweepIntent?.({ receiver: job.receiver, chain: job.name, addr: job.addr });
          await Promise.race([job.run(), new Promise((_, rej) =>
            setTimeout(() => rej(new Error("sweep timeout 90s")), 90_000))]);
          delete this.#meta.intents[intentKey];
          this.#saveMeta();
        } catch (e) { console.error(`shield-address sweep ${job.name} ${job.addr}:`, (e as Error).message); }
      }
      stats.jobsLeft = stats.jobsFound - stats.jobsRun;
      stats.pendingLeft = this.#pending.length;
      stats.durationMs = Date.now() - cycleStart;
      console.log(`shield-address cycle ${stats.durationMs}ms at ${new Date().toISOString()}`);
      return stats;
    } finally { this.#busy = false; }
  }

  /** Permissionless escrow sweep: Batin watcher acts as one sweeper among
   *  anyone, fee 0 on testnet. Contract binds the note to the receiver.
   *  The sweeper fronts the pool leaf fee as msg.value (forwarded to
   *  pool.shield); the USDC fee (0 here) stays reserved in the escrow and
   *  is claimed via claimFee only after ASP approval — see
   *  #approveOrQueue/#settleEscrowFee. If approval never lands, the
   *  timelocked refund restores the gross amount for a re-sweep. */
  async #sweepEscrow(chainName: string, receiver: string, escrow: Hex, slot: number) {
    const { cfg, pub, wal } = this.#clients(chainName);
    const bal = await pub.readContract({
      address: cfg.usdc, abi: ERC20, functionName: "balanceOf", args: [escrow],
    }) as bigint;
    if (bal < MIN) return;
    const code = await pub.getCode({ address: escrow });
    if (!code || code === "0x") {
      const decoded = decodeAddress(receiver); const ownerPub = decoded.ownerPub;
      const dh = await wal.writeContract({
        address: ESCROW_FACTORIES[chainName].factory, abi: ESCROW_FACTORY_ABI,
        functionName: "deploy", args: [ownerPub, BigInt(slot)],
      });
      await pub.waitForTransactionReceipt({ hash: dh });
    }
    // Reserved fees from earlier sweeps are not sweepable: spend only the
    // escrow's available balance (legacy escrows have no such view and no
    // reservation, so their whole balance is available).
    const available = await pub.readContract({
      address: escrow, abi: ESCROW_ABI, functionName: "availableBalance",
    }).then((v) => v as bigint).catch(() => bal);
    if (available < MIN) return;
    const amount = available > MAX ? MAX : available;
    const leafFeeWei = await readLeafFeeWei(pub as never, LEGACY_POOLS[chainName] ?? cfg.pool);
    const blinding = randomField();
    const proof = await this.#prover.prove({ chain: chainName, amount: amount.toString(), receiver }, blinding);
    const [pr, ar, ex] = proof.callArgs as any;
    const sh = await wal.writeContract({
      address: escrow, abi: ESCROW_ABI, functionName: "sweep",
      args: [[pr.a, pr.b, pr.c], [ar.root, ar.nullifiers, ar.commitments, ar.extAmount, ar.fee, ar.publicAssetId],
        [ex.recipient, ex.relayer, ex.encryptedOutput0, ex.encryptedOutput1], blinding, 0n] as any,
      value: shieldValue(2n, amount, leafFeeWei),
    });
    const rc = await pub.waitForTransactionReceipt({ hash: sh });
    if (rc.status !== "success") throw new Error(`escrow sweep reverted ${sh}`);
    const depId = this.#depositId(rc.logs, LEGACY_POOLS[chainName] ?? cfg.pool, proof.commitments[0]);
    console.log(`shield-address escrow swept ${amount} on ${chainName} escrow=${escrow} tx=${sh} deposit=${depId}`);
    this.#record(receiver, chainName, 2, amount, sh, depId);
    if (depId !== null)
      await this.#approveOrQueue(chainName, depId, proof.commitments, { address: escrow, sweptAt: Date.now() });
  }

  /** Fixed per-asset escrow sweep: permissionless, fee 0, instant shield
   *  (no ASP approval stage). Deploys the escrow via its factory first if
   *  needed. Proof binds (assetId, amount, receiver) via the escrow's
   *  on-chain commitment check. */
  async #sweepEscrowV2(chainName: string, assetId: number, receiver: string, escrow: Hex, slot: number, registry: Record<string, EscrowChainCfg> = this.#escrowRegistry) {
    const reg = registry[chainName];
    const a = reg?.assets[String(assetId)];
    if (!reg || !a) return;
    const { pub, wal } = this.#clients(chainName);
    const bal = await pub.readContract({
      address: a.token, abi: ERC20, functionName: "balanceOf", args: [escrow],
    }) as bigint;
    if (bal < MIN) return;
    const code = await pub.getCode({ address: escrow });
    if (!code || code === "0x") {
      const decoded = decodeAddress(receiver);
      const dh = await wal.writeContract({
        address: a.factory, abi: ESCROW_FACTORY_V2_ABI, functionName: "deploy",
        args: [decoded.ownerPub, decoded.viewPub[0], decoded.viewPub[1], BigInt(slot)],
      });
      await pub.waitForTransactionReceipt({ hash: dh });
    }
    const available = await pub.readContract({
      address: escrow, abi: ESCROW_V2_ABI, functionName: "availableBalance",
    }).then((v) => v as bigint).catch(() => bal);
    if (available < MIN) return;
    const amount = available > MAX ? MAX : available;
    const leafFeeWei = await readLeafFeeWei(pub as never, reg.pool);
    const blinding = randomField();
    const proof = await this.#prover.prove({ chain: chainName, assetId, amount: amount.toString(), receiver }, blinding);
    const [pr, ar, ex] = proof.callArgs as any;
    const sh = await wal.writeContract({
      address: escrow, abi: ESCROW_V2_ABI, functionName: "sweep",
      args: [[pr.a, pr.b, pr.c],
        [ar.root, ar.nullifiers, ar.commitments, ar.extAmount, ar.fee, ar.publicAssetId, ar.outputCount ?? 2n],
        [ex.recipient, ex.relayer, ex.encryptedOutput0, ex.encryptedOutput1], blinding, 0n] as any,
      value: shieldValue(BigInt(assetId), amount, leafFeeWei),
    });
    const rc = await pub.waitForTransactionReceipt({ hash: sh });
    if (rc.status !== "success") throw new Error(`escrow v2 sweep reverted ${sh}`);
    const depId = this.#depositId(rc.logs, reg.pool, proof.commitments[0]);
    console.log(`shield-address escrow v2 swept ${amount} asset ${assetId} on ${chainName} escrow=${escrow} tx=${sh} firstLeaf=${depId}`);
    this.#record(receiver, chainName, assetId, amount, sh, depId);
    // Instant shield: no approval queue. Note is spendable immediately.
  }

  async #sweepOne(chainName: string, receiver: string, vault: Hex, key: string = receiver) {
    const { cfg, pub, wal } = this.#clients(chainName);
    const bal = await pub.readContract({
      address: cfg.usdc, abi: ERC20, functionName: "balanceOf", args: [vault],
    }) as bigint;
    if (bal < MIN) return;
    const amount = bal > MAX ? MAX : bal;
    const proof = await this.#prover.prove({ chain: chainName, amount: amount.toString(), receiver });
    const hash = keccak256(toBytes(key));
    const code = await pub.getCode({ address: vault });
    if (!code || code === "0x") {
      const dh = await wal.writeContract({
        address: SHIELD_FACTORIES[chainName]!, abi: FACTORY_ABI, functionName: "deploy", args: [hash],
      });
      await pub.waitForTransactionReceipt({ hash: dh });
    }
    // ShieldVault.sweep is payable: front the pool leaf fee, forwarded
    // verbatim to pool.shield (wrong value reverts in the pool).
    const leafFeeWei = await readLeafFeeWei(pub as never, LEGACY_POOLS[chainName] ?? cfg.pool);
    const sh = await wal.writeContract({
      address: vault, abi: VAULT_ABI, functionName: "sweep", args: [proof.calldata as Hex, amount],
      value: shieldValue(2n, amount, leafFeeWei),
    });
    const rc = await pub.waitForTransactionReceipt({ hash: sh });
    if (rc.status !== "success") throw new Error(`sweep reverted ${sh}`);
    const depId = this.#depositId(rc.logs, LEGACY_POOLS[chainName] ?? cfg.pool, proof.commitments[0]);
    console.log(`shield-address swept ${amount} on ${chainName} vault=${vault} tx=${sh} deposit=${depId}`); this.#record(receiver,chainName,2,amount,sh,depId);
    if (depId !== null) await this.#approveOrQueue(chainName, depId, proof.commitments);
  }

  /** Sei: operator EOA approves + shields directly (no vault deploy). */
  async #sweepSei(receiver: string, key: string = receiver, expected?: string) {
    const { cfg, chain, pub, wal } = this.#clients("sei");
    const acct = this.#seiAccount(key, expected);
    const bal = await pub.readContract({
      address: cfg.usdc, abi: ERC20, functionName: "balanceOf", args: [acct.address],
    }) as bigint;
    if (bal < MIN) return;
    const amount = bal > MAX ? MAX : bal;
    // The direct shield must carry the pool leaf fee as msg.value, so the
    // EOA needs gas + leaf fee.
    const leafFeeWei = await readLeafFeeWei(pub as never, cfg.pool);
    const needWei = SEI_SWEEP_WEI + leafFeeWei;
    // Gas: top the shield EOA up from the solver float when short.
    const seiBal = await pub.getBalance({ address: acct.address });
    if (seiBal < needWei) {
      const solverBal = await pub.getBalance({ address: privateKeyToAccount(this.#key).address });
      const topup = needWei - seiBal;
      if (solverBal < topup + 100_000_000_000_000n)
        throw new Error(`Sei shield gas float low: solver ${(Number(solverBal) / 1e18).toFixed(4)} SEI, need ${(Number(topup) / 1e18).toFixed(4)} more (faucet refill)`);
      const th = await wal.sendTransaction({ to: acct.address, value: topup, chain, gas: 21_000n, maxFeePerGas: 51_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n });
      await pub.waitForTransactionReceipt({ hash: th });
    }
    const proof = await this.#prover.prove({ chain: "sei", amount: amount.toString(), receiver });
    const eoa = createWalletClient({ account: acct, chain, transport: http(cfg.rpc) });
    const ah = await eoa.writeContract({
      address: cfg.usdc, abi: ERC20, functionName: "approve", args: [cfg.pool, amount],
      gas: 120_000n, maxFeePerGas: 51_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n,
    });
    await pub.waitForTransactionReceipt({ hash: ah });
    const sh = await eoa.sendTransaction({ to: cfg.pool, data: proof.calldata as Hex, chain, value: shieldValue(2n, amount, leafFeeWei), gas: 800_000n, maxFeePerGas: 51_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n });
    const rc = await pub.waitForTransactionReceipt({ hash: sh });
    if (rc.status !== "success") throw new Error(`sei sweep reverted ${sh}`);
    const depId = this.#depositId(rc.logs, cfg.pool, proof.commitments[0]);
    console.log(`shield-address swept ${amount} on sei eoa=${acct.address} tx=${sh} deposit=${depId}`); this.#record(receiver,"sei",2,amount,sh,depId);
    // Instant shield on the depth-27 Sei pool: no ASP approval stage.
  }

  /** Stellar: operator account shields to the receiver, ASP auto-approves. */
  async #sweepStellar(receiver: string, key: string = receiver, expected?: string) {
    if (!this.#stellarAsp) return;
    const kp = this.#stellarKeypair(key, expected);
    await this.#ensureStellarAccount(key, expected);
    const horizon = new StellarSdk.Horizon.Server(STELLAR_HORIZON);
    const acct: any = await horizon.loadAccount(kp.publicKey());
    const line = (acct.balances ?? []).find(
      (b: any) => b.asset_code === "USDC" && b.asset_issuer === STELLAR_USDC_ISSUER);
    if (!line) return;
    const bal = BigInt(Math.round(Number(line.balance) * 1e7));
    if (bal < MIN_STELLAR) return;
    const amount = bal > MAX_STELLAR ? MAX_STELLAR : bal;
    const wallet = new BatinStellarWallet(this.#proverSeed, {
      prover: this.#groth16 as never, signer: kp, aspPoster: this.#stellarAsp,
      archiveUrl: "https://batin.online/api/stellar-events/v1",
    });
    const r = await wallet.shieldTo(2n, amount, receiver);
    console.log(`shield-address swept ${amount} on stellar acct=${kp.publicKey()} tx=${r.hash} pending=${r.pending}`); this.#record(receiver,"stellar",2,amount/10n,r.hash,null);
  }

  #depositId(logs: readonly any[], pool: Hex, commitment: string): bigint | null {
    for (const log of logs) {
      if (log.address.toLowerCase() === pool.toLowerCase()
        && log.data.toLowerCase().includes(commitment.slice(2).toLowerCase())) {
        return BigInt(log.topics[1] ?? "0x0");
      }
    }
    return null;
  }

  start(intervalMs = 10_000) {
    const t = setInterval(() => void this.sweepAll(), intervalMs);
    t.unref?.();
    void this.sweepAll();
  }
}
