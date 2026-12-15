// The app's wallet engine: an SDK BatinWallet with cached incremental sync, plus the multi-step
// operations the screens run (deposit, pay, link, claim, withdraw, refund, combine), each reporting steps.
import {
  createPublicClient, createWalletClient, http, custom, parseAbi, formatUnits, decodeEventLog,
  type PublicClient, type Hex, type Account, type WalletClient,
} from "viem";
import {
  BatinWallet, ATLANTIC_2, BASE_SEPOLIA, BATIN_POOL_ABI, callArgs, scanEvents, deriveKeys, encodeAddress, decodeAddress,
  relayerSubmitter, provedTxToJSON, formatLink, parseLink, ZERO_ADDRESS, claimLinkToSolver,
  type ScanResult, type ProvedTx, type Link, type OwnedNote, type SolverQuote, type AccountKeys,
} from "@batin/sdk";
import { syncPoolEvents, type SyncInfo } from "./events";
import { workerProver, type ProveProgress } from "./prover";
import { CONTRACTS, NETWORK, BASE_CONTRACTS, BASE_NETWORK, ASSETS, type AssetId } from "@/lib/config";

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
  async sync(minBlock = 0n): Promise<ScanResult> {
    const { events, info } = await syncPoolEvents(this.client, this.pool, this.fromBlock, minBlock, this.onSyncProgress, this.syncOpts);
    this.info = info;
    this.state = scanEvents(events, this.keys, this.chainId, this.pool);
    return this.state;
  }
}

export function openWallet(seed: Uint8Array, client: PublicClient, onProve?: (p: ProveProgress) => void) {
  const keys = deriveKeys(seed);
  const w = new AppWallet(keys, { client, prover: workerProver(onProve), pool: POOL, chainId: BigInt(NETWORK.chainId), fromBlock: BigInt(CONTRACTS.deployBlock) });
  return { wallet: w, address: encodeAddress({ ownerPub: keys.ownerPub, viewPub: keys.viewPub }) };
}

/**
 * The same keys on the Base Sepolia pool: one seed/passkey, two private
 * balances (Sei + Base), separate anonymity sets. Sync reads Base logs in
 * 200-block chunks (public RPC cap) with no archive.
 */
export function openBaseWallet(keys: AccountKeys, onProve?: (p: ProveProgress) => void): AppWallet {
  const client = createPublicClient({
    chain: BASE_SEPOLIA,
    transport: http(BASE_NETWORK.rpc, { retryCount: 2, timeout: 20_000 }),
  }) as PublicClient;
  const w = new AppWallet(keys, {
    client, prover: workerProver(onProve),
    pool: BASE_CONTRACTS.pool as Hex, chainId: BigInt(BASE_NETWORK.chainId),
    fromBlock: BigInt(BASE_CONTRACTS.deployBlock), allowOtherPool: true, useArchive: false, logChunk: 200n,
  });
  w.syncOpts = { chunk: 200n, archive: false };
  return w;
}

/**
 * Withdraw private Base USDC to a public Base address. The proof is made on
 * this device; submission is sponsored by the Batin solver (it pays the Base
 * gas, fee 0, testnet only) via /api/solver/base-relay — so no Base wallet or
 * ETH is needed. The solver can only submit the exact proved transaction:
 * recipient, amount and fee are bound in the proof. It learns the recipient,
 * amount and timing, like any relayer. Self-submit with your own Base ETH is
 * the future trustless path; not wired in this prototype.
 */
export async function withdrawBase(w: AppWallet, amount: bigint, recipient: Hex, report: Reporter) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(recipient) || /^0x0{40}$/i.test(recipient)) {
    throw new OpError("Enter a Base address that starts with 0x.");
  }
  report("sync", "active"); await w.sync(); report("sync", "done");
  const infoRes = await fetch("/api/solver/base-relay/info", { cache: "no-store" });
  const info = await infoRes.json().catch(() => ({}));
  if (!infoRes.ok || typeof info.relayer !== "string") {
    throw new OpError("The Base withdrawal sponsor is unavailable right now.", "Your private Base balance is safe. Try again shortly.");
  }
  report("prove", "active");
  const tx = await w.unshield(2n, amount, recipient, 0n, info.relayer as Hex);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  report("submit", "active");
  const r = await fetch("/api/solver/base-relay/transact", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(provedTxToJSON(tx)),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || typeof body.hash !== "string") {
    throw new OpError(body?.error?.message ?? body?.error ?? "The Base withdrawal sponsor refused the transaction.", "Nothing left your private Base balance.");
  }
  const rc = await w.client.waitForTransactionReceipt({ hash: body.hash as Hex });
  if (rc.status !== "success") throw new OpError("The Base withdrawal reverted on-chain.", body.hash);
  report("submit", "done");
  report("final", "active"); await w.sync(rc.blockNumber); report("final", "done");
  return { hash: body.hash as Hex, proveMs: tx.proveMs };
}

// ------------------------------------------------------------------ amounts
export function parseAmount(s: string, asset: AssetId): bigint {
  const d = ASSETS[asset].decimals;
  const t = s.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(t) || t === "" || t === ".") throw new OpError("Enter an amount like 1.5");
  const [i, f = ""] = t.split(".");
  if (f.length > d) throw new OpError(`${ASSETS[asset].symbol} has ${d} decimal places at most.`);
  const v = BigInt(i || "0") * 10n ** BigInt(d) + BigInt((f + "0".repeat(d)).slice(0, d) || "0");
  if (v <= 0n) throw new OpError("Enter an amount above zero.");
  return v;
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

export async function connectInjected(): Promise<Funder> {
  const eth = (globalThis as any).ethereum;
  if (!eth) throw new OpError("No browser wallet found on this page.", "Open Batin inside your wallet app's browser, or use the funding account instead.");
  const wallet = createWalletClient({ chain: ATLANTIC_2, transport: custom(eth) });
  const [address] = await wallet.requestAddresses();
  try {
    await wallet.switchChain({ id: NETWORK.chainId });
  } catch (e: any) {
    if (e?.code === 4902 || /Unrecognized chain|not added/i.test(String(e?.message))) {
      await wallet.addChain({ chain: ATLANTIC_2 });
      await wallet.switchChain({ id: NETWORK.chainId });
    } else throw e;
  }
  return { kind: "injected", address, wallet };
}
function funderAddress(f: Funder): Hex { return f.kind === "entry" ? (f.account.address as Hex) : f.address; }
function funderWallet(f: Funder): WalletClient {
  return f.kind === "entry" ? createWalletClient({ account: f.account, chain: ATLANTIC_2, transport: http(NETWORK.rpc) }) : f.wallet;
}
export async function publicBalances(client: PublicClient, a: Hex) {
  const [sei, usdc] = await Promise.all([client.getBalance({ address: a }), client.readContract({ address: USDC, abi: ERC20, functionName: "balanceOf", args: [a] }) as Promise<bigint>]);
  return { sei, usdc };
}

const GAS_BUFFER = 8n * 10n ** 16n; // 0.08 SEI covers approve + shield at testnet gas prices

async function send(f: Funder, client: PublicClient, req: any): Promise<Hex> {
  const w = funderWallet(f);
  const account = f.kind === "entry" ? f.account : f.address;
  const { request } = await client.simulateContract({ ...req, account });
  return w.writeContract({ ...(request as any), account, chain: ATLANTIC_2 });
}

// ------------------------------------------------------------------ operations
export async function deposit(
  w: AppWallet, f: Funder, asset: AssetId, amount: bigint, report: Reporter, opts: { holdForRefundTest?: boolean; gasReserve?: bigint } = {},
): Promise<{ id: bigint; hash: Hex; approvedHash?: string }> {
  const client = w.client;
  const from = funderAddress(f);
  report("check", "active");
  const bal = await publicBalances(client, from);
  const needSei = (asset === 1 ? amount : 0n) + (opts.gasReserve ?? GAS_BUFFER);
  if (bal.sei < needSei) throw new OpError(`The funding account needs about ${fmt(needSei, 1)} SEI (amount plus gas). It has ${fmt(bal.sei, 1)}.`, "Get free testnet SEI from the Sei faucet, then come back.");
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
  const hash = await send(f, client, { address: POOL, abi: BATIN_POOL_ABI, functionName: "shield", args: callArgs(tx) as any, value: asset === 1 ? amount : 0n });
  const rc = await client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new OpError("The deposit transaction reverted.", hash);
  let id = -1n;
  for (const l of rc.logs) {
    try {
      const d = decodeEventLog({ abi: BATIN_POOL_ABI, data: l.data, topics: l.topics }) as any;
      if (d.eventName === "DepositPending") id = d.args.id;
    } catch {}
  }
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
  const rc = await w.client.waitForTransactionReceipt({ hash });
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
  await assertSponsorFunded();
  report("sync", "active"); await w.sync(); report("sync", "done");
  report("prove", "active");
  const tx = await w.payAddress(BigInt(asset), amount, dest, relayer);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  return { hash: await submitAndSync(w, tx, report), proveMs: tx.proveMs };
}

export async function createLink(w: AppWallet, relayer: Hex, asset: AssetId, amount: bigint, report: Reporter) {
  await assertSponsorFunded();
  report("sync", "active"); await w.sync(); report("sync", "done");
  report("prove", "active");
  const { url, tx } = await w.createPaymentLink(BigInt(asset), amount, relayer, location.origin);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  const hash = await submitAndSync(w, tx, report);
  return { url, hash, proveMs: tx.proveMs };
}

export function linkUrlFor(n: OwnedNote): string | null {
  if (n.kind !== "link" || !n.linkSecret) return null;
  const l: Link = { chainId: BigInt(NETWORK.chainId), pool: POOL.toLowerCase(), tokenId: n.note.tokenId, amount: n.note.amount, linkSecret: n.linkSecret };
  return formatLink(l, location.origin);
}

export async function claimLink(w: AppWallet, relayer: Hex, link: Link, report: Reporter) {
  await assertSponsorFunded();
  report("find", "active");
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
  report("find", "active");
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

export async function withdraw(w: AppWallet, relayer: Hex, asset: AssetId, amount: bigint, recipient: Hex, report: Reporter) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(recipient)) throw new OpError("Enter a Sei EVM address that starts with 0x.");
  await assertSponsorFunded();
  const fee = ASSETS[asset].minUnshieldFee;
  report("sync", "active"); await w.sync(); report("sync", "done");
  report("prove", "active");
  const tx = await w.unshield(BigInt(asset), amount, recipient, fee, relayer);
  report("prove", "done", `${(tx.proveMs / 1000).toFixed(1)} s`);
  return { hash: await submitAndSync(w, tx, report), fee, proveMs: tx.proveMs };
}

export async function combine(w: AppWallet, relayer: Hex, asset: AssetId, report: Reporter) {
  await assertSponsorFunded();
  report("sync", "active"); await w.sync(); report("sync", "done");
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
  const rc = await w.client.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new OpError("The refund reverted.", hash);
  report("submit", "done");
  report("final", "active"); await w.sync(rc.blockNumber); report("final", "done");
  return { hash };
}

export { parseLink, ZERO_ADDRESS };
