"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Hex, PublicClient, Account } from "viem";
import type { ScanResult, Tag, NameProof } from "@batin/sdk";
import { clearScanMemo, deriveKeys, signName, signTag, signShieldAuth, signAuth, signHandleRecord, signPhoneRecord, type ShieldAuth } from "@batin/sdk";
import { clearOnLock, clearOnForget, purgeLegacySecrets } from "@/lib/wallet/device-keys";
import { loadVault, saveVault, createVault, unlockWithPasskey, unlockWithPassphrase, importBackup, importCloudBackup, entryAccount, localKey, forgetDevice, setPassphrase as sealWithPassphrase, addPasskey as sealWithPasskey, type StoredVault, type NewWallet } from "@/lib/wallet/vault";
import { uploadCloudBackup, downloadCloudBackup } from "@/lib/wallet/cloud-backup";
import { rememberMine } from "@/lib/wallet/tags";
import { makeClient, openWallet, openBaseWallet, openElysiumWallet, openBnbWallet, openCeloWallet, openRobinhoodWallet, relayerInfo, explain, type AppWallet, type RelayerInfo } from "@/lib/wallet/engine";
import { readActivity, appendActivity, writeActivity, backfillDepositEntries, type Activity } from "@/lib/wallet/activity";
import { syncActivity } from "@/lib/wallet/activity-sync";
import { readLastSeen, writeLastSeen, type LastSeen } from "@/lib/wallet/last-seen";
import { readInflight, readInflightRaw, writeInflight, newInflightId, type Inflight } from "@/lib/wallet/inflight";
import { readAsks, writeAsks, applyMatch, ownNotes, leafHigh, type PaymentAsk, type AmbiguousPayment } from "@/lib/wallet/asks";
import { readPayroll, writePayroll, EMPTY_PAYROLL } from "@/lib/wallet/payroll-store";
import type { PayrollBook } from "@/lib/wallet/payroll";
import { txIndex } from "@/lib/wallet/events";
import { CONTRACTS, NAMES_REGISTRY, NETWORK, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, type AssetId } from "@/lib/config";
import { getStellarAdapter, isStellarNotWired, registerStellarWallet, type StellarBalance } from "@/lib/wallet/stellar-adapter";
import { workerProver, warmProver } from "@/lib/wallet/prover";
import type { ProveProgress } from "@/lib/wallet/prover";
import type { SyncInfo } from "@/lib/wallet/events";

type Phase = "loading" | "none" | "locked" | "ready";
interface Ctx {
  phase: Phase;
  vault: StoredVault | null;
  wallet: AppWallet | null;
  address: string | null;
  entry: Account | null;
  state: ScanResult | null;
  info: SyncInfo | null;
  syncing: boolean;
  syncProgress: { done: number; total: number } | null;
  syncError: string | null;
  relayer: RelayerInfo | null;
  relayerError: string | null;
  activity: Activity[];
  /** Payments that may have left this phone without a confirmed outcome (lib/wallet/inflight). This device only. */
  inflight: Inflight[];
  /** The last fully read private USDC total, shown while chains are read again. Null until one full read. */
  lastSeen: LastSeen | null;
  /** Home calls this once every chain has been read, with the confirmed total in base units. */
  rememberTotal: (total: bigint) => void;
  /** Records a payment the moment money may move. Returns its id. */
  startInflight: (a: Omit<Inflight, "id" | "at" | "phase">) => Promise<string | null>;
  /** Confirmed (the caller logs it to Activity), or the owner checked: the row goes. */
  clearInflight: (id: string) => Promise<void>;
  /** Stopped without an answer: the row stays, marked unknown. */
  markInflightUnknown: (id: string) => Promise<void>;
  asks: PaymentAsk[];
  payroll: PayrollBook;
  /** The personal "pay several people" list. Same shape as payroll, kept apart from it. */
  split: PayrollBook;
  ambiguous: AmbiguousPayment[];
  prove: { label: string; frac: number } | null;
  conceal: boolean;
  setConceal: (b: boolean) => void;
  client: PublicClient;
  create: (how: NewWallet) => Promise<void>;
  setBackupPassphrase: (p: string) => Promise<void>;
  addPasskeyHere: (prf: { rpId: string; credentialId: Uint8Array; prfOutput: Uint8Array }) => Promise<void>;
  isNew: boolean;
  restore: (file: any, passphrase: string) => Promise<void>;
  /** Seal the unlocked seed with this passkey and store the blob server-side. */
  enablePasskeyBackup: (prf: { credentialId: Uint8Array; prfOutput: Uint8Array }) => Promise<void>;
  /** Fresh device: fetch + unseal the cloud backup for the passkey that just signed. */
  restorePasskeyBackup: (prf: { rpId: string; credentialId: Uint8Array; prfOutput: Uint8Array }) => Promise<void>;
  unlockPasskey: () => Promise<void>;
  unlockPassphrase: (p: string) => Promise<void>;
  lock: () => void;
  sync: () => Promise<void>;
  refresh: () => void;
  /** Private Base balance: same seed, second pool (Base Sepolia). Null until unlocked. */
  baseWallet: AppWallet | null;
  baseState: ScanResult | null;
  baseSyncing: boolean;
  baseSyncError: string | null;
  syncBase: () => Promise<void>;
  refreshBase: () => void;
  /** Private Elysium balance: same seed, fourth pool (Elysium testnet, USDC), behind NEXT_PUBLIC_ELYSIUM_ENABLED. Null until unlocked. */
  /** Private Bnb balance: same seed, fourth pool (Bnb testnet, USDC), behind NEXT_PUBLIC_BNB_ENABLED. Null until unlocked. */
  elysiumWallet: AppWallet | null;
  bnbWallet: AppWallet | null;
  /** Private Celo balance: same seed, sixth pool (Celo Sepolia, USDC), behind NEXT_PUBLIC_CELO_ENABLED. Null until unlocked. */
  celoWallet: AppWallet | null;
  robinhoodWallet: AppWallet | null;
  elysiumState: ScanResult | null;
  bnbState: ScanResult | null;
  celoState: ScanResult | null;
  robinhoodState: ScanResult | null;
  elysiumSyncing: boolean;
  bnbSyncing: boolean;
  celoSyncing: boolean;
  robinhoodSyncing: boolean;
  elysiumSyncError: string | null;
  bnbSyncError: string | null;
  celoSyncError: string | null;
  robinhoodSyncError: string | null;
  syncElysium: () => Promise<void>;
  syncBnb: () => Promise<void>;
  syncCelo: () => Promise<void>;
  syncRobinhood: () => Promise<void>;
  refreshElysium: () => void;
  refreshBnb: () => void;
  refreshCelo: () => void;
  refreshRobinhood: () => void;
  /** Private Stellar balance: same seed, third pool (Stellar testnet), behind NEXT_PUBLIC_STELLAR_ENABLED. Null until synced — never a fake zero. */
  stellarBalance: StellarBalance | null;
  stellarSyncing: boolean;
  stellarSyncError: string | null;
  stellarNotWired: boolean;
  syncStellar: () => Promise<void>;
  refreshStellar: () => void;
  log: (a: Omit<Activity, "at">) => Promise<void>;
  savePayroll: (book: PayrollBook) => Promise<void>;
  saveSplit: (book: PayrollBook) => Promise<void>;
  saveAsk: (a: { asset: 0 | AssetId; amount: string; label: string; name?: string; reference?: string; expiry?: number }) => Promise<void>;
  cancelAsk: (id: string) => Promise<void>;
  markBackupSaved: () => void;
  forget: () => void;
  getRelayer: () => Promise<RelayerInfo>;
  resetProve: () => void;
  makeTag: (name: string) => Tag;
  signName: (name: string) => NameProof;
  /** View-key signature authorising a shield-address registry action. */
  signShield: (action: string, slotId?: string) => ShieldAuth;
  /** View-key signature over a payslip body (domain-separated in payroll.ts). */
  signPayslip: (message: string) => string;
  /** View-key signature over a $handle directory record for this wallet. */
  signHandle: (handle: string, displayName: string) => string;
  /** View-key signature over a phone directory record for this wallet. */
  signPhone: (lookupId: string) => string;
}
const C = createContext<Ctx | null>(null);
/** For screen tests that render the UI with stand-in data. */
export const WalletContext = C;
export type WalletCtx = Ctx;
export const useWallet = () => { const c = useContext(C); if (!c) throw new Error("WalletProvider missing"); return c; };

const LOCK_AFTER_HIDDEN_MS = 10 * 60_000;

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const client = useMemo(() => makeClient(), []);
  const [phase, setPhase] = useState<Phase>("loading");
  const [vault, setVault] = useState<StoredVault | null>(null);
  const [wallet, setWallet] = useState<AppWallet | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [entry, setEntry] = useState<Account | null>(null);
  const [state, setState] = useState<ScanResult | null>(null);
  const [info, setInfo] = useState<SyncInfo | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [baseWallet, setBaseWallet] = useState<AppWallet | null>(null);
  const [baseState, setBaseState] = useState<ScanResult | null>(null);
  const [baseSyncing, setBaseSyncing] = useState(false);
  const [baseSyncError, setBaseSyncError] = useState<string | null>(null);
  const baseWalletRef = useRef<AppWallet | null>(null);
  const [elysiumWallet, setElysiumWallet] = useState<AppWallet | null>(null);
  const [bnbWallet, setBnbWallet] = useState<AppWallet | null>(null);
  const [celoWallet, setCeloWallet] = useState<AppWallet | null>(null);
  const [robinhoodWallet, setRobinhoodWallet] = useState<AppWallet | null>(null);
  const [elysiumState, setElysiumState] = useState<ScanResult | null>(null);
  const [bnbState, setBnbState] = useState<ScanResult | null>(null);
  const [celoState, setCeloState] = useState<ScanResult | null>(null);
  const [robinhoodState, setRobinhoodState] = useState<ScanResult | null>(null);
  const [elysiumSyncing, setElysiumSyncing] = useState(false);
  const [bnbSyncing, setBnbSyncing] = useState(false);
  const [celoSyncing, setCeloSyncing] = useState(false);
  const [robinhoodSyncing, setRobinhoodSyncing] = useState(false);
  const [elysiumSyncError, setElysiumSyncError] = useState<string | null>(null);
  const [bnbSyncError, setBnbSyncError] = useState<string | null>(null);
  const [celoSyncError, setCeloSyncError] = useState<string | null>(null);
  const [robinhoodSyncError, setRobinhoodSyncError] = useState<string | null>(null);
  const elysiumWalletRef = useRef<AppWallet | null>(null);
  const bnbWalletRef = useRef<AppWallet | null>(null);
  const celoWalletRef = useRef<AppWallet | null>(null);
  const robinhoodWalletRef = useRef<AppWallet | null>(null);
  const [stellarBalance, setStellarBalance] = useState<StellarBalance | null>(null);
  const [stellarSyncing, setStellarSyncing] = useState(false);
  const [stellarSyncError, setStellarSyncError] = useState<string | null>(null);
  const [stellarNotWired, setStellarNotWired] = useState(false);
  const [relayer, setRelayer] = useState<RelayerInfo | null>(null);
  const [relayerError, setRelayerError] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [inflight, setInflight] = useState<Inflight[]>([]);
  const [lastSeen, setLastSeen] = useState<LastSeen | null>(null);
  const inflightQ = useRef<Promise<unknown>>(Promise.resolve());
  /** One write at a time, each from the latest saved list, so two quick changes can't drop a row. */
  const editInflight = useCallback((f: (all: Inflight[]) => Inflight[]) => {
    const key = lk.current;
    if (!key) return Promise.resolve();
    const run = inflightQ.current.then(async () => {
      const now = await readInflightRaw(key);
      setInflight(await writeInflight(key, f(now)));
    });
    inflightQ.current = run.then(() => {}, () => {});
    return run;
  }, []);
  const [asks, setAsks] = useState<PaymentAsk[]>([]);
  const [payroll, setPayroll] = useState<PayrollBook>(EMPTY_PAYROLL);
  const [split, setSplit] = useState<PayrollBook>(EMPTY_PAYROLL);
  const [ambiguous, setAmbiguous] = useState<AmbiguousPayment[]>([]);
  const [prove, setProve] = useState<{ label: string; frac: number } | null>(null);
  const [conceal, setConcealS] = useState(false);
  const [, setTick] = useState(0);
  const lk = useRef<Uint8Array | null>(null);
  const seedRef = useRef<Uint8Array | null>(null);
  const walletRef = useRef<AppWallet | null>(null);
  const askQ = useRef(Promise.resolve());
  const bookQ = useRef(Promise.resolve());
  /** Highest leaf already scanned when the current sync started. Undefined when no sync is running. */
  const syncFloor = useRef<number | null | undefined>(undefined);
  const [isNew, setIsNew] = useState(false);
  const hiddenAt = useRef<number | null>(null);

  useEffect(() => {
    purgeLegacySecrets();
    const v = loadVault();
    setVault(v);
    setPhase(v ? "locked" : "none");
    setConcealS(localStorage.getItem("batin.v1.conceal") === "1");
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  const onProve = useCallback((p: ProveProgress) => {
    if (p.stage === "load") {
      const f = p.loaded / p.total;
      setProve({ label: `${p.cached ? "Loading" : "Downloading"} ${p.name}`, frac: p.name === "circuit" ? 0.04 * f : 0.04 + 0.22 * f });
    }
    else if (p.stage === "witness") setProve({ label: "Computing witness", frac: 0.3 });
    else setProve({ label: "Proving", frac: 0.3 + 0.7 * p.frac });
  }, []);

  const getRelayer = useCallback(async () => {
    try { const r = await relayerInfo(); setRelayer(r); setRelayerError(null); return r; }
    catch (e) { const m = explain(e).message; setRelayerError(m); throw e; }
  }, []);

  const doSync = useCallback(async (w: AppWallet) => {
    setSyncing(true); setSyncError(null);
    syncFloor.current = leafHigh(w.state ?? null);
    try {
      w.onSyncProgress = (done, total) => setSyncProgress(total > 1 ? { done, total } : null);
      await w.sync();
      setState(w.state ?? null); setInfo(w.info ?? null);
      await settleAsks(w, syncFloor.current);
      await backfillDeposits("sei", w);
    } catch (e) {
      setSyncError(explain(e).message);
    } finally { syncFloor.current = undefined; setSyncing(false); setSyncProgress(null); }
  }, []);

  /** Match saved requests against the latest scan. Serialized so two syncs can't clobber the book. */
  function settleAsks(w: AppWallet, anchorAt?: number | null): Promise<void> {
    const run = askQ.current.then(async () => {
      const key = lk.current;
      if (!key || !w.state) return;
      const activityNow = await readActivity(key);
      const before = await readAsks(key);
      const depositor = seedRef.current ? entryAccount(seedRef.current).address : undefined;
      const { asks: next, ambiguous: amb, newlyPaid } = applyMatch(before, w.state, ownNotes(CONTRACTS.pool, depositor, activityNow), anchorAt);
      if (JSON.stringify(next) !== JSON.stringify(before)) await writeAsks(key, next);
      setAsks(next);
      setAmbiguous(amb);
      if (!newlyPaid.length) return;
      let all = activityNow;
      for (const p of newlyPaid) {
        all = await appendActivity(key, {
          at: new Date().toISOString(), kind: "received", asset: p.asset as 1 | 2 | 3 | 4, amount: p.amount,
          note: p.label ? `request: ${p.label}` : "payment request",
          hash: txIndex(CONTRACTS.pool).get("cm:" + p.paidCommitment),
        });
      }
      setActivity(all);
      if (seedRef.current) syncLog(seedRef.current, all);
    });
    askQ.current = run.then(() => {}, () => {});
    return run;
  }

  /** Best-effort encrypted activity sync: merge with the synced copy, keep the union here. */
  const syncLog = useCallback((seed: Uint8Array, local: Activity[]) => {
    void syncActivity(seed, local).then(async (merged) => {
      if (!merged || seedRef.current !== seed || !lk.current) return;
      if (JSON.stringify(merged) !== JSON.stringify(local)) {
        setActivity(await writeActivity(lk.current, merged));
      }
    }).catch(() => {});
  }, []);

  /** Record chain deposits the feed missed (auto-shield/shield-address
   *  credited while away). Serialized on askQ with other log writes;
   *  encrypted sync carries the backfill to other devices. */
  function backfillDeposits(chain: "sei" | "base" | "elysium" | "bnb" | "celo" | "robinhood", w: AppWallet): Promise<void> {
    const run = askQ.current.then(async () => {
      const key = lk.current;
      if (!key || !w.state) return;
      const now = await readActivity(key);
      const fresh = backfillDepositEntries(now, chain, w.state.deposits);
      if (!fresh.length) return;
      const all = await writeActivity(key, [...fresh.reverse(), ...now]);
      setActivity(all);
      if (seedRef.current) syncLog(seedRef.current, all);
    });
    askQ.current = run.then(() => {}, () => {});
    return run;
  }

  const doSyncBase = useCallback(async (bw: AppWallet) => {
    setBaseSyncing(true); setBaseSyncError(null);
    try {
      await bw.sync();
      setBaseState(bw.state ?? null);
      await backfillDeposits("base", bw);
    } catch (e) {
      // Base sync failing must never break the Sei wallet.
      setBaseSyncError(explain(e).message);
    } finally { setBaseSyncing(false); }
  }, []);

  const doSyncElysium = useCallback(async (ew: AppWallet) => {
    if (!ELYSIUM_ENABLED) return;
    setElysiumSyncing(true); setElysiumSyncError(null);
    try {
      await ew.sync();
      setElysiumState(ew.state ?? null);
      await backfillDeposits("elysium", ew);
    } catch (e) {
      setElysiumSyncError(explain(e).message);
    } finally { setElysiumSyncing(false); }
  }, []);

  const doSyncBnb = useCallback(async (nw: AppWallet) => {
    if (!BNB_ENABLED) return;
    setBnbSyncing(true); setBnbSyncError(null);
    try {
      await nw.sync();
      setBnbState(nw.state ?? null);
      await backfillDeposits("bnb", nw);
    } catch (e) {
      setBnbSyncError(explain(e).message);
    } finally { setBnbSyncing(false); }
  }, []);

  const doSyncCelo = useCallback(async (cw: AppWallet) => {
    if (!CELO_ENABLED) return;
    setCeloSyncing(true); setCeloSyncError(null);
    try {
      await cw.sync();
      setCeloState(cw.state ?? null);
      await backfillDeposits("celo", cw);
    } catch (e) {
      setCeloSyncError(explain(e).message);
    } finally { setCeloSyncing(false); }
  }, []);

  const doSyncRobinhood = useCallback(async (rw: AppWallet) => {
    if (!ROBINHOOD_ENABLED) return;
    setRobinhoodSyncing(true); setRobinhoodSyncError(null);
    try {
      await rw.sync();
      setRobinhoodState(rw.state ?? null);
      await backfillDeposits("robinhood", rw);
    } catch (e) {
      setRobinhoodSyncError(explain(e).message);
    } finally { setRobinhoodSyncing(false); }
  }, []);

  const doSyncStellar = useCallback(async (batinAddress: string) => {
    if (!STELLAR_ENABLED) return;
    setStellarSyncing(true); setStellarSyncError(null);
    try {
      // Bounded: a hung RPC/archive fetch must surface as "couldn't sync"
      // (total settles partial) instead of spinning forever. One retry.
      const attempt = () => Promise.race([
        getStellarAdapter().getBalance({ batinAddress }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Stellar sync timed out")), 25_000)),
      ]);
      setStellarBalance(await attempt().catch(() => attempt()));
      setStellarNotWired(false);
    } catch (e) {
      // Stellar failing must never
      // break the Sei/Base wallet, and must never read as a zero balance.
      setStellarBalance(null);
      setStellarNotWired(isStellarNotWired(e));
      setStellarSyncError(explain(e).message);
    } finally { setStellarSyncing(false); }
  }, []);

  const open = useCallback(async (seed: Uint8Array, v: StoredVault) => {
    const { wallet: w, address: a } = openWallet(seed, client, onProve);
    const bw = openBaseWallet(w.keys, onProve);
    baseWalletRef.current = bw; setBaseWallet(bw); setBaseState(null);
    const ew = openElysiumWallet(w.keys, onProve);
    elysiumWalletRef.current = ew; setElysiumWallet(ew); setElysiumState(null);
    const nw = openBnbWallet(w.keys, onProve);
    bnbWalletRef.current = nw; setBnbWallet(nw); setBnbState(null);
    const cw = openCeloWallet(w.keys, onProve);
    celoWalletRef.current = cw; setCeloWallet(cw); setCeloState(null);
    const rw = openRobinhoodWallet(w.keys, onProve);
    robinhoodWalletRef.current = rw; setRobinhoodWallet(rw); setRobinhoodState(null);
    lk.current = localKey(seed); seedRef.current = seed;
    registerStellarWallet({ keys: w.keys, seed, prover: workerProver(onProve) as never });
    walletRef.current = w;
    setVault(v); setWallet(w); setAddress(a); setEntry(entryAccount(seed));
    // Restore reads in parallel (perf slice 1): these sealed stores are
    // independent; sequential awaits serialised AES-GCM decrypts on open.
    const [localLog, inflightRows, lastSeenRows, askRows, payrollRows, splitRows] = await Promise.all([
      readActivity(lk.current), readInflight(lk.current), readLastSeen(lk.current),
      readAsks(lk.current), readPayroll(lk.current), readPayroll(lk.current, "split"),
    ]);
    setActivity(localLog);
    setInflight(await writeInflight(lk.current, inflightRows));
    setLastSeen(lastSeenRows);
    syncLog(seed, localLog);
    setAsks(askRows);
    setPayroll(payrollRows);
    setSplit(splitRows);
    setPhase("ready");
    getRelayer().catch(() => {});
    // Download + verify the ~18MB circuit artifacts in the background now,
    // so the first link/send/claim doesn't pay for it. Cached after once.
    // Depth-27 first: Base/Robinhood (beta chains) prove at depth 27, but
    // warmup used to load only depth-20 artifacts, so the first Base proof
    // paid download+hash+compile inline. Depth 20 warms after, for legacy pools.
    const warm = () => { warmProver(undefined, 27).then(() => warmProver(undefined, 20)).catch(() => {}); };
    if ("requestIdleCallback" in window) (window as any).requestIdleCallback(warm, { timeout: 4000 });
    else setTimeout(warm, 1500);
    doSync(w);
    doSyncBase(bw);
    doSyncElysium(ew);
    doSyncBnb(nw);
    doSyncCelo(cw);
    doSyncRobinhood(rw);
    doSyncStellar(a);
  }, [client, onProve, doSync, doSyncBase, doSyncElysium, doSyncBnb, doSyncCelo, doSyncRobinhood, doSyncStellar, getRelayer, syncLog]);

  const lock = useCallback(() => {
    clearOnLock();
    setWallet(null); setAddress(null); setEntry(null); setState(null); setActivity([]); setInflight([]); setLastSeen(null); setAsks([]); setPayroll(EMPTY_PAYROLL); setSplit(EMPTY_PAYROLL); setAmbiguous([]);
    setBaseWallet(null); setBaseState(null); setBaseSyncError(null); baseWalletRef.current = null;
    setElysiumWallet(null); setElysiumState(null); setElysiumSyncError(null); elysiumWalletRef.current = null;
    setBnbWallet(null); setBnbState(null); setBnbSyncError(null); bnbWalletRef.current = null;
    setCeloWallet(null); setCeloState(null); setCeloSyncError(null); celoWalletRef.current = null;
    setRobinhoodWallet(null); setRobinhoodState(null); setRobinhoodSyncError(null); robinhoodWalletRef.current = null;
    setStellarBalance(null); setStellarSyncError(null); setStellarNotWired(false);
    registerStellarWallet(null);
    clearScanMemo(); // decrypted plaintexts/link secrets must not outlive lock
    walletRef.current = null; lk.current = null; seedRef.current?.fill(0); seedRef.current = null;
    setPhase(loadVault() ? "locked" : "none");
  }, []);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt.current = Date.now();
      else if (hiddenAt.current && Date.now() - hiddenAt.current > LOCK_AFTER_HIDDEN_MS) { hiddenAt.current = null; lock(); }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [lock]);

  // Balances refresh themselves: shield-address sweeps, claim links and
  // incoming private payments credit the pool while the app just sits open,
  // so sync every chain on a short interval and immediately on return to
  // the tab — never make the user pull-to-refresh to see their money.
  // Skipped while hidden, while another op is proving/sending, or while a
  // sync is already in flight; scans are incremental (decrypt memo), so a
  // quiet tick is cheap.
  const autoSyncBusy = useRef(false);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const addressRef = useRef(address); addressRef.current = address;
  useEffect(() => {
    if (phase !== "ready") return;
    const tick = async () => {
      if (autoSyncBusy.current || document.visibilityState === "hidden") return;
      if ((globalThis as any).__batinOpBusy || (globalThis as any).__batinAutoBusy) return;
      autoSyncBusy.current = true;
      try {
        await Promise.allSettled([
          walletRef.current ? doSync(walletRef.current) : null,
          baseWalletRef.current ? doSyncBase(baseWalletRef.current) : null,
          elysiumWalletRef.current ? doSyncElysium(elysiumWalletRef.current) : null,
          bnbWalletRef.current ? doSyncBnb(bnbWalletRef.current) : null,
          celoWalletRef.current ? doSyncCelo(celoWalletRef.current) : null,
          robinhoodWalletRef.current ? doSyncRobinhood(robinhoodWalletRef.current) : null,
          addressRef.current ? doSyncStellar(addressRef.current) : null,
        ]);
      } finally { autoSyncBusy.current = false; }
    };
    const t = setInterval(() => void tick(), 20_000);
    const resume = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [phase, doSync, doSyncBase, doSyncElysium, doSyncBnb, doSyncCelo, doSyncRobinhood, doSyncStellar]);

  const ctx: Ctx = {
    phase, vault, wallet, address, entry, state, info, syncing, syncProgress, syncError, relayer, relayerError, activity, inflight, lastSeen, asks, payroll, split, ambiguous, prove, conceal, client,
    setConceal: (b) => { setConcealS(b); localStorage.setItem("batin.v1.conceal", b ? "1" : "0"); },
    isNew,
    create: async (how) => {
      const { seed, vault: v } = await createVault(how);
      setIsNew(true);
      // Passkey backup on by default for new passkey wallets; best-effort so a network
      // failure never blocks creating the wallet (Settings can turn it on later).
      if ("prf" in how) {
        try {
          await uploadCloudBackup(seed, how.prf);
          v.passkeyBackupAt = new Date().toISOString();
          delete v.passkeyBackupFailedAt;
        } catch {
          // Never block creation, but record it: home and Settings must say
          // plainly that backup is not on yet, with a retry path.
          v.passkeyBackupFailedAt = new Date().toISOString();
        }
        saveVault(v);
      }
      await open(seed, v);
    },
    setBackupPassphrase: async (p) => { if (!seedRef.current) throw new Error("Unlock the wallet first."); setVault(await sealWithPassphrase(seedRef.current, p)); },
    addPasskeyHere: async (prf) => {
      if (!seedRef.current) throw new Error("Unlock the wallet first.");
      const v = await sealWithPasskey(seedRef.current, prf);
      // Same default as new-wallet creation: adding a passkey must also upload the
      // cloud backup, or Restore-with-passkey later finds nothing for this passkey.
      try {
        await uploadCloudBackup(seedRef.current, prf);
        v.passkeyBackupAt = new Date().toISOString();
        delete v.passkeyBackupFailedAt;
      } catch {
        delete v.passkeyBackupAt;
        v.passkeyBackupFailedAt = new Date().toISOString();
      }
      saveVault(v);
      setVault({ ...v });
    },
    restore: async (file, passphrase) => { const { seed, vault: v } = await importBackup(file, passphrase); await open(seed, v); },
    enablePasskeyBackup: async (prf) => {
      if (!seedRef.current) throw new Error("Unlock the wallet first.");
      try {
        await uploadCloudBackup(seedRef.current, prf);
      } catch (e) {
        const v = loadVault();
        if (v) { v.passkeyBackupFailedAt = new Date().toISOString(); saveVault(v); setVault({ ...v }); }
        throw e;
      }
      const v = loadVault();
      if (v) { v.passkeyBackupAt = new Date().toISOString(); delete v.passkeyBackupFailedAt; saveVault(v); setVault({ ...v }); }
    },
    restorePasskeyBackup: async (prf) => {
      const { seed, blob } = await downloadCloudBackup(prf);
      const { vault: v } = importCloudBackup(seed, blob, prf);
      await open(seed, v);
    },
    unlockPasskey: async () => { const v = loadVault(); if (!v) throw new Error("No wallet on this device."); await open(await unlockWithPasskey(v), v); },
    unlockPassphrase: async (p) => { const v = loadVault(); if (!v) throw new Error("No wallet on this device."); await open(await unlockWithPassphrase(v, p), v); },
    lock,
    sync: async () => { await Promise.all([wallet ? doSync(wallet) : null, baseWalletRef.current ? doSyncBase(baseWalletRef.current) : null, elysiumWalletRef.current ? doSyncElysium(elysiumWalletRef.current) : null, bnbWalletRef.current ? doSyncBnb(bnbWalletRef.current) : null, celoWalletRef.current ? doSyncCelo(celoWalletRef.current) : null, robinhoodWalletRef.current ? doSyncRobinhood(robinhoodWalletRef.current) : null, address ? doSyncStellar(address) : null]); },
    refresh: () => { if (wallet) { setState(wallet.state ?? null); setInfo(wallet.info ?? null); } setTick((t) => t + 1); },
    baseWallet, baseState, baseSyncing, baseSyncError,
    elysiumWallet, elysiumState, elysiumSyncing, elysiumSyncError,
    bnbWallet, bnbState, bnbSyncing, bnbSyncError,
    celoWallet, celoState, celoSyncing, celoSyncError,
    robinhoodWallet, robinhoodState, robinhoodSyncing, robinhoodSyncError,
    syncBase: async () => { if (baseWalletRef.current) await doSyncBase(baseWalletRef.current); },
    refreshBase: () => { if (baseWalletRef.current) setBaseState(baseWalletRef.current.state ?? null); setTick((t) => t + 1); },
    syncElysium: async () => { if (elysiumWalletRef.current) await doSyncElysium(elysiumWalletRef.current); },
    syncBnb: async () => { if (bnbWalletRef.current) await doSyncBnb(bnbWalletRef.current); },
    refreshElysium: () => { if (elysiumWalletRef.current) setElysiumState(elysiumWalletRef.current.state ?? null); setTick((t) => t + 1); },
    refreshBnb: () => { if (bnbWalletRef.current) setBnbState(bnbWalletRef.current.state ?? null); setTick((t) => t + 1); },
    syncCelo: async () => { if (celoWalletRef.current) await doSyncCelo(celoWalletRef.current); },
    refreshCelo: () => { if (celoWalletRef.current) setCeloState(celoWalletRef.current.state ?? null); setTick((t) => t + 1); },
    syncRobinhood: async () => { if (robinhoodWalletRef.current) await doSyncRobinhood(robinhoodWalletRef.current); },
    refreshRobinhood: () => { if (robinhoodWalletRef.current) setRobinhoodState(robinhoodWalletRef.current.state ?? null); setTick((t) => t + 1); },
    stellarBalance, stellarSyncing, stellarSyncError, stellarNotWired,
    syncStellar: async () => { if (address) await doSyncStellar(address); },
    refreshStellar: () => { if (address) void doSyncStellar(address); setTick((t) => t + 1); },
    rememberTotal: (total) => {
      const key = lk.current;
      if (!key) return;
      const v = { total: total.toString(), at: new Date().toISOString() };
      setLastSeen((prev) => (prev?.total === v.total ? prev : v));
      void writeLastSeen(key, v).catch(() => {});
    },
    startInflight: async (a) => {
      if (!lk.current) return null;
      const id = newInflightId();
      await editInflight((all) => [{ ...a, id, at: new Date().toISOString(), phase: "sending" }, ...all]);
      return id;
    },
    clearInflight: (id) => editInflight((all) => all.filter((r) => r.id !== id)),
    markInflightUnknown: (id) => editInflight((all) => all.map((r) => (r.id === id ? { ...r, phase: "unknown" } : r))),
    log: async (a) => {
      if (!lk.current) return;
      const all = await appendActivity(lk.current, { ...a, at: new Date().toISOString() });
      setActivity(all);
      if (seedRef.current) syncLog(seedRef.current, all);
    },
    savePayroll: async (book) => {
      const key = lk.current;
      if (!key) return;
      const run = bookQ.current.then(async () => { await writePayroll(key, book); setPayroll(book); });
      bookQ.current = run.then(() => {}, () => {});
      await run;
    },
    saveSplit: async (book) => {
      const key = lk.current;
      if (!key) return;
      const run = bookQ.current.then(async () => { await writePayroll(key, book, "split"); setSplit(book); });
      bookQ.current = run.then(() => {}, () => {});
      await run;
    },
    saveAsk: async ({ asset, amount, label, name, reference, expiry }) => {
      const key = lk.current;
      if (!key) return;
      let pinned: number | null = null;
      const run = askQ.current.then(async () => {
        const cur = await readAsks(key);
        // Pin the floor now. A sync that finishes after this must not hide a payment that lands above it.
        const during = syncFloor.current;
        pinned = during !== undefined ? during : leafHigh(walletRef.current?.state ?? null);
        const ask: PaymentAsk = { id: crypto.randomUUID(), at: new Date().toISOString(), asset, amount, label, name, reference, expiry, afterLeaf: pinned ?? -1, anchored: pinned !== null };
        const next = [ask, ...cur].slice(0, 100);
        await writeAsks(key, next);
        setAsks(next);
      });
      askQ.current = run.then(() => {}, () => {});
      await run;
      if (walletRef.current?.state) await settleAsks(walletRef.current, pinned);
    },
    cancelAsk: async (id) => {
      const key = lk.current;
      if (!key) return;
      const run = askQ.current.then(async () => {
        const next = (await readAsks(key)).filter((a) => a.id !== id);
        await writeAsks(key, next);
        setAsks(next);
      });
      askQ.current = run.then(() => {}, () => {});
      await run;
      if (walletRef.current?.state) await settleAsks(walletRef.current);
    },
    markBackupSaved: () => { const v = loadVault(); if (!v) return; v.backupSavedAt = new Date().toISOString(); saveVault(v); setVault({ ...v }); },
    forget: () => { clearOnForget(); forgetDevice(); document.documentElement.classList.remove("has-vault"); lock(); setVault(null); setPhase("none"); },
    getRelayer,
    resetProve: () => setProve(null),
    makeTag: (name) => {
      if (!seedRef.current || !address) throw new Error("Unlock the wallet first.");
      const tag = signTag(deriveKeys(seedRef.current).viewKey, name, address);
      rememberMine(tag);
      return tag;
    },
    signName: (name) => {
      if (!seedRef.current || !address) throw new Error("Unlock the wallet first.");
      return signName(deriveKeys(seedRef.current), name, address, { chainId: BigInt(NAMES_REGISTRY.chainId), contract: NAMES_REGISTRY.address, nonce: 0n });
    },
    signShield: (action, slotId = "") => {
      if (!seedRef.current || !address) throw new Error("Unlock the wallet first.");
      return signShieldAuth(deriveKeys(seedRef.current).viewKey, address, action, slotId);
    },
    signPayslip: (message) => {
      if (!seedRef.current || !address) throw new Error("Unlock the wallet first.");
      return signAuth(deriveKeys(seedRef.current).viewKey, "batin-payslip-v1", message);
    },
    signHandle: (handle, displayName) => {
      if (!seedRef.current || !address) throw new Error("Unlock the wallet first.");
      return signHandleRecord(deriveKeys(seedRef.current).viewKey, handle, displayName, address);
    },
    signPhone: (lookupId) => {
      if (!seedRef.current || !address) throw new Error("Unlock the wallet first.");
      return signPhoneRecord(deriveKeys(seedRef.current).viewKey, lookupId, address);
    },
  };
  return <C.Provider value={ctx}>{children}</C.Provider>;
}
export type { Hex };
