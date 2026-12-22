"use client";
// Automatic deposits from the funding account. While the wallet is open, the app watches the funding
// account (an ordinary Sei address). When USDC arrives (SEI is gas only), it proves a deposit on this phone, sends
// it from the funding account, asks the testnet approval service, and the money lands in the hidden
// balance. Deposits must come from the depositor's own account (only it can refund), so:
//   USDC : if the account has no SEI for gas, the testnet sponsor sends just enough for one deposit.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { DEPOSIT_CAP } from "@/lib/wallet/caps";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import {
  deposit, depositBase, depositElysium, depositBnb, depositCelo, depositRobinhood, publicBalances, publicBaseBalances,
  publicElysiumBalances, publicBnbBalances, publicCeloBalances, publicRobinhoodBalances, requestDepositGas, explain, fmt,
  findPendingEvmDeposits, requestChainApprovalById, BASE_POOL, ELYSIUM_POOL, BNB_POOL, CELO_POOL, ROBINHOOD_POOL,
  POOL, readLeafFeeWei,
} from "@/lib/wallet/engine";
import { STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, chainAssets, chainAssetSymbol, type AssetId } from "@/lib/config";
import { getStellarAdapter } from "@/lib/wallet/stellar-adapter";

const MIN_USDC = 500_000n;                 // 0.5 USDC (registry autoShieldMin overrides per asset)
const MAX = DEPOSIT_CAP; // pool caps per deposit, where verified
const KEEP_SEI = 10n ** 16n;               // 0.01 SEI left behind so a refund can always pay its gas
const MIN_SEI_DEPOSIT = 5n * 10n ** 16n;   // 0.05 SEI
const SHOW_SMALL_SEI = 4n * 10n ** 16n;    // dust after a deposit stays quiet below this
const CENT = 10n ** 16n;
const POLL_MS = 10_000;
const LOCK = "batin.v1.autolock";
const PREF = "batin.v1.autoshield";
const SUPPRESS = "batin.v1.autoshield-suppressed";
/** Refund suppression: after a refund the money lands back on the deposit
 *  address and auto-shield must NOT immediately re-shield it (loop, deposit
 *  #12). Suppressed per chain+asset up to the refunded amount, until the
 *  user explicitly shields again or the balance drops below it. */
type SuppressMap = Record<string, string>;
const readSuppress = (): SuppressMap => {
  try { return JSON.parse(localStorage.getItem(SUPPRESS) ?? "{}"); } catch { return {}; }
};
const writeSuppress = (m: SuppressMap) => { try { localStorage.setItem(SUPPRESS, JSON.stringify(m)); } catch {} };

/** Tracker persistence: deposit state survives tab switch / reload / page
 *  kill. Restored instantly on mount (banner never silently vanishes),
 *  then the next tick reconciles against chain state. "private" records
 *  expire after 10 minutes; in-flight records never expire silently —
 *  they reconcile to private/stuck/approval on chain truth. */
const TRACKER = "batin.v1.deposit-tracker";
type SavedChain = { status: string; amount?: string; asset?: number; depositId?: string; hash?: string; message?: string; at: number };
const saveTracker = (chains: Record<string, ChainDeposit>) => {
  try {
    const out: Record<string, SavedChain> = {};
    for (const [k, d] of Object.entries(chains)) {
      if (["detected", "gas", "shielding", "approval", "private", "stuck", "paused"].includes(d.status)) {
        out[k] = { status: d.status, amount: d.amount?.toString(), asset: d.asset, depositId: d.depositId, hash: d.hash, message: d.message, at: Date.now() };
      }
    }
    localStorage.setItem(TRACKER, JSON.stringify(out));
  } catch {}
};
const loadTracker = (): Record<string, SavedChain> => {
  try { return JSON.parse(localStorage.getItem(TRACKER) ?? "{}"); } catch { return {}; }
};

export type AutoStage = "received" | "moving" | "private";
export type Auto =
  | { s: "off" }
  | { s: "watching" }
  | { s: "gas"; asset: AssetId; amount: bigint }
  | { s: "moving"; asset: AssetId; amount: bigint; stage: AutoStage; detail: string }
  | { s: "approval"; asset: AssetId; amount: bigint }
  | { s: "private"; asset: AssetId; amount: bigint; hash: Hex }
  | { s: "small"; asset: AssetId; have: bigint; need: bigint }
  | { s: "paused"; asset: AssetId; amount: bigint }
  | { s: "stuck"; message: string; hint?: string };

/** Auto-shield state for the non-Sei deposit addresses (Phase 2). Public
 *  balances are always shown as public — never summed into private totals. */
export type DepositChain = "base" | "elysium" | "stellar" | "bnb" | "celo" | "robinhood";
export interface ChainDeposit {
  address: string | null;
  /** Public token on the deposit address, 6dp (Stellar converted from 7dp). */
  publicUsdc: bigint | null;
  /** Public balance per registry asset id on the deposit address. */
  publicByAsset?: Record<number, bigint | null>;
  /** Asset currently being shielded / tracked, when known. */
  asset?: AssetId;
  /** Public native token (ETH/HYPE/XLM), 18dp EVM / 7dp Stellar. */
  publicNative: bigint | null;
  nativeSym: string;
  status: "watching" | "detected" | "gas" | "shielding" | "approval" | "private" | "small" | "paused" | "stuck" | "off" | "unavailable";
  amount?: bigint;
  depositId?: string;
  detail?: string;
  message?: string;
  hash?: string;
  ready?: boolean; // Stellar account + trustline
}
const emptyChain = (nativeSym: string): ChainDeposit => ({
  address: null, publicUsdc: null, publicNative: null, nativeSym, status: "watching",
});

interface Ctx {
  auto: Auto;
  chains: Record<DepositChain, ChainDeposit>;
  retryChain: (c: DepositChain) => void;
  /** Pause auto-shield up to this amount (refund landed back here). */
  suppressAuto: (chain: string, asset: number, amount: bigint) => void;
  clearSuppress: (chain: string, asset: number) => void;
  pub: { sei: bigint; usdc: bigint; byAsset: Record<number, bigint> } | null;
  enabled: boolean;
  setEnabled: (b: boolean) => void;
  retry: () => void;
  firstDepositDone: boolean;
  /** Pauses automatic deposits while a screen does its own deposit from the funding account. */
  hold: (on: boolean) => void;
  busy: () => boolean;
}
const C = createContext<Ctx | null>(null);
export const useAuto = () => { const c = useContext(C); if (!c) throw new Error("AutoShieldProvider missing"); return c; };

const STEP_TEXT: Record<string, string> = {
  check: "Checking your Sei address", sync: "Checking the pool", prove: "Sealing it on this phone",
  allow: "Letting the pool take the token", submit: "Sending the deposit", approve: "Waiting for the testnet approval service", approval: "Waiting for the testnet approval service", final: "Updating your balance",
};

function takeLock(): boolean {
  try {
    const now = Date.now();
    const t = Number(localStorage.getItem(LOCK) ?? 0);
    if (t > now) return false;
    localStorage.setItem(LOCK, String(now + 4 * 60_000));
    return true;
  } catch { return true; }
}
const dropLock = () => { try { localStorage.removeItem(LOCK); } catch {} };

export function AutoShieldProvider({ children }: { children: React.ReactNode }) {
  const w = useWallet();
  const [auto, setAuto] = useState<Auto>({ s: "watching" });
  const [pub, setPub] = useState<{ sei: bigint; usdc: bigint; byAsset: Record<number, bigint> } | null>(null);
  const [enabled, setEnabledS] = useState(true);
  const [kick, setKick] = useState(0);
  const busy = useRef(false);
  const held = useRef(0);
  const privateAt = useRef(0);
  const fails = useRef(0);
  const nextAt = useRef(0);
  const sponsored = useRef<string | null>(null);
  const wref = useRef(w); wref.current = w;
  const [chains, setChains] = useState<Record<DepositChain, ChainDeposit>>(() => {
    const base: Record<DepositChain, ChainDeposit> = {
      base: emptyChain("ETH"), elysium: emptyChain("HYPE"), stellar: emptyChain("XLM"), bnb: emptyChain("tBNB"), celo: emptyChain("CELO"), robinhood: emptyChain("ETH"),
    };
    if (typeof window !== "undefined") {
      const saved = loadTracker();
      for (const k of Object.keys(base) as DepositChain[]) {
        const s = saved[k];
        if (!s) continue;
        if (s.status === "private" && Date.now() - s.at > 10 * 60_000) continue;
        base[k] = {
          ...base[k],
          status: (s.status === "shielding" || s.status === "detected" ? "approval" : s.status) as ChainDeposit["status"],
          amount: s.amount ? BigInt(s.amount) : undefined,
          asset: (s.asset as AssetId | undefined) ?? 2,
          depositId: s.depositId, hash: s.hash, message: s.message,
          detail: "Resuming. Checking the pool",
        };
      }
    }
    return base;
  });
  useEffect(() => { saveTracker(chains); }, [chains]);
  const chainsRef = useRef(chains); chainsRef.current = chains;
  const chainFails = useRef<Record<DepositChain, number>>({ base: 0, elysium: 0, stellar: 0, bnb: 0, celo: 0, robinhood: 0 });
  const chainNextAt = useRef<Record<DepositChain, number>>({ base: 0, elysium: 0, stellar: 0, bnb: 0, celo: 0, robinhood: 0 });
  const chainGasAsked = useRef<Record<string, string>>({});
  const pendingScanAt = useRef<Record<DepositChain, number>>({ base: 0, elysium: 0, stellar: 0, bnb: 0, celo: 0, robinhood: 0 });
  const setChain = useCallback((c: DepositChain, patch: Partial<ChainDeposit>) => {
    setChains((cur) => ({ ...cur, [c]: { ...cur[c], ...patch } }));
  }, []);

  useEffect(() => { setEnabledS(localStorage.getItem(PREF) !== "0"); }, []);

  const tick = useCallback(async () => {
    const w = wref.current;
    if (busy.current || held.current > 0 || (globalThis as any).__batinOpBusy || w.phase !== "ready" || !w.entry || !w.wallet) return;
    if (document.visibilityState === "hidden") return;
    const from = w.entry.address as Hex;
    let bal: { sei: bigint; usdc: bigint; byAsset: Record<number, bigint> };
    let gp: bigint;
    try { [bal, gp] = await Promise.all([publicBalances(w.client, from), w.client.getGasPrice()]); }
    catch { return; } // RPC hiccup: try again next poll
    setPub(bal);
    // the "now private" note stays for two minutes, then the card goes quiet
    if (privateAt.current && Date.now() - privateAt.current > 120_000) { privateAt.current = 0; setAuto((c) => (c.s === "private" ? { s: "watching" } : c)); }
    if (!enabled) { setAuto({ s: "off" }); return; }
    const sup = readSuppress();
    const supSei = BigInt(sup["sei:1"] ?? "0");
    // First registry token asset at/above its auto-shield floor, in
    // registry order. Suppression is per asset (refund loop guard).
    const tokenHit = chainAssets("sei").filter((x) => x.token && x.autoShieldMin !== undefined)
      .map((x) => ({ x, have: bal.byAsset[x.asset] ?? 0n, sup: BigInt(sup[`sei:${x.asset}`] ?? "0") }))
      .find(({ x, have }) => have >= (x.autoShieldMin ?? MIN_USDC));
    if (tokenHit && tokenHit.sup > 0n && tokenHit.have <= tokenHit.sup) {
      setAuto({ s: "paused", asset: tokenHit.x.asset, amount: tokenHit.have });
      return;
    }
    if (Date.now() < nextAt.current) return;
    if (fails.current >= 3) return; // stopped until the user taps Try again

    const usdcGas = (900_000n * gp * 5n) / 4n;
    const seiGas = (760_000n * gp * 27n) / 20n;
    // Shield also carries the pool leaf fee as msg.value (cached read;
    // the sponsor drip covers gas + fee). A failed read retries next poll.
    let leafFeeWei: bigint;
    try { leafFeeWei = await readLeafFeeWei(w.client, POOL); } catch { return; }
    let asset: AssetId | null = null;
    let amount = 0n;
    let reserve = 0n;
    if (tokenHit) {
      const cap = MAX[tokenHit.x.asset];
      amount = cap !== undefined && tokenHit.have > cap ? cap : tokenHit.have;
      if (bal.sei < usdcGas + leafFeeWei) {
        const key = `${from}:${tokenHit.x.asset}:${tokenHit.have}`;
        if (sponsored.current === key) { setAuto({ s: "gas", asset: tokenHit.x.asset, amount }); return; } // drip sent, waiting for it to show
        busy.current = true;
        setAuto({ s: "gas", asset: tokenHit.x.asset, amount });
        try {
          const r = await fetch("/api/sponsor/v1/gas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: from }) });
          const j = await r.json().catch(() => ({}));
          if (j.code === "Sent" || j.code === "HasGas") { sponsored.current = key; nextAt.current = Date.now() + 2_000; }
          else {
            const need = fmt(usdcGas + leafFeeWei - bal.sei, 1, 3);
            const hint = `Send about ${need} SEI to the same address and the ${tokenHit.x.symbol} moves on its own.`;
            const sym = tokenHit.x.symbol;
            const message = j.code === "SponsorEmpty" ? `Your ${sym} arrived, but the testnet gas sponsor is out of SEI right now.`
              : j.code === "DailyLimit" || j.code === "RateLimited" ? `Your ${sym} arrived, but this account already used today's sponsored gas.`
              : `Your ${sym} arrived, but the gas sponsor didn't answer${j.error ? ` (${j.error})` : ""}.`;
            setAuto({ s: "stuck", message, hint });
            fails.current++; nextAt.current = Date.now() + 120_000 * fails.current;
          }
        } catch {
          setAuto({ s: "stuck", message: "Your USDC arrived, but the gas sponsor couldn't be reached.", hint: "Check your connection. Batin tries again in a minute." });
          nextAt.current = Date.now() + 60_000;
        } finally { busy.current = false; }
        return;
      }
      asset = tokenHit.x.asset; reserve = usdcGas;
    } else {
      // SEI is gas only (stablecoin-first): never auto-shield native SEI.
      setAuto((cur) => {
        if (cur.s === "private" || cur.s === "approval" || cur.s === "stuck") return cur;
        const smallToken = chainAssets("sei").filter((x) => x.token && x.autoShieldMin !== undefined)
          .map((x) => ({ x, have: bal.byAsset[x.asset] ?? 0n })).find(({ have }) => have > 0n);
        if (smallToken) return { s: "small", asset: smallToken.x.asset, have: smallToken.have, need: smallToken.x.autoShieldMin ?? MIN_USDC };
        return { s: "watching" };
      });
      return;
    }

    if (held.current > 0 || !takeLock()) return; // paused, or another tab is moving it
    busy.current = true; (globalThis as any).__batinAutoBusy = true;
    let last = "check";
    setAuto({ s: "moving", asset, amount, stage: "received", detail: STEP_TEXT.check });
    try {
      const r = await deposit(w.wallet, { kind: "entry", account: w.entry }, asset, amount, (id, state) => {
        if (state !== "active") return;
        last = id;
        setAuto({ s: "moving", asset: asset!, amount, stage: id === "check" ? "received" : "moving", detail: STEP_TEXT[id] ?? "" });
      }, { gasReserve: reserve });
      await w.log({ kind: "deposit", asset, amount: amount.toString(), hash: r.hash, note: "automatic, from your funding account" });
      if (r.approvedHash) await w.log({ kind: "approval", asset, amount: amount.toString(), hash: r.approvedHash });
      w.refresh();
      fails.current = 0; sponsored.current = null;
      setAuto({ s: "private", asset, amount, hash: r.hash });
      privateAt.current = Date.now();
      nextAt.current = Date.now() + 3_000;
      publicBalances(w.client, from).then(setPub).catch(() => {});
    } catch (e) {
      const err = explain(e);
      w.refresh();
      if (last === "approve" || last === "final") {
        setAuto({ s: "approval", asset, amount }); // the deposit is in; only the approval is slow
        fails.current = 0;
      } else {
        fails.current++;
        nextAt.current = Date.now() + 60_000 * fails.current;
        setAuto({ s: "stuck", message: `Moving ${fmt(amount, asset)} ${chainAssetSymbol("sei", asset)} didn't finish: ${err.message}`, hint: fails.current >= 3 ? "Batin stopped trying. The money is still on your Sei address. Tap Try again when you're ready." : "The money is still on your Sei address. Batin tries again shortly." });
      }
    } finally { busy.current = false; (globalThis as any).__batinAutoBusy = false; dropLock(); w.resetProve(); }
  }, [enabled]);

  useEffect(() => {
    if (w.phase !== "ready") return;
    tick();
    const t = setInterval(tick, POLL_MS);
    const onVis = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [w.phase, tick, kick]);

  /** Watch Base/Elysium/Stellar deposit addresses; shield public USDC that
   *  arrives, asking the gas sponsor first when the address has no native
   *  token. One shield at a time across all chains (shared busy + tab lock).
   *  Stellar XLM is shown public but never auto-shielded: the account needs
   *  its XLM reserve, and friendbot test XLM would flood the pool — shield
   *  XLM manually in Add. */
  const tickChains = useCallback(async () => {
    const w = wref.current;
    if (busy.current || held.current > 0 || (globalThis as any).__batinOpBusy || w.phase !== "ready" || !w.entry) return;
    if (document.visibilityState === "hidden") return;
    const entry = w.entry;
    const from = entry.address as Hex;

    type Job = {
      chain: DepositChain; amount: bigint; // 6dp except stellar 7dp
      asset: AssetId;
      run: () => Promise<{ hash: string }>; done: () => void; logAmount: string;
    };
    const jobs: Job[] = [];

    const evm = async (chain: "base" | "elysium" | "bnb" | "celo" | "robinhood") => {
      const wallet = chain === "base" ? w.baseWallet : chain === "bnb" ? w.bnbWallet : chain === "celo" ? w.celoWallet : chain === "robinhood" ? w.robinhoodWallet : w.elysiumWallet;
      if (!wallet || (chain === "elysium" && !ELYSIUM_ENABLED) || (chain === "bnb" && !BNB_ENABLED) || (chain === "celo" && !CELO_ENABLED) || (chain === "robinhood" && !ROBINHOOD_ENABLED)) {
        setChain(chain, { status: "unavailable", address: from });
        return;
      }
      let bal: { eth?: bigint; hype?: bigint; bnb?: bigint; celo?: bigint; usdc?: bigint; mockUsdg?: bigint; byAsset: Record<number, bigint> };
      let gp = 0n;
      try {
        bal = chain === "base"
          ? await publicBaseBalances(wallet.client, from)
          : chain === "bnb"
            ? await publicBnbBalances(wallet.client, from)
            : chain === "celo"
              ? await publicCeloBalances(wallet.client, from)
              : chain === "robinhood"
                ? await publicRobinhoodBalances(wallet.client, from)
                : await publicElysiumBalances(wallet.client, from);
        gp = await wallet.client.getGasPrice().catch(() => 0n);
      } catch { return; }
      const native = (bal.eth ?? bal.hype ?? bal.bnb ?? bal.celo) ?? 0n;
      const basePatch: Partial<ChainDeposit> = { address: from, publicUsdc: bal.usdc ?? bal.byAsset[2] ?? 0n, publicByAsset: bal.byAsset, publicNative: native };
      if (!enabled) { setChain(chain, { ...basePatch, status: "off" }); return; }
      // First registry token asset at/above its auto-shield floor.
      const hit = chainAssets(chain).filter((x) => x.token && x.autoShieldMin !== undefined)
        .map((x) => ({ x, have: bal.byAsset[x.asset] ?? 0n, sup: BigInt(readSuppress()[`${chain}:${x.asset}`] ?? "0") }))
        .find(({ x, have }) => have >= (x.autoShieldMin ?? MIN_USDC));
      if (hit && hit.sup > 0n && hit.have <= hit.sup) {
        setChain(chain, { ...basePatch, status: "paused", amount: hit.have, asset: hit.x.asset });
        return;
      }
      // Recovery: a shield that landed in the pool but whose approval was
      // interrupted (tab switch / page kill / solver gap) leaves public
      // balance 0 and a PENDING deposit. Find it, show it, finish approval.
      if (chain !== "robinhood" && Date.now() - pendingScanAt.current[chain] > 45_000 && Date.now() >= chainNextAt.current[chain]) {
        pendingScanAt.current[chain] = Date.now();
        const pool = chain === "base" ? BASE_POOL : chain === "bnb" ? BNB_POOL : chain === "celo" ? CELO_POOL : ELYSIUM_POOL;
        const pending = await findPendingEvmDeposits(wallet.client, pool, from).catch(() => []);
        if (pending.length) {
          const p = pending[0];
          setChain(chain, { ...basePatch, status: "approval", amount: p.amount, asset: p.asset, depositId: p.id.toString(),
            detail: "In the pool. Finishing approval, safe" });
          jobs.push({
            chain, amount: p.amount, asset: p.asset, logAmount: p.amount.toString(),
            run: async () => {
              const hash = await requestChainApprovalById(chain, p.id);
              return { hash: hash ?? "" };
            },
            done: () => (chain === "base" ? w.refreshBase() : chain === "bnb" ? w.refreshBnb() : chain === "celo" ? w.refreshCelo() : w.refreshElysium()),
          });
          return;
        }
      }
      if (!hit) {
        const small = chainAssets(chain).filter((x) => x.token)
          .map((x) => ({ x, have: bal.byAsset[x.asset] ?? 0n })).find(({ have }) => have > 0n);
        setChain(chain, { ...basePatch, status: small ? "small" : "watching", asset: small?.x.asset, amount: small?.have, depositId: undefined });
        return;
      }
      const cap = MAX[hit.x.asset];
      const amount = cap !== undefined && hit.have > cap ? cap : hit.have;
      // Shield msg.value is the pool leaf fee; the gas sponsor drip covers
      // gas + fee, so gate on both or auto-shield would loop stuck.
      const pool = chain === "base" ? BASE_POOL : chain === "bnb" ? BNB_POOL : chain === "celo" ? CELO_POOL : chain === "robinhood" ? ROBINHOOD_POOL : ELYSIUM_POOL;
      const leafFeeWei = await readLeafFeeWei(wallet.client, pool).catch(() => null);
      if (leafFeeWei === null) return;
      const needGas = gp * 900_000n + leafFeeWei;
      if (native < needGas) {
        const key = `${chain}:${from}:${hit.x.asset}:${hit.have}`;
        if (chainGasAsked.current[chain] === key) {
          setChain(chain, { ...basePatch, status: "gas", amount, asset: hit.x.asset });
          return;
        }
        if (Date.now() < chainNextAt.current[chain] || chainFails.current[chain] >= 3) {
          setChain(chain, { ...basePatch, status: chainFails.current[chain] >= 3 ? "stuck" : "gas", amount, asset: hit.x.asset,
            message: chainFails.current[chain] >= 3 ? `Gas sponsor didn't come through. Your ${hit.x.symbol} is still public on the deposit address. Tap Try again, or send a little testnet gas to the same address.` : undefined });
          return;
        }
        busy.current = true;
        setChain(chain, { ...basePatch, status: "gas", amount, asset: hit.x.asset });
        try {
          await requestDepositGas(chain, from);
          chainGasAsked.current[chain] = key;
          chainNextAt.current[chain] = Date.now() + 3_000;
        } catch (e) {
          chainFails.current[chain]++;
          chainNextAt.current[chain] = Date.now() + 60_000 * chainFails.current[chain];
          setChain(chain, { ...basePatch, status: "stuck", amount, asset: hit.x.asset, message: explain(e).message });
        } finally { busy.current = false; }
        return;
      }
      setChain(chain, { ...basePatch, status: "detected", amount, asset: hit.x.asset });
      jobs.push({
        chain, amount, asset: hit.x.asset, logAmount: amount.toString(),
        run: () => {
          const report = (id: string, state: string) => {
            if (state === "active") setChain(chain, { status: "shielding", detail: STEP_TEXT[id] ?? "Shielding into your private balance" });
          };
          return chain === "base" ? depositBase(wallet, amount, report, entry, hit.x.asset) : chain === "bnb" ? depositBnb(wallet, amount, report, entry, hit.x.asset) : chain === "celo" ? depositCelo(wallet, amount, report, entry, hit.x.asset) : chain === "robinhood" ? depositRobinhood(wallet, amount, report, entry, hit.x.asset) : depositElysium(wallet, amount, report, entry, hit.x.asset);
        },
        done: () => (chain === "base" ? w.refreshBase() : chain === "bnb" ? w.refreshBnb() : chain === "celo" ? w.refreshCelo() : chain === "robinhood" ? w.refreshRobinhood() : w.refreshElysium()),
      });
    };

    const stellar = async () => {
      if (!STELLAR_ENABLED || !w.address) { setChain("stellar", { status: "unavailable" }); return; }
      let acct;
      try {
        acct = await getStellarAdapter().prepareDepositAccount({ batinAddress: w.address });
      } catch (e) {
        setChain("stellar", { status: "stuck", message: `Stellar deposit setup didn't finish: ${explain(e).message} Don't send funds yet.` });
        return;
      }
      const ready = acct.exists && acct.usdcTrustline;
      const patch: Partial<ChainDeposit> = {
        address: acct.address, publicUsdc: acct.usdc / 10n,
        publicByAsset: { 2: acct.usdc / 10n, 1: acct.xlm / 10n },
        publicNative: acct.xlm, ready,
      };
      if (!ready) { setChain("stellar", { ...patch, status: "stuck", message: "Stellar account or USDC trustline not ready yet. Don't send funds yet. Tap Try again." }); return; }
      if (!enabled) { setChain("stellar", { ...patch, status: "off" }); return; }
      const supStellar = BigInt(readSuppress()["stellar:2"] ?? "0");
      if (supStellar > 0n && acct.usdc > 0n && acct.usdc <= supStellar * 10n) {
        setChain("stellar", { ...patch, status: "paused", amount: acct.usdc / 10n });
        return;
      }
      const min7 = MIN_USDC * 10n;
      if (acct.usdc < min7) {
        setChain("stellar", { ...patch, status: acct.usdc > 0n ? "small" : "watching" });
        return;
      }
      const cap7 = (MAX[2] ?? 500_000_000n) * 10n;
      const amount = acct.usdc > cap7 ? cap7 : acct.usdc;
      setChain("stellar", { ...patch, status: "detected", amount: amount / 10n, asset: 2 });
      jobs.push({
        chain: "stellar", amount, asset: 2, logAmount: (amount / 10n).toString(),
        run: () => getStellarAdapter().shieldFromDeposit({ ctx: { batinAddress: w.address! }, asset: "USDC", amount,
          report: (id: string, state: string) => { if (state === "active") setChain("stellar", { status: "shielding", detail: STEP_TEXT[id] ?? "Shielding into your private balance" }); } }),
        done: () => w.refreshStellar(),
      });
    };

    await evm("base");
    if (!busy.current) await evm("elysium");
    if (!busy.current) await evm("bnb");
    if (!busy.current) await evm("celo");
    if (!busy.current) await evm("robinhood");
    if (!busy.current) await stellar();
    const job = jobs.find((j) => Date.now() >= chainNextAt.current[j.chain]
      && (chainFails.current[j.chain] < 3 || chainsRef.current[j.chain].status === "approval"));
    if (!job || busy.current || held.current > 0 || !takeLock()) return;
    busy.current = true; (globalThis as any).__batinAutoBusy = true;
    setChain(job.chain, (chainsRef.current[job.chain].status === "approval")
      ? { status: "approval", detail: "In the pool. Finishing approval, safe" }
      : { status: "shielding", detail: "Shielding into your private balance" });
    try {
      const r = await job.run();
      await w.log({ kind: "deposit", asset: job.asset, amount: job.logAmount, hash: r.hash, note: "automatic, from your deposit address", chain: job.chain });
      job.done();
      chainFails.current[job.chain] = 0;
      delete chainGasAsked.current[job.chain];
      chainNextAt.current[job.chain] = Date.now() + 5_000;
      setChain(job.chain, { status: "private", hash: r.hash, asset: job.asset, publicUsdc: job.asset === 2 ? 0n : chainsRef.current[job.chain].publicUsdc, publicByAsset: { ...chainsRef.current[job.chain].publicByAsset, [job.asset]: 0n }, message: undefined, detail: undefined });
    } catch (e) {
      chainFails.current[job.chain]++;
      chainNextAt.current[job.chain] = Date.now() + 60_000 * Math.min(chainFails.current[job.chain], 3);
      pendingScanAt.current[job.chain] = 0;
      job.done();
      const wasApproval = chainsRef.current[job.chain].status === "approval";
      setChain(job.chain, wasApproval ? {
        // Never vanish, never call it lost: it is pending in the pool and
        // approval is retried automatically on return / next tick.
        status: "approval",
        detail: "In the pool, waiting for approval. Safe. Batin keeps asking.",
        message: explain(e).message,
      } : {
        status: "stuck",
        message: `Shielding didn't finish: ${explain(e).message} The money is still public on your deposit address, not lost.${chainFails.current[job.chain] >= 3 ? " Batin stopped trying. Tap Try again when you're ready." : " Batin tries again shortly."}`,
      });
    } finally { busy.current = false; (globalThis as any).__batinAutoBusy = false; dropLock(); w.resetProve(); }
  }, [enabled, setChain]);

  useEffect(() => {
    if (w.phase !== "ready") return;
    const t = setInterval(tickChains, 15_000);
    const first = setTimeout(tickChains, 2_000);
    // Tab switch / app switch / bfcache restore: reconcile immediately on
    // return instead of waiting for a throttled interval. Pending scan
    // throttle resets so an interrupted approval resumes at once.
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      pendingScanAt.current = { base: 0, elysium: 0, stellar: 0, bnb: 0, celo: 0, robinhood: 0 };
      void tickChains();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      clearInterval(t); clearTimeout(first);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [w.phase, tickChains, kick]);

  const firstDepositDone = w.activity.some((a) => a.kind === "deposit") || Object.values(w.state?.balances ?? {}).some((b) => (b as bigint) > 0n);
  const ctx: Ctx = {
    auto, chains, pub, enabled, firstDepositDone,
    suppressAuto: (chain, asset, amount) => {
      const m = readSuppress(); m[`${chain}:${asset}`] = amount.toString(); writeSuppress(m);
    },
    clearSuppress: (chain, asset) => {
      const m = readSuppress(); delete m[`${chain}:${asset}`]; writeSuppress(m);
    },
    retryChain: (c) => {
      const m = readSuppress();
      for (const x of chainAssets(c)) delete m[`${c}:${x.asset}`];
      writeSuppress(m);
      chainFails.current[c] = 0; chainNextAt.current[c] = 0;
      delete chainGasAsked.current[c];
      setChain(c, { status: "watching", message: undefined });
      setKick((k) => k + 1);
    },
    hold: (on) => { held.current = Math.max(0, held.current + (on ? 1 : -1)); if (!on) setKick((k) => k + 1); },
    busy: () => busy.current,
    setEnabled: (b) => { setEnabledS(b); localStorage.setItem(PREF, b ? "1" : "0"); if (b) { fails.current = 0; nextAt.current = 0; setAuto({ s: "watching" }); } },
    retry: () => { writeSuppress({}); fails.current = 0; nextAt.current = 0; sponsored.current = null; setAuto({ s: "watching" }); setKick((k) => k + 1); },
  };
  return <C.Provider value={ctx}>{children}</C.Provider>;
}
