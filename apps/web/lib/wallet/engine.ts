// The app's wallet engine: an SDK BatinWallet with cached incremental sync, plus the multi-step
// operations the screens run (deposit, pay, link, claim, withdraw, refund, combine), each reporting steps.
import {
  createPublicClient, createWalletClient, http, custom, parseAbi, formatUnits, decodeEventLog,
  type PublicClient, type Hex, type Account, type WalletClient, type Abi, type Chain,
} from "viem";
import {
  BatinWallet, ATLANTIC_2, BASE_SEPOLIA, ELYSIUM_TESTNET, BNB_TESTNET, BATIN_POOL_ABI, callArgs, scanEvents, scanEventsAsync, leavesOfEvents, deriveKeys, encodeAddress, decodeAddress,
  relayerSubmitter, provedTxToJSON, formatLink, parseLink, ZERO_ADDRESS, claimLinkToSolver, poolAbiFor, poolFunctionName,
  type ScanResult, type ProvedTx, type Link, type OwnedNote, type SolverQuote, type AccountKeys,
} from "@batin/sdk";
import { depositIdFromLogs } from "./deposit-log";
import { readAmount } from "./amount-text";
import { syncPoolEvents, type SyncInfo } from "./events";
import { workerProver, type ProveProgress } from "./prover";
import { CONTRACTS, NETWORK, BASE_CONTRACTS, BASE_NETWORK, ELYSIUM_CONTRACTS, ELYSIUM_NETWORK, BNB_CONTRACTS, BNB_NETWORK, CELO_CONTRACTS, CELO_NETWORK, CELO_SEPOLIA, ASSETS, type AssetId } from "@/lib/config";
import { capProblem } from "./caps";
import { readLeafFeeWei, shieldValue } from "./leaf-fee";
export { readLeafFeeWei } from "./leaf-fee";
import { evmAddressProblem } from "./address";
import { checkExitAmount, exitAmount, exitRoute, isExactExit } from "./exit";

export const POOL = CONTRACTS.pool as Hex;
export const USDC = CONTRACTS.usdc as Hex;
const ERC20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);

export function makeClient(): PublicClient {
  return createPublicClient({ chain: ATLANTIC_2, transport: http(NETWORK.rpc, { retryCount: 2, timeout: 20_000 }) }) as PublicClient;
}

export type StepState = "todo" | "active" | "done" | "error" | "skipped";
export interface Step { id: string; label: string; state: StepState; detail?: string }
export type Reporter = (id: string, state: StepState, detail?: string) => void;

export class OpError extends Error {
  hint?: string;
  constructor(msg: string, hint?: string) { super(msg); this.hint = hint; }
}

/** Maps chain, relayer and wallet errors to sentences a person can act on. */
export function explain(e: any): OpError {
  if (e instanceof OpError) return e;
  const m = String(e?.shortMessage ?? e?.message ?? e);
  const code = e?.code;
  if (code === 4001 || /User rejected|denied|rejected the request/i.test(m)) return new OpError("You cancelled the request in your wallet.");
  if (code === "RelayerEmpty" || /RelayerEmpty/.test(m)) return new OpError("The testnet sponsor is out of SEI, so it couldn't send this.", "Nothing left your balance. This is not your gas.");
  if (/insufficient funds|exceeds the balance/i.test(m)) return new OpError("Not enough testnet SEI to pay for gas.", "Top up the funding account from the Sei faucet and try again.");
  if (/NullifierSpent/.test(m) || code === "NullifierSpent") return new OpError("This money was already spent or claimed.", "Pull to sync. If it was a link, someone opened it first.");
  if (/UnknownRoot/.test(m)) return new OpError("Your view of the pool is out of date.", "Sync and try again.");
  if (/BadLeafFee/.test(m)) return new OpError("The pool leaf fee changed under this deposit, so it was refused.", "Nothing was shielded. Sync and try again.");
  if (/CapExceeded/.test(m)) return new OpError("That deposit is above the testnet limit.", "Testnet caps: 100 SEI or 500 USDC per deposit.");
  if (/RateLimited/.test(m) || code === "RateLimited") return new OpError("The testnet relayer is rate-limiting this connection.", "Wait a few minutes and try again.");
  if (/DailyBudget/.test(m) || code === "DailyBudget") return new OpError("The testnet relayer has used today's gas budget.", "Try again tomorrow, or withdraw by submitting yourself.");
  if (/insufficient shielded balance/.test(m)) return new OpError("Your hidden balance isn't enough for this, in at most two notes.", "Combine notes, then try again.");
  if (/fetch|network|Failed to fetch|timeout|timed out/i.test(m)) return new OpError("The network didn't answer.", "Check your connection and try again. Nothing was sent.");
  if (/integrity/.test(m)) return new OpError("The proving files didn't match their checksums.", "Reload the page. If it keeps happening, the download is being tampered with.");
  if (/NotDepositor/.test(m)) return new OpError("Only the account that made this deposit can refund it.");
  if (/NotPending/.test(m)) return new OpError("This deposit is no longer pending.", "It was approved or refunded already. Sync to see its state.");
  return new OpError(m.length > 220 ? m.slice(0, 220) + "…" : m);
}

export interface RelayerInfo { relayer: Hex; minUnshieldFee: Record<string, string>; limits: any; testnetOnly: boolean; balanceWei?: string }

/** One sponsored proof costs about 0.07 SEI at 55 gwei. Below this, don't make the phone prove. */
const SPONSOR_RESERVE = 100_000_000_000_000_000n;

async function assertSponsorFunded() {
  const info = await relayerInfo();
  if (info.balanceWei !== undefined && BigInt(info.balanceWei) < SPONSOR_RESERVE) {
    throw new OpError("The testnet sponsor is out of SEI, so it can't send this.", "Nothing was sent. This is not your gas.");
  }
  return info;
}
export async function relayerInfo(): Promise<RelayerInfo> {
  const r = await fetch("/api/relay/v1/info", { cache: "no-store" });
  if (!r.ok) throw new OpError("The testnet relayer is unavailable.", "Private payments need it on testnet. Try again shortly.");
  return r.json();
}

export class AppWallet extends BatinWallet {
  info?: SyncInfo;
  onSyncProgress?: (done: number, total: number) => void;
  /** eth_getLogs chunk + archive use. Base Sepolia: 200-block chunks, no archive. */
  syncOpts: { chunk?: bigint; archive?: boolean } = {};
  async sync(minBlock = 0n, opts: { scan?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<ScanResult> {
    const { events, info } = await syncPoolEvents(this.client, this.pool, this.fromBlock, minBlock, this.onSyncProgress, this.syncOpts);
    this.info = info;
    if (opts.scan === false) {
      const leaves = leavesOfEvents(events);
      this.state = this.state && this.state.leaves.length <= leaves.length
        ? { ...this.state, leaves }
        : { leaves, notes: [], deposits: [], balances: {}, scanned: 0 };
    } else {
      this.state = await scanEventsAsync(events, this.keys, this.chainId, this.pool, opts.onProgress);
    }
    return this.state;
  }
}

export function openWallet(seed: Uint8Array, client: PublicClient, onProve?: (p: ProveProgress) => void) {
  const keys = deriveKeys(seed);
  const w = new AppWallet(keys, { client, prover: workerProver(onProve), pool: POOL, chainId: BigInt(NETWORK.chainId), fromBlock: BigInt(CONTRACTS.deployBlock) });
  return { wallet: w, address: encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub }) };
}

/**
 * Private operations on the non-Sei EVM pools (Base Sepolia, Elysium, BNB testnet, Celo Sepolia).
 * Asset 2 is the pool's USDC (real testnet USDC on Base and Celo, MockUSDC on Elysium and BNB).
 * Proofs are made on this device; submission of extAmount<=0, fee-0 transactions is sponsored by the
 * Batin solver (it pays the gas, testnet only) via /api/solver/<chain>-relay, so sending, linking,
 * claiming and withdrawing need no wallet or gas on that chain. The sponsor can only submit the
 * exact proved transaction: recipient, amount and fee are bound in the proof. It learns the timing
 * (and, for a withdrawal, the recipient and amount), like any relayer. Shielding public USDC in is
 * the exception: that is self-submitted from the user's own browser wallet (deposit<Chain>), because
 * the pool takes the public funds from whoever submits. Each pool is a separate, small anonymity set
 * from Sei; the screens say so. One seed/passkey gives the same keys on every pool, with a separate
 * private balance on each.
 */
export interface BaseRelayInfo { relayer: Hex; chainId?: number; pool?: string; fee?: string }

/** Relay/sponsor calls must never hang the tracker: bound every fetch. */
async function fetchBounded(url: string, init: RequestInit = {}, ms = 30_000): Promise<Response | null> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); }
  catch { return null; }
  finally { clearTimeout(t); }
}

/** Wait for a receipt with a bound; a slow RPC must not strand the user on a spinner. */
async function receiptBounded(w: AppWallet, hash: Hex, chainName: string) {
  try {
    return await w.client.waitForTransactionReceipt({ hash, timeout: 90_000 });
  } catch {
    throw new OpError(
      `Submitted on ${chainName}, but confirmation is taking too long.`,
      `It may still land. Check Activity or the explorer before retrying the same amount. Transaction: ${hash}`,
    );
  }
}

function solverErrorText(body: any, fallback: string): string {
  const m = body?.error?.message ?? body?.error;
  return typeof m === "string" && m ? m : fallback;
}

interface EvmChainSpec {
  /** Key used in the relay path and in address validation. */
  id: "base" | "elysium" | "bnb" | "celo";
  /** Name shown to the user. */
  label: string;
  /** "a" or "an", matching how the label is pronounced. */
  article: "a" | "an";
  /** Asset name shown in link errors. */
  assetName: string;
  chain: Chain;
  network: { rpc: string; chainId: number };
  contracts: { pool: string; deployBlock: number | string | bigint };
  /** Max block range per eth_getLogs call (public RPC caps differ by chain). */
  logChunk: bigint;
  /** Native gas token name, for the emergency-exit self-submit message. */
  gasName: string;
}

function makeEvmChainOps(c: EvmChainSpec) {
  const { id, label } = c;
  const relayUrl = (path: string) => `/api/solver/${id}-relay/${path}`;

  function openWallet(keys: AccountKeys, onProve?: (p: ProveProgress) => void): AppWallet {
    const client = createPublicClient({
      chain: c.chain,
      transport: http(c.network.rpc, { retryCount: 2, timeout: 20_000 }),
    }) as PublicClient;
    const w = new AppWallet(keys, {
      client, prover: workerProver(onProve),
      pool: c.contracts.pool as Hex, chainId: BigInt(c.network.chainId),
      fromBlock: BigInt(c.contracts.deployBlock), allowOtherPool: true, useArchive: false, logChunk: c.logChunk,
    });
    w.syncOpts = { chunk: c.logChunk, archive: true };
    return w;
  }

  /** Sponsor identity, checked against this app's pool before anything is proved for it. */
  async function relayInfo(): Promise<BaseRelayInfo> {
    const r = await fetchBounded(relayUrl("info"), { cache: "no-store" }, 15_000);
    const info = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok || typeof info.relayer !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(info.relayer)) {
      throw new OpError(`The ${label} sponsor is unavailable right now.`, `Your private ${label} balance is safe. Nothing was sent. Try again shortly.`);
    }
    if (info.chainId !== undefined && Number(info.chainId) !== c.network.chainId) {
      throw new OpError(`The ${label} sponsor is pointing at a different network.`, "Nothing was sent. This is a deployment problem, not your balance.");
    }
    if (typeof info.pool === "string" && info.pool.toLowerCase() !== c.contracts.pool.toLowerCase()) {
      throw new OpError(`The ${label} sponsor is pointing at a different pool.`, "Nothing was sent. This is a deployment problem, not your balance.");
    }
    if (info.fee !== undefined && String(info.fee) !== "0") {
      throw new OpError(`The ${label} sponsor is not offering fee-free submission right now.`, "Nothing was sent, and no fee was taken from your balance.");
    }
    return info as BaseRelayInfo;
  }

  /** Hands one proved fee-0 transaction to the sponsor. Returns its hash; the caller waits/syncs. */
  async function relaySubmit(tx: ProvedTx): Promise<{ hash: Hex }> {
    const r = await fetchBounded(relayUrl("transact"), {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(provedTxToJSON(tx)),
    }, 60_000);
    const body = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok || typeof body.hash !== "string") {
      throw new OpError(solverErrorText(body, `The ${label} sponsor refused the transaction.`), `Nothing left your private ${label} balance.`);
    }
    return { hash: body.hash as Hex };
  }

  async function submitAndSync(w: AppWallet, tx: ProvedTx, report: Reporter): Promise<Hex> {
    report("submit", "active");
    const { hash } = await relaySubmit(tx);
    const rc = await receiptBounded(w, hash, label);
    if (rc.status !== "success") throw new OpError(`The transaction reverted on ${label}.`, hash);
    report("submit", "done");
    report("final", "active");
    await w.sync(rc.blockNumber);
    report("final", "done");
    return hash;
  }

  /** Withdraw private USDC to a public address on this chain (sponsored, fee 0). */
  async function withdraw(w: AppWallet, amount: bigint, recipient: Hex, report: Reporter) {
    const problem = evmAddressProblem(recipient, id);
    if (problem) throw new OpError(problem);
    report("sync", "active");
    const [info] = await Promise.all([relayInfo(), w.sync()]);
    report("sync", "done");
    report("prove", "active");
    const tx = await w.unshield(2n, amount, recipient, 0n, info.relayer);
    report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
    return { hash: await submitAndSync(w, tx, report), proveMs: tx.proveMs };
  }

  /**
   * Emergency exit on this chain: prove on-device and submit it yourself
   * from the seed-derived backup (entry) address. No solver, no sponsor,
   * no ASP — only the chain RPC and native gas on that address. Fee 0, so
   * the full amount lands. `amount === null` sweeps the two largest notes.
   */
  async function exitSelf(w: AppWallet, entry: Account, amount: bigint | null, recipient: Hex, report: Reporter) {
    return selfExitCore({ w, entry, chain: c.chain, label, destChain: id, gasName: c.gasName, asset: 2, amount, recipient, report });
  }

  /**
   * Pay a batin1 address from the private balance on this chain (sponsored, fee 0). @name resolution
   * lives on Sei and is not wired here: the recipient's batin1 address itself is required. The same
   * address receives on every pool, but the money lands in their private balance on this chain.
   */
  async function send(w: AppWallet, amount: bigint, to: string, report: Reporter) {
    const t = to.trim();
    if (t.startsWith("@")) {
      throw new OpError(`@names aren't resolved on ${label} yet.`, `Ask them for their batin1 address and paste that instead. It is the same address they use on Sei; the money lands in their private ${label} balance.`);
    }
    let dest;
    try { dest = decodeAddress(t); } catch (e: any) { throw new OpError("That isn't a valid batin1 address.", String(e?.message ?? "")); }
    report("sync", "active");
    const [info] = await Promise.all([relayInfo(), w.sync()]);
    report("sync", "done");
    report("prove", "active");
    const tx = await w.payAddress(2n, amount, dest, info.relayer);
    report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
    return { hash: await submitAndSync(w, tx, report), proveMs: tx.proveMs };
  }

  /**
   * A claim link funded from the private balance. The SDK binds the link to this wallet's chainId and
   * pool, so it is a link for this chain only: claimable into a private balance here or out to a
   * public address here, not onto Sei.
   */
  async function createLink(w: AppWallet, amount: bigint, report: Reporter) {
    report("sync", "active");
    const [info] = await Promise.all([relayInfo(), w.sync()]);
    report("sync", "done");
    report("prove", "active");
    const { url, tx } = await w.createPaymentLink(2n, amount, info.relayer, location.origin);
    report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
    const hash = await submitAndSync(w, tx, report);
    return { url, hash, proveMs: tx.proveMs };
  }

  /** True for a link this app can claim here: this chain, this pool, asset 2. */
  function isLink(link: Link): boolean {
    return link.chainId === BigInt(c.network.chainId)
      && link.pool.toLowerCase() === c.contracts.pool.toLowerCase()
      && link.tokenId === 2n;
  }

  /** Claim a link into your own private balance on this chain (sponsored, fee 0). */
  async function claimLink(w: AppWallet, link: Link, report: Reporter) {
    if (!isLink(link)) throw new OpError(`This isn't ${c.article} ${label} ${c.assetName} link this app can claim.`);
    const info = await relayInfo();
    report("find", "active", "reading the pool");
    w.onSyncProgress = (done, total) => { if (total > 1) report("find", "active", `reading the pool ${done}/${total}`); };
    report("prove", "todo");
    const res = await w.claim(link, async (tx) => {
      report("find", "done");
      report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
      report("submit", "active");
      return relaySubmit(tx);
    }, info.relayer);
    if (res.status === "claimed") { report("submit", "done"); report("final", "done"); }
    return res;
  }

  /** Merge the two largest private notes into one (sponsored), when a payment is split. */
  async function combine(w: AppWallet, report: Reporter) {
    report("sync", "active"); await w.sync(); report("sync", "done");
    const total = maxSpendable(w.state, 2);
    if (noteCount(w.state, 2) < 3) throw new OpError("Nothing to combine: you have two notes or fewer.");
    const info = await relayInfo();
    report("prove", "active");
    const tx = await w.payAddress(2n, total, w.address, info.relayer);
    report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
    return { hash: await submitAndSync(w, tx, report) };
  }

  return { openWallet, relayInfo, withdraw, exitSelf, send, createLink, isLink, claimLink, combine };
}

// Base reads logs in 10,000-block chunks via PublicNode (the official RPC caps at 200) plus the archive.
const baseOps = makeEvmChainOps({
  id: "base", label: "Base", article: "a", assetName: "USDC",
  chain: BASE_SEPOLIA, network: BASE_NETWORK, contracts: BASE_CONTRACTS, logChunk: 10_000n, gasName: "Base Sepolia ETH",
});
// Elysium and BNB have no canonical USDC and are not CCTP domains: asset 2 is MockUSDC (no value).
const elysiumOps = makeEvmChainOps({
  id: "elysium", label: "Elysium", article: "an", assetName: "MockUSDC",
  chain: ELYSIUM_TESTNET, network: ELYSIUM_NETWORK, contracts: ELYSIUM_CONTRACTS, logChunk: 2000n, gasName: "Elysium testnet HYPE",
});
const bnbOps = makeEvmChainOps({
  id: "bnb", label: "BNB", article: "a", assetName: "MockUSDC",
  chain: BNB_TESTNET, network: BNB_NETWORK, contracts: BNB_CONTRACTS, logChunk: 9000n, gasName: "BNB testnet tBNB",
});
// Celo Sepolia uses real testnet USDC, counted in the unified total like Base.
const celoOps = makeEvmChainOps({
  id: "celo", label: "Celo", article: "a", assetName: "USDC",
  chain: CELO_SEPOLIA, network: CELO_NETWORK, contracts: CELO_CONTRACTS, logChunk: 9000n, gasName: "Celo Sepolia CELO",
});

export const openBaseWallet = baseOps.openWallet;
export const baseRelayInfo = baseOps.relayInfo;
export const withdrawBase = baseOps.withdraw;
export const sendBase = baseOps.send;
export const createLinkBase = baseOps.createLink;
export const isBaseLink = baseOps.isLink;
export const claimBaseLink = baseOps.claimLink;
export const combineBase = baseOps.combine;
export const emergencyExitBase = baseOps.exitSelf;

export const openElysiumWallet = elysiumOps.openWallet;
export const elysiumRelayInfo = elysiumOps.relayInfo;
export const withdrawElysium = elysiumOps.withdraw;
export const sendElysium = elysiumOps.send;
export const createLinkElysium = elysiumOps.createLink;
export const isElysiumLink = elysiumOps.isLink;
export const claimElysiumLink = elysiumOps.claimLink;
export const combineElysium = elysiumOps.combine;
export const emergencyExitElysium = elysiumOps.exitSelf;

export const openBnbWallet = bnbOps.openWallet;
export const bnbRelayInfo = bnbOps.relayInfo;
export const withdrawBnb = bnbOps.withdraw;
export const sendBnb = bnbOps.send;
export const createLinkBnb = bnbOps.createLink;
export const isBnbLink = bnbOps.isLink;
export const claimBnbLink = bnbOps.claimLink;
export const combineBnb = bnbOps.combine;
export const emergencyExitBnb = bnbOps.exitSelf;

export const openCeloWallet = celoOps.openWallet;
export const celoRelayInfo = celoOps.relayInfo;
export const withdrawCelo = celoOps.withdraw;
export const sendCelo = celoOps.send;
export const createLinkCelo = celoOps.createLink;
export const isCeloLink = celoOps.isLink;
export const claimCeloLink = celoOps.claimLink;
export const combineCelo = celoOps.combine;
export const emergencyExitCelo = celoOps.exitSelf;


// ------------------------------------------------------------------ amounts
export function parseAmount(s: string, asset: AssetId): bigint {
  // Strict: "1,25" is refused, never read as 125 (lib/wallet/amount-text).
  const r = readAmount(s, ASSETS[asset].decimals, ASSETS[asset].symbol);
  if (!r.ok) throw new OpError(r.error);
  return r.units;
}
export function fmt(v: bigint, asset: AssetId, max = 4): string {
  const s = formatUnits(v, ASSETS[asset].decimals);
  const [i, f = ""] = s.split(".");
  const ff = f.slice(0, max).replace(/0+$/, "");
  return (Number(i).toLocaleString("en-US") + (ff ? "." + ff : ""));
}

/** Largest amount payable in one transaction (the circuit takes two input notes). */
export function maxSpendable(st: ScanResult | undefined, asset: AssetId): bigint {
  if (!st) return 0n;
  const a = st.notes.filter((n) => !n.spent && n.kind === "note" && n.note.tokenId === BigInt(asset)).map((n) => n.note.amount).sort((x, y) => (x > y ? -1 : 1));
  return (a[0] ?? 0n) + (a[1] ?? 0n);
}
export function noteCount(st: ScanResult | undefined, asset: AssetId) {
  return st ? st.notes.filter((n) => !n.spent && n.kind === "note" && n.note.tokenId === BigInt(asset) && n.note.amount > 0n).length : 0;
}
export function hiddenBalance(st: ScanResult | undefined, asset: AssetId): bigint {
  return st?.balances[String(asset)] ?? 0n;
}
/** The full balance covers `need`, but the two largest notes do not. Combining fixes it. */
export function splitBlocks(st: ScanResult | undefined, asset: AssetId, need: bigint): boolean {
  if (!st || need <= 0n) return false;
  return noteCount(st, asset) > 2 && hiddenBalance(st, asset) >= need && maxSpendable(st, asset) < need;
}

// ------------------------------------------------------------------ funding sources
export type Funder =
  | { kind: "entry"; account: Account }
  | { kind: "injected"; address: Hex; wallet: WalletClient };

async function connectInjectedOn(chain: typeof ATLANTIC_2, noWalletHint: string): Promise<Funder> {
  const eth = (globalThis as any).ethereum;
  if (!eth) throw new OpError("No browser wallet found on this page.", noWalletHint);
  const wallet = createWalletClient({ chain, transport: custom(eth) });
  const [address] = await wallet.requestAddresses();
  try {
    await wallet.switchChain({ id: chain.id });
  } catch (e: any) {
    if (e?.code === 4902 || /Unrecognized chain|not added/i.test(String(e?.message))) {
      await wallet.addChain({ chain });
      await wallet.switchChain({ id: chain.id });
    } else throw e;
  }
  return { kind: "injected", address, wallet };
}

export async function connectInjected(): Promise<Funder> {
  return connectInjectedOn(ATLANTIC_2, "Open Batin inside your wallet app's browser, or use the funding account instead.");
}

/** Browser wallet switched to Base Sepolia, for shielding public Base USDC in. */
/** Browser wallet switched to Elysium testnet, for shielding MockUSDC in. */
export async function connectInjectedElysium(): Promise<Funder> {
  return connectInjectedOn(ELYSIUM_TESTNET, "Shielding on Elysium needs a browser wallet (for example MetaMask) with a little Elysium testnet HYPE for gas. MockUSDC itself is a free public mint. Open Batin inside your wallet app's browser. Receiving and sending privately on Elysium need no wallet at all.");
}

/** Browser wallet switched to BNB testnet, for shielding MockUSDC in. */
export async function connectInjectedBnb(): Promise<Funder> {
  return connectInjectedOn(BNB_TESTNET, "Shielding on BNB needs a browser wallet (for example MetaMask) with a little BNB testnet tBNB for gas. MockUSDC itself is a free public mint. Open Batin inside your wallet app's browser. Receiving and sending privately on BNB need no wallet at all.");
}

/** Browser wallet switched to Celo Sepolia, for shielding USDC in. */
export async function connectInjectedCelo(): Promise<Funder> {
  return connectInjectedOn(CELO_SEPOLIA, "Shielding on Celo needs a browser wallet (for example MetaMask) holding Celo Sepolia USDC and a little Celo Sepolia CELO for gas. Open Batin inside your wallet app's browser. Receiving and sending privately on Celo need no wallet at all.");
}

export async function connectInjectedBase(): Promise<Funder> {
  return connectInjectedOn(BASE_SEPOLIA, "Shielding on Base needs a browser wallet (for example MetaMask) holding Base Sepolia USDC and a little Base Sepolia ETH for gas. Open Batin inside your wallet app's browser. Receiving and sending privately on Base need no wallet at all.");
}
function funderAddress(f: Funder): Hex { return f.kind === "entry" ? (f.account.address as Hex) : f.address; }
function funderWallet(f: Funder, chain: typeof ATLANTIC_2 = ATLANTIC_2): WalletClient {
  if (f.kind !== "entry") return f.wallet;
  const rpc = chain.id === BASE_SEPOLIA.id ? BASE_NETWORK.rpc
    : chain.id === ELYSIUM_TESTNET.id ? ELYSIUM_NETWORK.rpc
    : chain.id === BNB_TESTNET.id ? BNB_NETWORK.rpc
    : chain.id === CELO_SEPOLIA.id ? CELO_NETWORK.rpc : NETWORK.rpc;
  return createWalletClient({ account: f.account, chain, transport: http(rpc) });
}

/** Ask the solver for a tiny native gas drip for a deposit account holding
 *  public USDC/MockUSDC (Base/Elysium/BNB/Celo mirror of the Sei sponsor). Returns the code. */
export async function requestDepositGas(chain: "base" | "elysium" | "bnb" | "celo", address: Hex): Promise<string> {
  const r = await fetch(`/api/solver/${chain}-relay/gas`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  }).catch(() => null);
  const j = r ? await r.json().catch(() => ({})) : {};
  if (r?.ok && typeof j.code === "string") return j.code;
  throw new OpError(
    solverErrorText(j, "The gas sponsor didn't answer."),
    "Your USDC is still on your deposit address, public and safe. Batin tries again, or send a little testnet gas to the same address.",
  );
}
export async function publicBalances(client: PublicClient, a: Hex) {
  const [sei, usdc] = await Promise.all([client.getBalance({ address: a }), client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>]);
  return { sei, usdc };
}

export const BASE_POOL = BASE_CONTRACTS.pool as Hex;
export const BASE_USDC = BASE_CONTRACTS.usdc as Hex;

/** Public Base Sepolia balances of an address: ETH for gas, USDC to shield. */
export async function publicBaseBalances(client: PublicClient, a: Hex) {
  const [eth, usdc] = await Promise.all([
    client.getBalance({ address: a }),
    client.readContract({ address: BASE_USDC, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>,
  ]);
  return { eth, usdc };
}

export const ELYSIUM_POOL = ELYSIUM_CONTRACTS.pool as Hex;
export const ELYSIUM_USDC = ELYSIUM_CONTRACTS.usdc as Hex;

/** Public Elysium testnet balances of an address: HYPE for gas, MockUSDC to shield. */
export async function publicElysiumBalances(client: PublicClient, a: Hex) {
  const [hype, usdc] = await Promise.all([
    client.getBalance({ address: a }),
    client.readContract({ address: ELYSIUM_USDC, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>,
  ]);
  return { hype, usdc };
}

export const BNB_POOL = BNB_CONTRACTS.pool as Hex;
export const BNB_USDC = BNB_CONTRACTS.usdc as Hex;

/** Public BNB testnet balances of an address: tBNB for gas, MockUSDC to shield. */
export async function publicBnbBalances(client: PublicClient, a: Hex) {
  const [bnb, usdc] = await Promise.all([
    client.getBalance({ address: a }),
    client.readContract({ address: BNB_USDC, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>,
  ]);
  return { bnb, usdc };
}

export const CELO_POOL = CELO_CONTRACTS.pool as Hex;
export const CELO_USDC = CELO_CONTRACTS.usdc as Hex;

/** Public Celo Sepolia balances of an address: CELO for gas, USDC to shield. */
export async function publicCeloBalances(client: PublicClient, a: Hex) {
  const [celo, usdc] = await Promise.all([
    client.getBalance({ address: a }),
    client.readContract({ address: CELO_USDC, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>,
  ]);
  return { celo, usdc };
}

const GAS_BUFFER = 8n * 10n ** 16n; // 0.08 SEI covers approve + shield at testnet gas prices

async function send(f: Funder, client: PublicClient, req: any, chain: typeof ATLANTIC_2 = ATLANTIC_2): Promise<Hex> {
  const w = funderWallet(f, chain);
  const account = f.kind === "entry" ? f.account : f.address;
  const { request } = await client.simulateContract({ ...req, account });
  return w.writeContract({ ...(request as any), account, chain });
}

// ------------------------------------------------------------------ operations
export async function deposit(
  w: AppWallet, f: Funder, asset: AssetId, amount: bigint, report: Reporter, opts: { holdForRefundTest?: boolean; gasReserve?: bigint } = {},
): Promise<{ id: bigint; hash: Hex; approvedHash?: string }> {
  const client = w.client;
  const from = funderAddress(f);
  report("check", "active");
  const bal = await publicBalances(client, from);
  // Shield carries the pool leaf fee as msg.value: USDC pays fee only,
  // native SEI pays amount + fee. Read it from the pool, never assume 0.
  const leafFeeWei = await readLeafFeeWei(client, POOL);
  const needSei = (asset === 1 ? amount : 0n) + leafFeeWei + (opts.gasReserve ?? GAS_BUFFER);
  if (bal.sei < needSei) throw new OpError(`The funding account needs about ${fmt(needSei, 1)} SEI (amount plus gas${leafFeeWei > 0n ? " and the pool leaf fee" : ""}). It has ${fmt(bal.sei, 1)}.`, "Get free testnet SEI from the Sei faucet, then come back.");
  if (asset === 2 && bal.usdc < amount) throw new OpError(`The funding account has ${fmt(bal.usdc, 2)} USDC.`, "Get testnet USDC from Circle's faucet (Sei Atlantic-2).");
  report("check", "done");

  report("sync", "active");
  await w.sync();
  report("sync", "done");

  report("prove", "active");
  const tx = await w.shield(BigInt(asset), amount);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);

  if (asset === 2) {
    report("allow", "active");
    const allowance = (await client.readContract({ address: USDC, abi: ERC20, functionName: "allowance", args: [from, POOL] })) as bigint;
    if (allowance < amount) {
      const h = await send(f, client, { address: USDC, abi: ERC20, functionName: "approve", args: [POOL, amount] });
      const rc = await client.waitForTransactionReceipt({ hash: h });
      if (rc.status !== "success") throw new OpError("The USDC approval failed on-chain.");
    }
    report("allow", "done");
  }

  report("submit", "active");
  const hash = await send(f, client, { address: POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: shieldValue(BigInt(asset), amount, leafFeeWei) });
  const rc = await client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new OpError("The deposit transaction reverted.", hash);
  const id = depositIdFromLogs(rc.logs, BATIN_POOL_ABI as Abi);
  report("submit", "done", "pending");

  if (opts.holdForRefundTest) {
    report("approve", "skipped", "held for a refund test");
    await w.sync(rc.blockNumber);
    return { id, hash };
  }
  report("approve", "active", "asking the testnet approval service");
  const approvedHash = await requestApproval(id, tx.commitments);
  for (let i = 0; i < 60; i++) {
    const d = (await client.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] })) as any;
    const state = Number(Array.isArray(d) ? d[3] : d.state);
    if (state === 2) break;
    if (state === 3) throw new OpError("This deposit was refunded instead.");
    await new Promise((r) => setTimeout(r, 1500));
    if (i === 59) throw new OpError("Approval is taking longer than usual.", "Your deposit is safe and pending. You can wait, or refund it from Activity.");
  }
  report("approve", "done");
  report("final", "active");
  await w.sync();
  report("final", "done");
  return { id, hash, approvedHash };
}

const fmtEth = (v: bigint) => Number(formatUnits(v, 18)).toFixed(6).replace(/0+$/, "").replace(/\.$/, ".0");

/**
 * Shield public Base Sepolia USDC into the private Base balance. Unlike the
 * sponsored operations this is self-submitted: the pool takes the USDC from
 * whoever submits, so the user's browser wallet (switched to Base Sepolia)
 * approves and shields, and pays its own Base gas. Admission is then asked
 * of the solver's approval endpoint, and the deposit state is polled until
 * it is spendable. The deposit itself is public on Base, like any deposit.
 */
export async function depositBase(
  w: AppWallet, amount: bigint, report: Reporter, entry?: Account,
): Promise<{ id: bigint; hash: Hex; approvedHash?: string; from: Hex }> {
  const over = capProblem(2, amount);
  if (over) throw new OpError(over.replace("on testnet", "on Base Sepolia testnet"));
  const client = w.client;
  report("check", "active");
  // Entry account (seed-derived deposit address) shields itself — that is
  // the auto-shield path. Without it, connect the browser wallet here (a
  // no-op prompt if already connected) so it is definitely on Base Sepolia.
  const f: Funder = entry ? { kind: "entry", account: entry } : await connectInjectedBase();
  const from = funderAddress(f);
  const bal = await publicBaseBalances(client, from);
  if (bal.usdc < amount) {
    throw new OpError(entry
      ? `Your Base deposit address has ${fmt(bal.usdc, 2)} USDC on Base Sepolia.`
      : `That wallet has ${fmt(bal.usdc, 2)} USDC on Base Sepolia.`, "Get testnet USDC from Circle's faucet (Base Sepolia), then come back. USDC on Sei or another network can't be shielded here.");
  }
  // Approve + shield is roughly 550k gas; budget 800k at the current price.
  const gasPrice = await client.getGasPrice().catch(() => 0n);
  // Shield msg.value is the pool leaf fee (USDC); the funder needs gas + fee.
  const leafFeeWei = await readLeafFeeWei(client, BASE_POOL);
  const needEth = gasPrice * 800_000n + leafFeeWei;
  if (bal.eth === 0n || (needEth > 0n && bal.eth < needEth)) {
    throw new OpError(
      `That ${entry ? "deposit address" : "wallet"} needs a little Base Sepolia ETH for gas (about ${fmtEth(needEth)} ETH). It has ${fmtEth(bal.eth)}.`,
      entry
        ? "Batin asks the testnet gas sponsor automatically. If it is out, send a little Base Sepolia ETH to the same address and the USDC moves on its own."
        : "Get free Base Sepolia ETH from a testnet faucet, then come back. The sponsor pays gas for private sends and claims, but a deposit is submitted by your own wallet.",
    );
  }
  report("check", "done");

  report("sync", "active");
  await w.sync();
  report("sync", "done");

  report("prove", "active");
  const tx = await w.shield(2n, amount);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);

  const sendBase = async (req: any): Promise<Hex> => {
    try {
      return await send(f, client, req, BASE_SEPOLIA);
    } catch (e: any) {
      if (/insufficient funds|exceeds the balance/i.test(String(e?.shortMessage ?? e?.message ?? e))) {
        throw new OpError("Not enough Base Sepolia ETH to pay for gas.", "Top up that wallet from a Base Sepolia faucet and try again. Nothing was shielded.");
      }
      throw explain(e);
    }
  };

  report("allow", "active");
  const allowance = (await client.readContract({ address: BASE_USDC, abi: ERC20, functionName: "allowance", args: [from, BASE_POOL] })) as bigint;
  if (allowance < amount) {
    const h = await sendBase({ address: BASE_USDC, abi: ERC20, functionName: "approve", args: [BASE_POOL, amount] });
    const rc = await client.waitForTransactionReceipt({ hash: h });
    if (rc.status !== "success") throw new OpError("The USDC approval failed on Base.");
  }
  report("allow", "done");

  report("submit", "active");
  const hash = await sendBase({ address: BASE_POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: shieldValue(2n, amount, leafFeeWei) });
  const rc = await client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new OpError("The deposit transaction reverted on Base.", hash);
  const id = depositIdFromLogs(rc.logs, BATIN_POOL_ABI as Abi);
  if (id < 0n) {
    throw new OpError("The deposit landed on Base but its id couldn't be read, so approval wasn't requested.", `Deposit transaction ${hash}. Your USDC is pending in the pool, not lost; only the account that deposited can refund it.`);
  }
  report("submit", "done", "pending");

  report("approve", "active", "asking the testnet approval service");
  const approvedHash = await requestBaseApproval(id, tx.commitments);
  for (let i = 0; i < 60; i++) {
    const d = (await client.readContract({ address: BASE_POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] })) as any;
    const state = Number(Array.isArray(d) ? d[3] : d.state);
    if (state === 2) break;
    if (state === 3) throw new OpError("This deposit was refunded instead.");
    if (i === 59) {
      throw new OpError("Approval is taking longer than usual.", `Your deposit (#${id}) is safe and pending on Base. It becomes spendable once approved; only the account that deposited can refund it meanwhile.`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  report("approve", "done");
  report("final", "active");
  await w.sync();
  report("final", "done");
  return { id, hash, approvedHash, from };
}

/**
 * Asks the solver (the Base pool's approval poster) to admit a pending Base
 * deposit. Idempotent on the solver side ({alreadyApproved:true}), so a
 * network failure is retried a few times before giving up — the deposit is
 * already on-chain and pending either way.
 */
export async function requestBaseApproval(id: bigint, commitments: readonly bigint[]): Promise<string | undefined> {
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  let last = "The approval service couldn't be reached.";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2000 * attempt));
    const r = await fetch("/api/solver/base-relay/approve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id.toString(), commitments: commitments.map(h32) }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j?.alreadyApproved === true) return typeof j.hash === "string" ? j.hash : undefined;
    if (r?.ok && typeof j.hash === "string") return j.hash;
    last = solverErrorText(j, last);
    if (r && r.status < 500) break; // a refusal, not a blip: retrying won't change it
  }
  throw new OpError(last, `Your deposit (#${id}) is safe and pending on Base. Approval can be asked again later; only the account that deposited can refund it meanwhile.`);
}

/**
 * Shield MockUSDC into the private Elysium balance. Self-submitted from the
 * user's browser wallet (switched to Elysium testnet), like Base. MockUSDC
 * is a public mint with no value, so a short balance is topped up by minting
 * the difference first. Admission via the solver elysium-relay approve.
 */
export async function depositElysium(
  w: AppWallet, amount: bigint, report: Reporter, entry?: Account,
): Promise<{ id: bigint; hash: Hex; approvedHash?: string; from: Hex }> {
  const over = capProblem(2, amount);
  if (over) throw new OpError(over.replace("on testnet", "on Elysium testnet"));
  const client = w.client;
  report("check", "active");
  const f: Funder = entry ? { kind: "entry", account: entry } : await connectInjectedElysium();
  const from = funderAddress(f);
  const bal = await publicElysiumBalances(client, from);
  const gasPrice = await client.getGasPrice().catch(() => 0n);
  // Shield msg.value is the pool leaf fee (USDC); the funder needs gas + fee.
  const leafFeeWei = await readLeafFeeWei(client, ELYSIUM_POOL);
  const needHype = gasPrice * 900_000n + leafFeeWei;
  if (bal.hype === 0n || (needHype > 0n && bal.hype < needHype)) {
    throw new OpError(
      `That ${entry ? "deposit address" : "wallet"} needs a little Elysium testnet HYPE for gas.`,
      entry
        ? "Batin asks the testnet gas sponsor automatically. If it is out, send a little test HYPE to the same address and the MockUSDC moves on its own."
        : "Get free test HYPE from the Elysium faucet, then come back. The sponsor pays gas for private sends and claims, but a deposit is submitted by your own wallet.",
    );
  }
  report("check", "done");
  report("sync", "active");
  await w.sync();
  report("sync", "done");
  report("prove", "active");
  const tx = await w.shield(2n, amount);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  const sendEly = async (req: any): Promise<Hex> => {
    try {
      return await send(f, client, req, ELYSIUM_TESTNET);
    } catch (e: any) {
      if (/insufficient funds|exceeds the balance/i.test(String(e?.shortMessage ?? e?.message ?? e))) {
        throw new OpError("Not enough Elysium testnet HYPE to pay for gas.", "Top up that wallet from the Elysium faucet and try again. Nothing was shielded.");
      }
      throw explain(e);
    }
  };
  report("allow", "active");
  if (bal.usdc < amount) {
    const mintAbi = parseAbi(["function mint(address,uint256)"]);
    const mh = await sendEly({ address: ELYSIUM_USDC, abi: mintAbi, functionName: "mint", args: [from, amount - bal.usdc] });
    const mrc = await client.waitForTransactionReceipt({ hash: mh });
    if (mrc.status !== "success") throw new OpError("The MockUSDC mint failed on-chain.");
  }
  const allowance = (await client.readContract({ address: ELYSIUM_USDC, abi: ERC20, functionName: "allowance", args: [from, ELYSIUM_POOL] })) as bigint;
  if (allowance < amount) {
    const h = await sendEly({ address: ELYSIUM_USDC, abi: ERC20, functionName: "approve", args: [ELYSIUM_POOL, amount] });
    const rc = await client.waitForTransactionReceipt({ hash: h });
    if (rc.status !== "success") throw new OpError("The MockUSDC approval failed on-chain.");
  }
  report("allow", "done");
  report("submit", "active");
  const hash = await sendEly({ address: ELYSIUM_POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: shieldValue(2n, amount, leafFeeWei) });
  const rc = await client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new OpError("The deposit transaction reverted on Elysium.", hash);
  const id = depositIdFromLogs(rc.logs, BATIN_POOL_ABI as Abi);
  if (id < 0n) {
    throw new OpError("The deposit landed on Elysium but its id couldn't be read, so approval wasn't requested.", `Deposit transaction ${hash}. Your MockUSDC is pending in the pool, not lost; only the account that deposited can refund it.`);
  }
  report("submit", "done", "pending");
  report("approve", "active", "asking the testnet approval service");
  const approvedHash = await requestElysiumApproval(id, tx.commitments);
  for (let i = 0; i < 60; i++) {
    const d = (await client.readContract({ address: ELYSIUM_POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] })) as any;
    const state = Number(Array.isArray(d) ? d[3] : d.state);
    if (state === 2) break;
    if (state === 3) throw new OpError("This deposit was refunded instead.");
    if (i === 59) {
      throw new OpError("Approval is taking longer than usual.", `Your deposit (#${id}) is safe and pending on Elysium. It becomes spendable once approved; only the account that deposited can refund it meanwhile.`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  report("approve", "done");
  report("final", "active");
  await w.sync();
  report("final", "done");
  return { id, hash, approvedHash, from };
}

/** Asks the solver (Elysium ASP poster) to admit a pending Elysium deposit. Idempotent. */
export async function requestElysiumApproval(id: bigint, commitments: readonly bigint[]): Promise<string | undefined> {
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  let last = "The approval service couldn't be reached.";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2000 * attempt));
    const r = await fetch("/api/solver/elysium-relay/approve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id.toString(), commitments: commitments.map(h32) }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j?.alreadyApproved === true) return typeof j.hash === "string" ? j.hash : undefined;
    if (r?.ok && typeof j.hash === "string") return j.hash;
    last = solverErrorText(j, last);
    if (r && r.status < 500) break;
  }
  throw new OpError(last, `Your deposit (#${id}) is safe and pending on Elysium. Approval can be asked again later; only the account that deposited can refund it meanwhile.`);
}

/**
 * Shield MockUSDC into the private BNB balance. Self-submitted from the
 * user's browser wallet (switched to BNB testnet), like Base. MockUSDC
 * is a public mint with no value, so a short balance is topped up by minting
 * the difference first. Admission via the solver bnb-relay approve.
 */
export async function depositBnb(
  w: AppWallet, amount: bigint, report: Reporter, entry?: Account,
): Promise<{ id: bigint; hash: Hex; approvedHash?: string; from: Hex }> {
  const over = capProblem(2, amount);
  if (over) throw new OpError(over.replace("on testnet", "on BNB testnet"));
  const client = w.client;
  report("check", "active");
  const f: Funder = entry ? { kind: "entry", account: entry } : await connectInjectedBnb();
  const from = funderAddress(f);
  const bal = await publicBnbBalances(client, from);
  const gasPrice = await client.getGasPrice().catch(() => 0n);
  // Shield msg.value is the pool leaf fee (USDC); the funder needs gas + fee.
  const leafFeeWei = await readLeafFeeWei(client, BNB_POOL);
  const needBnb = gasPrice * 900_000n + leafFeeWei;
  if (bal.bnb === 0n || (needBnb > 0n && bal.bnb < needBnb)) {
    throw new OpError(
      `That ${entry ? "deposit address" : "wallet"} needs a little BNB testnet tBNB for gas.`,
      entry
        ? "Batin asks the testnet gas sponsor automatically. If it is out, send a little test tBNB to the same address and the MockUSDC moves on its own."
        : "Get free test tBNB from the BNB faucet, then come back. The sponsor pays gas for private sends and claims, but a deposit is submitted by your own wallet.",
    );
  }
  report("check", "done");
  report("sync", "active");
  await w.sync();
  report("sync", "done");
  report("prove", "active");
  const tx = await w.shield(2n, amount);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  const sendBnb = async (req: any): Promise<Hex> => {
    try {
      return await send(f, client, req, BNB_TESTNET);
    } catch (e: any) {
      if (/insufficient funds|exceeds the balance/i.test(String(e?.shortMessage ?? e?.message ?? e))) {
        throw new OpError("Not enough BNB testnet tBNB to pay for gas.", "Top up that wallet from the BNB faucet and try again. Nothing was shielded.");
      }
      throw explain(e);
    }
  };
  report("allow", "active");
  if (bal.usdc < amount) {
    const mintAbi = parseAbi(["function mint(address,uint256)"]);
    const mh = await sendBnb({ address: BNB_USDC, abi: mintAbi, functionName: "mint", args: [from, amount - bal.usdc] });
    const mrc = await client.waitForTransactionReceipt({ hash: mh });
    if (mrc.status !== "success") throw new OpError("The MockUSDC mint failed on-chain.");
  }
  const allowance = (await client.readContract({ address: BNB_USDC, abi: ERC20, functionName: "allowance", args: [from, BNB_POOL] })) as bigint;
  if (allowance < amount) {
    const h = await sendBnb({ address: BNB_USDC, abi: ERC20, functionName: "approve", args: [BNB_POOL, amount] });
    const rc = await client.waitForTransactionReceipt({ hash: h });
    if (rc.status !== "success") throw new OpError("The MockUSDC approval failed on-chain.");
  }
  report("allow", "done");
  report("submit", "active");
  const hash = await sendBnb({ address: BNB_POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: shieldValue(2n, amount, leafFeeWei) });
  const rc = await client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new OpError("The deposit transaction reverted on BNB.", hash);
  const id = depositIdFromLogs(rc.logs, BATIN_POOL_ABI as Abi);
  if (id < 0n) {
    throw new OpError("The deposit landed on BNB but its id couldn't be read, so approval wasn't requested.", `Deposit transaction ${hash}. Your MockUSDC is pending in the pool, not lost; only the account that deposited can refund it.`);
  }
  report("submit", "done", "pending");
  report("approve", "active", "asking the testnet approval service");
  const approvedHash = await requestBnbApproval(id, tx.commitments);
  for (let i = 0; i < 60; i++) {
    const d = (await client.readContract({ address: BNB_POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] })) as any;
    const state = Number(Array.isArray(d) ? d[3] : d.state);
    if (state === 2) break;
    if (state === 3) throw new OpError("This deposit was refunded instead.");
    if (i === 59) {
      throw new OpError("Approval is taking longer than usual.", `Your deposit (#${id}) is safe and pending on BNB. It becomes spendable once approved; only the account that deposited can refund it meanwhile.`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  report("approve", "done");
  report("final", "active");
  await w.sync();
  report("final", "done");
  return { id, hash, approvedHash, from };
}

/** Asks the solver (Bnb ASP poster) to admit a pending Bnb deposit. Idempotent. */
export async function requestBnbApproval(id: bigint, commitments: readonly bigint[]): Promise<string | undefined> {
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  let last = "The approval service couldn't be reached.";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2000 * attempt));
    const r = await fetch("/api/solver/bnb-relay/approve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id.toString(), commitments: commitments.map(h32) }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j?.alreadyApproved === true) return typeof j.hash === "string" ? j.hash : undefined;
    if (r?.ok && typeof j.hash === "string") return j.hash;
    last = solverErrorText(j, last);
    if (r && r.status < 500) break;
  }
  throw new OpError(last, `Your deposit (#${id}) is safe and pending on BNB. Approval can be asked again later; only the account that deposited can refund it meanwhile.`);
}


/**
 * Shield public Celo Sepolia USDC into the private Celo balance. Unlike the
 * sponsored operations this is self-submitted: the pool takes the USDC from
 * whoever submits, so the user's browser wallet (switched to Celo Sepolia)
 * approves and shields, and pays its own Celo gas. Admission is then asked
 * of the solver's approval endpoint, and the deposit state is polled until
 * it is spendable. The deposit itself is public on Celo, like any deposit.
 */
export async function depositCelo(
  w: AppWallet, amount: bigint, report: Reporter, entry?: Account,
): Promise<{ id: bigint; hash: Hex; approvedHash?: string; from: Hex }> {
  const over = capProblem(2, amount);
  if (over) throw new OpError(over.replace("on testnet", "on Celo Sepolia testnet"));
  const client = w.client;
  report("check", "active");
  // Entry account (seed-derived deposit address) shields itself — that is
  // the auto-shield path. Without it, connect the browser wallet here (a
  // no-op prompt if already connected) so it is definitely on Celo Sepolia.
  const f: Funder = entry ? { kind: "entry", account: entry } : await connectInjectedCelo();
  const from = funderAddress(f);
  const bal = await publicCeloBalances(client, from);
  if (bal.usdc < amount) {
    throw new OpError(entry
      ? `Your Celo deposit address has ${fmt(bal.usdc, 2)} USDC on Celo Sepolia.`
      : `That wallet has ${fmt(bal.usdc, 2)} USDC on Celo Sepolia.`, "Get testnet USDC from Circle's faucet (Celo Sepolia), then come back. USDC on Sei or another network can't be shielded here.");
  }
  // Approve + shield is roughly 550k gas; budget 800k at the current price.
  const gasPrice = await client.getGasPrice().catch(() => 0n);
  // Shield msg.value is the pool leaf fee (USDC); the funder needs gas + fee.
  const leafFeeWei = await readLeafFeeWei(client, CELO_POOL);
  const needCelo = gasPrice * 800_000n + leafFeeWei;
  if (bal.celo === 0n || (needCelo > 0n && bal.celo < needCelo)) {
    throw new OpError(
      `That ${entry ? "deposit address" : "wallet"} needs a little Celo Sepolia CELO for gas (about ${fmtEth(needCelo)} CELO). It has ${fmtEth(bal.celo)}.`,
      entry
        ? "Batin asks the testnet gas sponsor automatically. If it is out, send a little Celo Sepolia CELO to the same address and the USDC moves on its own."
        : "Get free Celo Sepolia CELO from a testnet faucet, then come back. The sponsor pays gas for private sends and claims, but a deposit is submitted by your own wallet.",
    );
  }
  report("check", "done");

  report("sync", "active");
  await w.sync();
  report("sync", "done");

  report("prove", "active");
  const tx = await w.shield(2n, amount);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);

  const sendCelo = async (req: any): Promise<Hex> => {
    try {
      return await send(f, client, req, CELO_SEPOLIA);
    } catch (e: any) {
      if (/insufficient funds|exceeds the balance/i.test(String(e?.shortMessage ?? e?.message ?? e))) {
        throw new OpError("Not enough Celo Sepolia CELO to pay for gas.", "Top up that wallet from a Celo Sepolia faucet and try again. Nothing was shielded.");
      }
      throw explain(e);
    }
  };

  report("allow", "active");
  const allowance = (await client.readContract({ address: CELO_USDC, abi: ERC20, functionName: "allowance", args: [from, CELO_POOL] })) as bigint;
  if (allowance < amount) {
    const h = await sendCelo({ address: CELO_USDC, abi: ERC20, functionName: "approve", args: [CELO_POOL, amount] });
    const rc = await client.waitForTransactionReceipt({ hash: h });
    if (rc.status !== "success") throw new OpError("The USDC approval failed on Celo.");
  }
  report("allow", "done");

  report("submit", "active");
  const hash = await sendCelo({ address: CELO_POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: shieldValue(2n, amount, leafFeeWei) });
  const rc = await client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new OpError("The deposit transaction reverted on Celo.", hash);
  const id = depositIdFromLogs(rc.logs, BATIN_POOL_ABI as Abi);
  if (id < 0n) {
    throw new OpError("The deposit landed on Celo but its id couldn't be read, so approval wasn't requested.", `Deposit transaction ${hash}. Your USDC is pending in the pool, not lost; only the account that deposited can refund it.`);
  }
  report("submit", "done", "pending");

  report("approve", "active", "asking the testnet approval service");
  const approvedHash = await requestCeloApproval(id, tx.commitments);
  for (let i = 0; i < 60; i++) {
    const d = (await client.readContract({ address: CELO_POOL, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id] })) as any;
    const state = Number(Array.isArray(d) ? d[3] : d.state);
    if (state === 2) break;
    if (state === 3) throw new OpError("This deposit was refunded instead.");
    if (i === 59) {
      throw new OpError("Approval is taking longer than usual.", `Your deposit (#${id}) is safe and pending on Celo. It becomes spendable once approved; only the account that deposited can refund it meanwhile.`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  report("approve", "done");
  report("final", "active");
  await w.sync();
  report("final", "done");
  return { id, hash, approvedHash, from };
}

/** Asks the solver (Celo ASP poster) to admit a pending Celo deposit. Idempotent. */
export async function requestCeloApproval(id: bigint, commitments: readonly bigint[]): Promise<string | undefined> {
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  let last = "The approval service couldn't be reached.";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2000 * attempt));
    const r = await fetch("/api/solver/celo-relay/approve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id.toString(), commitments: commitments.map(h32) }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j?.alreadyApproved === true) return typeof j.hash === "string" ? j.hash : undefined;
    if (r?.ok && typeof j.hash === "string") return j.hash;
    last = solverErrorText(j, last);
    if (r && r.status < 500) break;
  }
  throw new OpError(last, `Your deposit (#${id}) is safe and pending on Celo. Approval can be asked again later; only the account that deposited can refund it meanwhile.`);
}


/** Pending deposits this depositor made on an EVM pool, newest first.
 *  Recovery scan: if the page was killed/tab-switched after the shield tx
 *  landed but before ASP approval, public balance reads 0 and the tracker
 *  would vanish — the deposit is pending in the pool, not lost. Bounded
 *  scan of the most recent ids (testnet pools are small). */
export async function findPendingEvmDeposits(
  client: PublicClient, pool: Hex, depositor: Hex, maxScan = 64,
): Promise<{ id: bigint; amount: bigint }[]> {
  const next = (await client.readContract({
    address: pool, abi: BATIN_POOL_ABI, functionName: "nextDepositId",
  }).catch(() => null)) as bigint | null;
  if (next === null || next === 0n) return [];
  const out: { id: bigint; amount: bigint }[] = [];
  const floor = next > BigInt(maxScan) ? next - BigInt(maxScan) : 0n;
  for (let id = next - 1n; id >= floor; id--) {
    const d = (await client.readContract({
      address: pool, abi: BATIN_POOL_ABI, functionName: "deposits", args: [id],
    }).catch(() => null)) as any;
    if (!d) continue;
    const dep = String(Array.isArray(d) ? d[1] : d.depositor).toLowerCase();
    const state = Number(Array.isArray(d) ? d[3] : d.state);
    if (state === 1 && dep === depositor.toLowerCase()) {
      out.push({ id, amount: BigInt(Array.isArray(d) ? d[4] : d.amount) });
    }
    if (id === 0n) break;
  }
  return out;
}

/** Ask the solver to ASP-approve by deposit id alone (it reads the
 *  commitments from the public DepositPending event). Recovery path. */
export async function requestChainApprovalById(
  chain: "base" | "elysium" | "bnb" | "celo", id: bigint,
): Promise<string | undefined> {
  const prefix = chain === "base" ? "base-relay" : chain === "elysium" ? "elysium-relay" : chain === "celo" ? "celo-relay" : "bnb-relay";
  let last = "The approval service couldn't be reached.";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 2000 * attempt));
    const r = await fetch(`/api/solver/${prefix}/approve`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id.toString() }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j?.alreadyApproved === true) return typeof j.hash === "string" ? j.hash : undefined;
    if (r?.ok && typeof j.hash === "string") return j.hash;
    last = solverErrorText(j, last);
    if (r && r.status < 500) break;
  }
  throw new OpError(last, `Your deposit (#${id}) is safe and pending in the pool. Batin keeps asking for approval; only the account that deposited can refund it meanwhile.`);
}

export async function requestApproval(id: bigint, commitments: readonly bigint[]): Promise<string | undefined> {
  const h32 = (x: bigint) => "0x" + x.toString(16).padStart(64, "0");
  const r = await fetch("/api/asp/v1/approve", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: id.toString(), commitments: commitments.map(h32) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && j.code !== "NotPending") throw new OpError(j.error ?? "The approval service refused the request.", "Your deposit stays pending. You can try again later or refund it.");
  return j.hash;
}

async function submitAndSync(w: AppWallet, tx: ProvedTx, report: Reporter): Promise<Hex> {
  report("submit", "active");
  let hash: Hex;
  try {
    ({ hash } = await relayerSubmitter("/api/relay")(tx));
  } catch (e: any) {
    throw explain(Object.assign(e, { code: e?.code }));
  }
  const rc = await receiptBounded(w, hash, "Sei");
  if (rc.status !== "success") throw new OpError("The transaction reverted on-chain.", hash);
  report("submit", "done");
  report("final", "active");
  await w.sync(rc.blockNumber);
  report("final", "done");
  return hash;
}

export async function payAddress(w: AppWallet, relayer: Hex, asset: AssetId, amount: bigint, to: string, report: Reporter) {
  let dest;
  try { dest = decodeAddress(to.trim()); } catch (e: any) { throw new OpError("That isn't a valid batin1 address.", String(e?.message ?? "")); }
  report("sync", "active");
  await Promise.all([assertSponsorFunded(), w.sync()]);
  report("sync", "done");
  report("prove", "active");
  const tx = await w.payAddress(BigInt(asset), amount, dest, relayer);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  return { hash: await submitAndSync(w, tx, report), proveMs: tx.proveMs };
}

export async function createLink(w: AppWallet, relayer: Hex, asset: AssetId, amount: bigint, report: Reporter) {
  report("sync", "active");
  await Promise.all([assertSponsorFunded(), w.sync()]);
  report("sync", "done");
  report("prove", "active");
  const { url, tx } = await w.createPaymentLink(BigInt(asset), amount, relayer, location.origin);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  const hash = await submitAndSync(w, tx, report);
  return { url, hash, proveMs: tx.proveMs };
}

export function linkUrlFor(n: OwnedNote): string | null { return linkUrlForChain(n, "sei"); }

/** Rebuild a sent link's URL from its scanned note, on whichever pool funded it. */
export function linkUrlForChain(n: OwnedNote, chain: "sei" | "base" | "elysium" | "bnb" | "celo"): string | null {
  if (n.kind !== "link" || !n.linkSecret) return null;
  const cfg = chain === "base" ? { chainId: BASE_NETWORK.chainId, pool: BASE_CONTRACTS.pool }
    : chain === "elysium" ? { chainId: ELYSIUM_NETWORK.chainId, pool: ELYSIUM_CONTRACTS.pool }
    : chain === "bnb" ? { chainId: BNB_NETWORK.chainId, pool: BNB_CONTRACTS.pool }
    : chain === "celo" ? { chainId: CELO_NETWORK.chainId, pool: CELO_CONTRACTS.pool }
    : { chainId: NETWORK.chainId, pool: POOL };
  const l: Link = { chainId: BigInt(cfg.chainId), pool: cfg.pool.toLowerCase(), tokenId: n.note.tokenId, amount: n.note.amount, linkSecret: n.linkSecret };
  return formatLink(l, location.origin);
}

export async function claimLink(w: AppWallet, relayer: Hex, link: Link, report: Reporter) {
  await assertSponsorFunded();
  report("find", "active", "reading the pool");
  w.onSyncProgress = (done, total) => { if (total > 1) report("find", "active", `reading the pool ${done}/${total}`); };
  report("prove", "todo");
  const res = await w.claim(link, async (tx) => {
    report("find", "done");
    report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
    report("submit", "active");
    return relayerSubmitter("/api/relay")(tx);
  }, relayer);
  if (res.status === "claimed") { report("submit", "done"); report("final", "done"); }
  return res;
}

/**
 * Claims a USDC link into the solver's one-time Batin address for a quote,
 * instead of into your own hidden balance. Same proof and sponsor submission
 * as claimLink; the link secret never leaves this device and is never sent
 * to the solver. After this lands, the solver owes the destination payout.
 */
export async function claimLinkForSolver(w: AppWallet, relayer: Hex, link: Link, quote: SolverQuote, report: Reporter) {
  await assertSponsorFunded();
  report("find", "active", "reading the pool");
  w.onSyncProgress = (done, total) => { if (total > 1) report("find", "active", `reading the pool ${done}/${total}`); };
  report("prove", "todo");
  const res = await claimLinkToSolver(w, link, quote, async (tx) => {
    report("find", "done");
    report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
    report("submit", "active");
    return relayerSubmitter("/api/relay")(tx);
  }, relayer);
  if (res.status === "claimed-to-solver") report("submit", "done");
  return res;
}

/**
 * Claims a USDC link into an arbitrary one-time Batin address (the Stellar
 * adapter's solver address), for the claim-privately-on-Stellar flow. Same
 * proof and sponsor submission as claimLinkForSolver; the link secret never
 * leaves this device. Bridge: claimLinkToSolver only reads the quote's
 * amount, expiry and batinAddress, so this builds the smallest quote shape
 * that carries them — replace with a direct SDK claim-to-address call when
 * the SDK exposes one. Only reachable once the Stellar adapter is wired
 * (it needs a real quote first); the stub adapter never gets here.
 */
export async function claimLinkToBatinAddress(
  w: AppWallet, relayer: Hex, link: Link,
  to: { batinAddress: string; expiresAt: string; quoteId: string },
  report: Reporter,
): Promise<{ status: "claimed" | "already-claimed" | "not-found"; hash?: string }> {
  const quote: SolverQuote = {
    id: to.quoteId, status: "quoted", mode: "private-stellar", chainId: 0,
    destinationAddress: to.batinAddress, destinationBatinAddress: null, cctp: null,
    stellar: null, elysium: null, bnb: null, celo: null, payoutAmount7: null, commitment0: null, trustDisclosure: null,
    amount: link.amount, fee: 0n, payoutAmount: link.amount,
    batinAddress: to.batinAddress, expiresAt: to.expiresAt,
    createdAt: new Date().toISOString(), payoutTxHash: null, explorerUrl: null, raw: {},
  };
  const res = await claimLinkForSolver(w, relayer, link, quote, report);
  if (res.status === "claimed-to-solver") return { status: "claimed", hash: res.hash };
  if (res.status === "wrong-network") throw new OpError("This link is for a different pool.");
  return { status: res.status };
}

export async function withdraw(w: AppWallet, relayer: Hex, asset: AssetId, amount: bigint, recipient: Hex, report: Reporter) {
  const problem = evmAddressProblem(recipient, "sei");
  if (problem) throw new OpError(problem);
  const fee = ASSETS[asset].minUnshieldFee;
  report("sync", "active");
  await Promise.all([assertSponsorFunded(), w.sync()]);
  report("sync", "done");
  report("prove", "active");
  const tx = await w.unshield(BigInt(asset), amount, recipient, fee, relayer);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  return { hash: await submitAndSync(w, tx, report), fee, proveMs: tx.proveMs };
}

/**
 * Emergency exit, self-submitted. This is the path that must work when
 * Batin's own services don't: it calls no ASP (approval only gates new
 * deposits), no solver and no relayer/sponsor. The proof is made on this
 * device with fee 0 and relayer = zero address, and the user's own backup
 * (entry) address pays the chain gas and submits it. The contract accepts
 * that on both pool generations (fee != 0 is what requires a relayer).
 *
 * Routing (lib/wallet/exit.ts): on a 12-input pool an exact exit (sweep,
 * or amount == two largest notes) goes to emergencyExit() and inserts no
 * leaves, so it works from a full tree; anything else is transact(). On
 * today's legacy 11-input pools there is no emergencyExit() — the exit is
 * a plain self-submitted unshield, and the screen says so. The proved
 * tx's own routing (poolFunctionName) is checked against the expected
 * route before submission; a mismatch stops instead of guessing.
 *
 * `amount === null` sweeps the two largest notes whole. One exit spends
 * at most two notes; exiting more means repeating. Pending (unapproved)
 * deposits are not notes and cannot exit here — refund is their path.
 */
async function selfExitCore(opts: {
  w: AppWallet; entry: Account; chain: Chain; label: string;
  destChain: "sei" | "base" | "elysium" | "bnb" | "celo"; gasName: string;
  asset: AssetId; amount: bigint | null; recipient: Hex; report: Reporter;
}): Promise<{ hash: Hex; amount: bigint; route: "emergencyExit" | "transact"; proveMs: number }> {
  const { w, entry, label, asset, recipient, report } = opts;
  const problem = evmAddressProblem(recipient, opts.destChain);
  if (problem) throw new OpError(problem);
  report("sync", "active");
  await w.sync();
  report("sync", "done");
  const max = maxSpendable(w.state, asset);
  const amount = exitAmount(opts.amount, max);
  const check = checkExitAmount({
    amount, balance: hiddenBalance(w.state, asset), maxSpendable: max,
    notes: noteCount(w.state, asset), symbol: ASSETS[asset].symbol, chainName: label,
    fmt: (v) => fmt(v, asset),
  });
  if (!check.ok) throw new OpError(check.message);
  // Gas check before proving: a ~13s proof is wasted if the backup address
  // cannot pay to submit it. This is the one thing the exit needs from you.
  const gas = await w.client.getBalance({ address: entry.address as Hex }).catch(() => null);
  if (gas === 0n) {
    throw new OpError(
      `Your backup address has no ${opts.gasName} to pay the exit gas.`,
      `Send a little ${opts.gasName} to ${entry.address} on ${label}, then exit again. Nothing has moved, and no Batin service is needed for this.`,
    );
  }
  const exact = isExactExit(opts.amount, max);
  const route = exitRoute(w.variableOutputs, exact);
  report("prove", "active");
  const tx = route === "emergencyExit"
    ? await w.emergencyExit(BigInt(asset), recipient, 0n, ZERO_ADDRESS)
    : await w.unshield(BigInt(asset), amount, recipient, 0n, ZERO_ADDRESS);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  if (poolFunctionName(tx) !== route) {
    throw new OpError("The exit proof came out in an unexpected shape, so it was not submitted.", "Nothing has moved. Sync and try again.");
  }
  // transact() must carry the pool's leaf fee exactly (0 on today's
  // testnet pools); emergencyExit() must carry none. Read it, never guess.
  const leafFee = route === "transact"
    ? await w.client.readContract({ address: w.pool, abi: BATIN_POOL_ABI, functionName: "leafFeeWei" }).then((v) => v as bigint).catch(() => 0n)
    : 0n;
  report("submit", "active");
  let hash: Hex;
  try {
    hash = await send({ kind: "entry", account: entry }, w.client, {
      address: w.pool, abi: poolAbiFor(tx), functionName: route, args: callArgs(tx) as any, value: leafFee,
    }, opts.chain as typeof ATLANTIC_2);
  } catch (e: any) {
    if (/insufficient funds|exceeds the balance/i.test(String(e?.shortMessage ?? e?.message ?? e))) {
      throw new OpError(
        `Your backup address doesn't have enough ${opts.gasName} for the exit gas.`,
        `Top up ${entry.address} on ${label} and try again. Nothing has moved.`,
      );
    }
    throw explain(e);
  }
  const rc = await receiptBounded(w, hash, label);
  if (rc.status !== "success") throw new OpError(`The exit transaction reverted on ${label}.`, hash);
  report("submit", "done");
  report("final", "active");
  await w.sync(rc.blockNumber);
  report("final", "done");
  return { hash, amount, route, proveMs: tx.proveMs };
}

/** Emergency exit from the Sei pool (USDC or SEI), self-submitted. See selfExitCore. */
export async function emergencyExitSei(w: AppWallet, entry: Account, asset: AssetId, amount: bigint | null, recipient: Hex, report: Reporter) {
  return selfExitCore({ w, entry, chain: ATLANTIC_2, label: "Sei", destChain: "sei", gasName: "testnet SEI", asset, amount, recipient, report });
}

export async function combine(w: AppWallet, relayer: Hex, asset: AssetId, report: Reporter) {
  report("sync", "active");
  await Promise.all([assertSponsorFunded(), w.sync()]);
  report("sync", "done");
  const total = maxSpendable(w.state, asset);
  if (noteCount(w.state, asset) < 3) throw new OpError("Nothing to combine: you have two notes or fewer.");
  report("prove", "active");
  const tx = await w.payAddress(BigInt(asset), total, w.address, relayer);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  return { hash: await submitAndSync(w, tx, report) };
}

export async function refund(w: AppWallet, f: Funder, id: bigint, report: Reporter) {
  report("submit", "active");
  const hash = await send(f, w.client, { address: POOL, abi: BATIN_POOL_ABI, functionName: "refund", args: [id] });
  const rc = await receiptBounded(w, hash, "Sei");
  if (rc.status !== "success") throw new OpError("The refund reverted.", hash);
  report("submit", "done");
  report("final", "active"); await w.sync(rc.blockNumber); report("final", "done");
  return { hash };
}

export { parseLink, ZERO_ADDRESS };
