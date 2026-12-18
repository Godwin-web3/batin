"use client";
import { useEffect, useMemo, useState } from "react";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import { duePayday } from "@/lib/wallet/payroll";
import { evmAddressProblem, parseDestination } from "@/lib/wallet/address";
import { invoiceLabel, asInvoice, invoiceStatus, dueText } from "@/lib/wallet/invoice";
import Link from "next/link";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AssetSeg, AmountField, ShareCopy, Address, ChainMark, AssetMark, useToast, shareText, short, haptic, TokenLogo, CountUp, Skeleton, Success } from "./ui";
import { IconIn, IconOut, IconSend, IconReceive, IconGear, IconEye, IconConceal, IconSync, IconShare, IconLink, IconMenu, IconTeam, IconChevron, IconShield, IconUndo, IconMerge, IconCheck, IconScan, IconBook, IconLock, IconList } from "./icons";
import { useMenu } from "./Sidebar";
import { Wordmark } from "@/components/Brand";
import { FundingCard, BackupNudge, BackupStatus, BackupFlow, PasskeyBackupFlow } from "./Funding";
import { useAuto } from "./AutoShield";
import { DepositCard, DepositTrackerBanner } from "./Deposit";
import { Records } from "./Records";
import { MerchantRequestCard, RequestList, RequestQr } from "./Merchant";
import { AddPasskeyNotice, AddPasskeyButton } from "./Onboarding";
import {
  fmt, parseAmount, maxSpendable, noteCount, splitBlocks, hiddenBalance, deposit, payAddress, createLink, withdraw, refund, combine, claimLink, requestApproval,
  linkUrlFor, linkUrlForChain, requestBaseApproval, requestElysiumApproval, requestBnbApproval, requestCeloApproval, connectInjected, publicBalances, explain, OpError, withdrawBase, sendBase, createLinkBase, claimBaseLink, combineBase,
  depositBase, connectInjectedBase, publicBaseBalances, type Funder,
  withdrawElysium, sendElysium, createLinkElysium, claimElysiumLink, combineElysium, withdrawBnb, sendBnb, createLinkBnb, claimBnbLink, combineBnb,
  withdrawCelo, sendCelo, createLinkCelo, claimCeloLink, combineCelo,
} from "@/lib/wallet/engine";
import { txIndex, depositCommitments } from "@/lib/wallet/events";
import { ASSETS, NETWORK, CONTRACTS, LEGACY_POOL, txUrl, addr, baseTxUrl, stellarTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, BASE_CONTRACTS, ELYSIUM_CONTRACTS, BNB_CONTRACTS, CELO_CONTRACTS, type AssetId } from "@/lib/config";
import { StellarBalanceCard, StellarSendForm, StellarAddForm } from "./Stellar";
import { getStellarAdapter } from "@/lib/wallet/stellar-adapter";
import { fmtStellar, stellar7ToUsdc6 } from "@/lib/wallet/stellar-adapter";
import { ElysiumBalanceCard, ElysiumAddForm } from "./Elysium";
import { BNBBalanceCard, BNBAddForm } from "./Bnb";
import { CeloBalanceCard, CeloAddForm } from "./Celo";
import type { Activity } from "@/lib/wallet/activity";
import { parseLink, linkCommitment, formatRequest, requestFor, formatTag, merchantRequestFor, formatMerchantRequest, phoneLookupId } from "@batin/sdk";
import { findTag, myListedName, myTagName, rememberListed } from "@/lib/wallet/tags";
import { ownName, readName, resolvePayee } from "@/lib/names";

export type View = "home" | "pay" | "more" | "chain" | "receive" | "add" | "send" | "withdraw" | "activity" | "settings" | "payroll" | "cash" | "pos" | "checkout" | "phone" | "handle" | "merchant";
type Go = (v: View) => void;
/** Which pool a Send/Add screen works on. Base only when a solver is configured; Stellar only when its preview flag is on. */
export type ChainChoice = "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo";
export type GoChain = (v: View, c: ChainChoice) => void;

function ChainSeg({ value, onChange, label, chains = ["sei", "base"] }: { value: ChainChoice; onChange: (c: ChainChoice) => void; label: string; chains?: ChainChoice[] }) {
  const shown = chains.filter((c) => c === "sei" || (c === "base" && !!SOLVER_URL) || (c === "stellar" && STELLAR_ENABLED) || (c === "elysium" && ELYSIUM_ENABLED) || (c === "bnb" && BNB_ENABLED) || (c === "celo" && CELO_ENABLED));
  if (shown.length < 2) return null;
  const name: Record<ChainChoice, string> = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium", bnb: "BNB", celo: "Celo" };
  return (
    <div className="seg" role="group" aria-label={label}>
      {shown.map((c) => (
        <button key={c} type="button" aria-pressed={value === c} onClick={() => onChange(c)}><ChainMark chain={c} size={18} /> {name[c]}</button>
      ))}
    </div>
  );
}

const KIND_LABEL: Record<Activity["kind"], string> = {
  deposit: "Deposit", approval: "Approval", payment: "Private payment", link: "Payment link", claim: "Claimed link",
  withdraw: "Withdrawal", refund: "Refund", combine: "Combined notes", reclaim: "Took back a link", received: "Request paid",
};

function Amount({ v, a }: { v: bigint; a: AssetId }) {
  return <>{fmt(v, a)} <span className="sym">{ASSETS[a].symbol}</span></>;
}

// raw node errors ("Missing or invalid parameters…") mean nothing to a person; say what happened and what to do
function friendlySync(e: string) {
  if (/invalid param|fetch|network|timeout|timed out|429|rate|503|502|ECONN|socket/i.test(e)) return "Couldn't reach the Sei testnet just now. Your money is safe. Try again in a moment.";
  return e;
}

const CHAIN_NAME: Record<ChainChoice, string> = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium", bnb: "BNB", celo: "Celo" };
const chainAvailable = (c: ChainChoice) => c === "sei" || (c === "base" && !!SOLVER_URL) || (c === "stellar" && STELLAR_ENABLED) || (c === "elysium" && ELYSIUM_ENABLED) || (c === "bnb" && BNB_ENABLED) || (c === "celo" && CELO_ENABLED);

/** One global sync across every pool, Elysium included. A chain that fails is named, never silently dropped. */
function SyncLine() {
  const w = useWallet();
  const pools: { c: ChainChoice; busy: boolean; err: string | null; done: boolean }[] = [
    { c: "sei", busy: w.syncing, err: w.syncError, done: !!w.info },
    ...(SOLVER_URL ? [{ c: "base" as ChainChoice, busy: w.baseSyncing, err: w.baseSyncError, done: !!w.baseState }] : []),
    ...(STELLAR_ENABLED ? [{ c: "stellar" as ChainChoice, busy: w.stellarSyncing, err: w.stellarSyncError, done: !!w.stellarBalance }] : []),
    ...(ELYSIUM_ENABLED ? [{ c: "elysium" as ChainChoice, busy: w.elysiumSyncing, err: w.elysiumSyncError, done: !!w.elysiumState }] : []),
    ...(BNB_ENABLED ? [{ c: "bnb" as ChainChoice, busy: w.bnbSyncing, err: w.bnbSyncError, done: !!w.bnbState }] : []),
    ...(CELO_ENABLED ? [{ c: "celo" as ChainChoice, busy: w.celoSyncing, err: w.celoSyncError, done: !!w.celoState }] : []),
  ];
  const busy = pools.some((p) => p.busy);
  const failed = pools.filter((p) => p.err && !p.busy);
  const state = busy ? "busy" : failed.length ? "bad" : pools.every((p) => p.done) ? "ok" : "idle";
  return (
    <div className="syncline" data-s={state} aria-live="polite">
      <span className="sync-dot" aria-hidden="true" />
      <span className="sync-t">
        {busy ? (w.syncProgress ? `Reading your pools · ${Math.round((w.syncProgress.done / Math.max(1, w.syncProgress.total)) * 100)}%` : "Reading your pools…")
          : failed.length ? <>{failed.map((p) => CHAIN_NAME[p.c]).join(" and ")} couldn&apos;t sync. Your money is safe — tap sync to retry.</>
          : pools.every((p) => p.done) ? <>Up to date · private across {pools.length} {pools.length === 1 ? "chain" : "chains"}</> : "Not synced yet"}
      </span>
      <button type="button" className="sync-b" onClick={() => { haptic(); w.sync(); }} disabled={busy} aria-label={busy ? "Syncing" : "Sync all chains"}><IconSync className={busy ? "spin" : undefined} /></button>
    </div>
  );
}

// ------------------------------------------------------------------ home
type AssetRow = { key: string; chain: ChainChoice; title: string; sub: string; amount: string | null; sym: string; zero: boolean; unavailable?: boolean; badge?: string };

export function Home({ go, goChain }: { go: Go; goChain?: GoChain }) {
  const w = useWallet();
  const menu = useMenu();
  const st = w.state;
  const bal = (a: AssetId) => st?.balances[String(a)] ?? 0n;
  const pending = st?.deposits.filter((d) => d.mine && d.state === "pending") ?? [];
  const arrivingUsdc = pending.filter((d) => Number(d.assetId) === 2).reduce((s, d) => s + d.amount, 0n);
  const openLinks = st?.notes.filter((n) => n.kind === "link" && !n.spent) ?? [];
  const auto = useAuto();
  const [toast, say] = useToast();
  const [showEmpty, setShowEmpty] = useState(false);
  const gc: GoChain = goChain ?? ((v) => go(v));

  const seiUsdc = st ? bal(2) : null;
  const baseUsdc = SOLVER_URL ? (w.baseState ? w.baseState.balances["2"] ?? 0n : null) : null;
  const stellarUsdc = STELLAR_ENABLED ? (w.stellarBalance ? stellar7ToUsdc6(w.stellarBalance.usdc) : null) : null;
  const elysiumMock = ELYSIUM_ENABLED ? (w.elysiumState ? w.elysiumState.balances["2"] ?? 0n : null) : null;
  const bnbMock = BNB_ENABLED ? (w.bnbState ? w.bnbState.balances["2"] ?? 0n : null) : null;
  const celoUsdc = CELO_ENABLED ? (w.celoState ? w.celoState.balances["2"] ?? 0n : null) : null;
  // Unified total: real testnet USDC only (Sei/Base/Stellar/Celo). MockUSDC
  // (Elysium/BNB) has no value and is never summed in. With the Celo flag on,
  // the total stays hidden until Celo syncs — no partial sums, like Base.
  const parts = [seiUsdc, ...(SOLVER_URL ? [baseUsdc] : []), ...(STELLAR_ENABLED ? [stellarUsdc] : []), ...(CELO_ENABLED ? [celoUsdc] : [])];
  const totalKnown = parts.every((p) => p !== null);
  const total = parts.reduce<bigint>((s, p) => s + (p ?? 0n), 0n);
  const anyMoney = total > 0n || bal(1) > 0n || (w.stellarBalance?.xlm ?? 0n) > 0n || (elysiumMock ?? 0n) > 0n || (bnbMock ?? 0n) > 0n || (celoUsdc ?? 0n) > 0n;
  const empty = totalKnown && !anyMoney && pending.length === 0;
  const showFund = empty || !["watching", "off"].includes(auto.auto.s);
  const act = (v: View) => () => { haptic(); go(v); };
  // Send/Withdraw open on the chain holding the most USDC, never silently Sei.
  const richest: ChainChoice = ([["sei", seiUsdc], ["base", baseUsdc], ["stellar", stellarUsdc], ["celo", celoUsdc]] as [ChainChoice, bigint | null][])
    .filter(([c, v]) => chainAvailable(c) && v !== null)
    .sort((a, b) => (b[1]! > a[1]! ? 1 : -1))[0]?.[0] ?? "sei";
  const payday = w.payroll.schedule && w.payroll.draft?.trim() ? duePayday(w.payroll.schedule) : null;

  const pubBadge = (c: "base" | "elysium" | "stellar" | "bnb" | "celo") => {
    const d = auto.chains[c];
    if (d.publicUsdc === null || d.publicUsdc === 0n) return undefined;
    const sym = c === "elysium" || c === "bnb" ? "MockUSDC" : "USDC";
    return d.status === "shielding" || d.status === "gas" || d.status === "detected"
      ? `${fmt(d.publicUsdc, 2, 2)} ${sym} public — shielding`
      : `${fmt(d.publicUsdc, 2, 2)} ${sym} public on deposit address`;
  };
  const rows: AssetRow[] = [
    { key: "sei-usdc", chain: "sei", title: "USDC · Sei", sub: arrivingUsdc > 0n ? `${fmt(arrivingUsdc, 2, 2)} USDC arriving — waiting for approval, not spendable yet` : pending.length ? `${pending.length} deposit${pending.length === 1 ? "" : "s"} waiting for approval` : "Private balance", amount: seiUsdc === null ? null : fmt(seiUsdc, 2), sym: "USDC", zero: seiUsdc === 0n, badge: openLinks.length ? `${openLinks.length} unclaimed link${openLinks.length === 1 ? "" : "s"}` : undefined },
    SOLVER_URL
      ? { key: "base", chain: "base" as ChainChoice, title: "USDC · Base", sub: w.baseSyncError ? "Couldn't sync — tap to retry" : "Private balance · Base Sepolia", amount: baseUsdc === null ? null : fmt(baseUsdc, 2), sym: "USDC", zero: baseUsdc === 0n && !pubBadge("base"), badge: pubBadge("base") }
      : { key: "base", chain: "base" as ChainChoice, title: "USDC · Base", sub: "Unavailable in this build — any balance there is not shown, not gone", amount: null, sym: "USDC", zero: false, unavailable: true },
    STELLAR_ENABLED
      ? { key: "stellar", chain: "stellar" as ChainChoice, title: "USDC · Stellar", sub: w.stellarSyncError ? "Couldn't sync — tap to retry" : "Private balance · Stellar testnet", amount: w.stellarBalance ? fmtStellar(w.stellarBalance.usdc) : null, sym: "USDC", zero: w.stellarBalance?.usdc === 0n && !pubBadge("stellar"), badge: pubBadge("stellar") }
      : { key: "stellar", chain: "stellar" as ChainChoice, title: "USDC · Stellar", sub: "Unavailable in this build — any balance there is not shown, not gone", amount: null, sym: "USDC", zero: false, unavailable: true },
    ELYSIUM_ENABLED
      ? { key: "elysium", chain: "elysium" as ChainChoice, title: "MockUSDC · Elysium", sub: w.elysiumSyncError ? "Couldn't sync — tap to retry" : "Test money, no value · not in your total", amount: elysiumMock === null ? null : fmt(elysiumMock, 2), sym: "MockUSDC", zero: elysiumMock === 0n && !pubBadge("elysium"), badge: pubBadge("elysium") }
      : { key: "elysium", chain: "elysium" as ChainChoice, title: "MockUSDC · Elysium", sub: "Unavailable in this build — any balance there is not shown, not gone", amount: null, sym: "MockUSDC", zero: false, unavailable: true },
    BNB_ENABLED
      ? { key: "bnb", chain: "bnb" as ChainChoice, title: "MockUSDC · BNB", sub: w.bnbSyncError ? "Couldn't sync — tap to retry" : "Test money, no value · not in your total", amount: bnbMock === null ? null : fmt(bnbMock, 2), sym: "MockUSDC", zero: bnbMock === 0n && !pubBadge("bnb"), badge: pubBadge("bnb") }
      : { key: "bnb", chain: "bnb" as ChainChoice, title: "MockUSDC · BNB", sub: "Unavailable in this build — any balance there is not shown, not gone", amount: null, sym: "MockUSDC", zero: false, unavailable: true },
    CELO_ENABLED
      ? { key: "celo", chain: "celo" as ChainChoice, title: "USDC · Celo", sub: w.celoSyncError ? "Couldn't sync — tap to retry" : "Private balance · Celo Sepolia", amount: celoUsdc === null ? null : fmt(celoUsdc, 2), sym: "USDC", zero: celoUsdc === 0n && !pubBadge("celo"), badge: pubBadge("celo") }
      : { key: "celo", chain: "celo" as ChainChoice, title: "USDC · Celo", sub: "Unavailable in this build — any balance there is not shown, not gone", amount: null, sym: "USDC", zero: false, unavailable: true },
  ];
  const visibleRows = rows.filter((r) => showEmpty || empty || !r.zero || r.unavailable);
  const hiddenCount = rows.length - visibleRows.length;

  return (
    <>
      <header className="app-top">
        <div className="bar">
          {menu ? <button className="iconbtn menu-only" aria-label="Open menu" aria-haspopup="dialog" onClick={menu} style={{ marginLeft: -12 }}><IconMenu /></button> : null}
          <Wordmark className="wm" />
          <span className="grow" />
          <span className="net">Testnet</span>
          <button className="iconbtn" aria-label="Settings" onClick={() => go("settings")}><IconGear /></button>
        </div>
      </header>
      <div className="app-col"><div className="screen home">
        <h1 className="visually-hidden">Your Batin wallet</h1>
        <div className="home-main">
        <section className="balance vault" aria-label="Unified private balance">
          <div className="vault-head">
            <p className="label">Private balance</p>
            <button type="button" className="vault-eye" aria-label={w.conceal ? "Show balances" : "Hide balances"} aria-pressed={w.conceal} onClick={() => { haptic(); w.setConceal(!w.conceal); }}>{w.conceal ? <IconEye /> : <IconConceal />}</button>
          </div>
          <div className="row lead">
            <TokenLogo a={2} size={36} />
            <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : totalKnown ? <CountUp v={total} a={2} /> : <Skeleton w="9rem" h={34} r={8} />}</span>
            <span className="sym">USDC</span>
          </div>
          <p className="tiny" style={{ color: "var(--vault-muted)", margin: 0 }}>
            {totalKnown ? `Across Sei, Base${STELLAR_ENABLED ? ", Stellar" : ""}${CELO_ENABLED ? " and Celo" : ""}. Elysium and BNB MockUSDC is test money and stays out of this total.` : "Reading every pool before showing a total — no partial sums."}
            {arrivingUsdc > 0n && !w.conceal ? <> <strong>{fmt(arrivingUsdc, 2, 2)} USDC arriving</strong> — deposited, waiting for approval, not in this total yet.</> : null}
          </p>
          <SyncLine />
        </section>
        <div className="home-cta">
          <button className="btn" onClick={act("add")}><IconIn width={18} height={18} /> Add money</button>
          <button className="btn ghost" onClick={() => { haptic(); gc("withdraw", richest); }}><IconOut width={18} height={18} /> Withdraw</button>
        </div>
        <div className="h-sec"><h3>Quick actions</h3></div>
        <nav className="actions" aria-label="Quick actions">
          <button className="action" onClick={act("pay")}><span className="ab"><IconSend /></span>Pay</button>
          <button className="action" onClick={act("receive")}><span className="ab"><IconReceive /></span>Receive</button>
          <button className="action" onClick={act("cash")}><span className="ab"><IconScan /></span>Scan</button>
          <button className="action" onClick={act("receive")}><span className="ab"><IconLink /></span>Request</button>
        </nav>
        <div className="h-sec"><h3>Services</h3></div>
        <nav className="actions services" aria-label="Services">
          <button className="action" onClick={act("more")}><span className="ab"><IconTeam /></span>Business</button>
          <button className="action" onClick={act("cash")}><span className="ab"><IconLink /></span>Cash note</button>
          <button className="action" onClick={act("payroll")}><span className="ab"><IconTeam /></span>Payroll{payday ? " · due" : ""}</button>
          <button className="action" onClick={act("checkout")}><span className="ab"><IconReceive /></span>Checkout</button>
        </nav>
        <DepositTrackerBanner />
        {showFund && empty ? <FundingCard say={say} /> : null}
        <div className="h-sec"><h3>Your money, by chain</h3></div>
        <ul className="asset-rows">
          {visibleRows.map((r) => (
            <li key={r.key}>
              <button type="button" className="asset-row" disabled={r.unavailable} onClick={() => { haptic(); gc("chain", r.chain); }} aria-label={r.unavailable ? `${r.title}, unavailable` : `${r.title}, open chain`}>
                <AssetMark chain={r.chain} sym={r.sym} /><span className="ar-t"><b>{r.title}</b><small>{r.sub}{r.badge ? <> · {r.badge}</> : null}</small></span>
                <span className="ar-v">{r.unavailable ? <span className="pill mute">Unavailable</span> : w.conceal ? <span className="concealed" aria-label="hidden" /> : r.amount === null ? "…" : <>{r.amount} <span className="sym">{r.sym}</span></>}</span>
                {r.unavailable ? null : <IconChevron className="rl-c" />}
              </button>
            </li>
          ))}
        </ul>
        {hiddenCount > 0 ? <button type="button" className="textbtn" onClick={() => setShowEmpty(true)}>Show empty chains ({hiddenCount})</button> : null}
        {showEmpty && !empty ? <button type="button" className="textbtn" onClick={() => setShowEmpty(false)}>Hide empty chains</button> : null}
        <BackupStatus onSettings={() => go("settings")} />
        <BackupNudge say={say} />
        {w.ambiguous.map((a) => (
          <div className="notice" role="status" key={`${a.asset}:${a.amount}`}>
            <p><strong>{a.notes === 1 ? "A payment" : `${a.notes} payments`} of {fmt(BigInt(a.amount), a.asset)} {ASSETS[a.asset].symbol} arrived</strong>, but {a.requests} open requests ask for that amount. Batin will not guess which one. Cancel the request that was not paid, under Receive.</p>
          </div>
        ))}
        <AddPasskeyNotice say={say} />
        {pending.length ? (
          <div className="notice"><p><strong>{pending.length === 1 ? "A deposit is" : `${pending.length} deposits are`} waiting for approval.</strong> It becomes spendable once the approval service admits it. You can refund it any time.</p>
            <div className="row"><button className="btn ghost" onClick={() => go("activity")}>See deposits</button></div></div>
        ) : null}
        {openLinks.length ? (
          <div className="notice"><p><strong>{openLinks.length === 1 ? "One link you sent hasn't" : `${openLinks.length} links you sent haven't`} been claimed.</strong> Whoever holds the link can still claim it, and so can you.</p>
            <div className="row"><button className="btn ghost" onClick={() => go("activity")}>Manage links</button></div></div>
        ) : null}
        </div>
      </div></div>
      {toast}
    </>
  );
}

// ------------------------------------------------------------------ pay (one flow)
/** Pay anyone: $handle, phone, @name, batin1 address, payment link, or scan. Mechanism hidden behind intent. */
export function PayHome({ go, payTo }: { go: Go; payTo: (to: string) => void }) {
  const w = useWallet();
  const [input, setInput] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ name: string; url: string } | null>(null);
  const recent = [...new Map(w.activity.filter((a) => a.to).map((a) => [a.to!, a])).values()].slice(0, 5);

  const lookup = async (path: string, body: unknown) => {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Lookup failed. Check it and try again.");
    return j;
  };
  const submit = async () => {
    const v = input.trim();
    setErr(null); setFound(null);
    if (!v) return setErr("Type a $handle, phone number, @name or Batin address.");
    if (/^https?:\/\//i.test(v)) { location.assign(v); return; }
    if (v.startsWith("$")) {
      setBusy(true);
      try {
        const j = await lookup("/api/handle/v1", { action: "lookup", handle: v.slice(1) });
        const req = merchantRequestFor(j.address, { name: j.displayName, purpose: `Payment to $${j.handle}` });
        setFound({ name: `${j.displayName} ($${j.handle})`, url: formatMerchantRequest(req, location.origin) });
      } catch (e) { setErr(explain(e).message); } finally { setBusy(false); }
      return;
    }
    if (/^\+?[\d\s-]{7,}$/.test(v)) {
      setBusy(true);
      try {
        const id = await phoneLookupId(v);
        const j = await lookup("/api/phone/v1", { action: "lookup", id });
        const req = merchantRequestFor(j.address, { purpose: "Phone payment" });
        setFound({ name: v, url: formatMerchantRequest(req, location.origin) });
      } catch (e) { setErr(explain(e).message); } finally { setBusy(false); }
      return;
    }
    payTo(v);
  };

  return (
    <>
      <Top title="Pay" />
      <div className="app-col"><div className="screen">
        <div className="field">
          <label htmlFor="pay-to">Who are you paying?</label>
          <input id="pay-to" className="input" placeholder="$handle, phone, @name or address" value={input}
            onChange={(e) => { setInput(e.target.value); setFound(null); }} autoCapitalize="off" autoCorrect="off" spellCheck={false}
            onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} />
          <p className="help">Money lands in their private balance. You confirm the name before anything sends.</p>
        </div>
        {err ? <p className="field err" role="alert">{err}</p> : null}
        {found ? (
          <div className="notice"><p>Pay <strong>{found.name}</strong>?</p>
            <p className="tiny">Check this is the right person. The next screen sets the amount and confirms again.</p>
            <button className="btn block" type="button" onClick={() => location.assign(found.url)}>Yes, pay {found.name}</button></div>
        ) : <button className="btn block" type="button" onClick={() => void submit()} disabled={busy}>{busy ? "Looking up…" : "Continue"}</button>}
        <button className="btn ghost block" type="button" onClick={() => go("cash")}><IconScan width={18} height={18} /> Scan QR code</button>
        {recent.length ? (<>
          <div className="h-sec"><h3>Recent people</h3></div>
          <ul className="list">
            {recent.map((a) => (
              <li key={a.to}><button type="button" className="rowlink" onClick={() => payTo(a.to!)}>
                <span className="rl-i">{(a.to!.replace(/^[@$]/, "")[0] ?? "?").toUpperCase()}</span>
                <span className="rl-t"><b>{a.to}</b><small>Pay again privately</small></span><IconChevron className="rl-c" />
              </button></li>
            ))}
          </ul>
        </>) : null}
        <div className="h-sec"><h3>Other ways to pay</h3></div>
        <button type="button" className="rowlink" onClick={() => go("send")}><span className="rl-i"><IconLink /></span><span className="rl-t"><b>Payment link</b><small>For someone without Batin yet. They claim it, wallet created for them.</small></span><IconChevron className="rl-c" /></button>
        <button type="button" className="rowlink" onClick={() => go("cash")}><span className="rl-i"><IconScan /></span><span className="rl-t"><b>Cash note</b><small>Print or show a QR note. Whoever holds it can claim it.</small></span><IconChevron className="rl-c" /></button>
        <button type="button" className="rowlink" onClick={() => go("withdraw")}><span className="rl-i"><IconOut /></span><span className="rl-t"><b>To a public wallet</b><small>Withdraw to an exchange or external address. This part is public.</small></span><IconChevron className="rl-c" /></button>
      </div></div>
    </>
  );
}

// ------------------------------------------------------------------ more
/** Everything that is not daily pay/receive: Business, identity, cash notes, settings. */
export function MoreHome({ go }: { go: Go }) {
  const w = useWallet();
  const row = (v: View, Icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement, title: string, sub: string) => (
    <button type="button" className="rowlink" onClick={() => { haptic(); go(v); }}>
      <span className="rl-i"><Icon /></span>
      <span className="rl-t"><b>{title}</b><small>{sub}</small></span>
      <IconChevron className="rl-c" />
    </button>
  );
  return (
    <>
      <Top title="More" />
      <div className="app-col"><div className="screen">
        <div className="h-sec"><h3>Business</h3></div>
        {row("pos", IconReceive, "Point of sale", "Your phone is the till. Charge by QR, balance stays private.")}
        {row("merchant", IconList, "Merchant dashboard", "Today's sales, pending and paid, receipts, staff view.")}
        {row("checkout", IconLink, "Checkout for apps and shops", "Pay-privately button and hosted checkout with webhooks.")}
        {row("payroll", IconTeam, "Payroll", "Pay a team privately, payslips included. Staff never see each other\u2019s pay.")}
        <div className="h-sec"><h3>Your identity</h3></div>
        {row("handle", IconLink, "Your $handle", "Claim a name people can pay. They confirm your name first.")}
        {row("phone", IconReceive, "Your phone number", "Register once, people pay your number. Number stays hashed.")}
        <div className="h-sec"><h3>Cash</h3></div>
        {row("cash", IconScan, "Cash notes", "Give or receive QR cash. Scan a note, or print one to hand over.")}
        <div className="h-sec"><h3>App</h3></div>
        {row("settings", IconGear, "Backup and settings", "Passkey backup, restore, wallet settings.")}
        <Link href="/docs" className="rowlink"><span className="rl-i"><IconBook /></span><span className="rl-t"><b>Help and docs</b><small>How Batin works, limits, testnet status.</small></span><IconChevron className="rl-c" /></Link>
        <button type="button" className="rowlink" onClick={() => w.lock()}><span className="rl-i"><IconLock /></span><span className="rl-t"><b>Lock</b><small>Lock this wallet on this device.</small></span><IconChevron className="rl-c" /></button>
        <p className="tiny">Testnet only, unaudited. Not for real funds yet.</p>
      </div></div>
    </>
  );
}

// ------------------------------------------------------------------ chain detail
/** One template per chain: private balance, deposit address, and Add/Send/Withdraw routed to this chain. */
export function ChainDetail({ chain, back, go, goChain }: { chain: ChainChoice; back: () => void; go: Go; goChain: GoChain }) {
  const w = useWallet();
  const [toast, say] = useToast();
  const name = CHAIN_NAME[chain];
  const evmAddr = chain !== "stellar" ? w.entry?.address : undefined;
  return (
    <>
      <Top title={`${name} balance`} onBack={back} />
      <div className="app-col"><div className="screen">
        {chain === "sei"
          ? <FundingCard compact say={say} />
          : <DepositCard chain={chain} say={say} compact />}
        <nav className="actions" aria-label={`${name} actions`}>
          <button className="action" onClick={() => { haptic(); goChain("add", chain); }}><span className="ab"><IconIn /></span>Add</button>
          <button className="action" onClick={() => { haptic(); goChain("send", chain); }}><span className="ab"><IconSend /></span>Send</button>
          <button className="action" onClick={() => { haptic(); go("receive"); }}><span className="ab"><IconReceive /></span>Receive</button>
          <button className="action" onClick={() => { haptic(); goChain("withdraw", chain); }}><span className="ab"><IconOut /></span>Withdraw</button>
        </nav>
        {chain === "base" ? <BaseBalanceCard goChain={goChain} /> : null}
        {chain === "elysium" ? <ElysiumBalanceCard goChain={goChain} /> : null}
        {chain === "bnb" ? <BNBBalanceCard goChain={goChain} /> : null}
        {chain === "celo" ? <CeloBalanceCard goChain={goChain} /> : null}
        {chain === "stellar" ? <StellarBalanceCard onSend={() => goChain("send", "stellar")} onAdd={() => goChain("add", "stellar")} /> : null}
        {chain === "sei" ? (
          <section className="balance" aria-label="Private Sei balance" style={{ display: "grid", gap: 8 }}>
            <div className="vault-head"><p className="label">Private balance · Sei</p>
              <button type="button" className="textbtn" onClick={() => w.sync()} disabled={w.syncing}>{w.syncing ? "Syncing…" : "Sync"}</button></div>
            <div className="row"><span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : w.state ? fmt(w.state.balances["2"] ?? 0n, 2) : "…"}</span><span className="sym">USDC</span></div>
            {(w.state?.balances["1"] ?? 0n) > 0n ? <p className="tiny">Plus {w.conceal ? "•••" : fmt(w.state!.balances["1"] ?? 0n, 1)} SEI private — native token, kept out of the USDC home list.</p> : null}
            {(w.state?.deposits ?? []).filter((d) => d.mine && d.state === "pending" && Number(d.assetId) === 2).reduce((s, d) => s + d.amount, 0n) > 0n
              ? <p className="tiny" role="status"><strong>{fmt((w.state?.deposits ?? []).filter((d) => d.mine && d.state === "pending" && Number(d.assetId) === 2).reduce((s, d) => s + d.amount, 0n), 2, 2)} USDC arriving</strong> — waiting for approval, not spendable yet. Manage it in Activity.</p>
              : null}
            <p className="tiny">{w.syncError ? "Couldn't read the Sei pool just now. Your money is safe — tap Sync to retry."
              : w.info ? <>Hidden among {w.info.leaves.toLocaleString("en-US")} notes in the Sei pool. Links you sent and deposits waiting for approval are managed in Activity.</>
              : "Reading the Sei pool…"}</p>
            <button className="btn ghost block" onClick={() => go("activity")}>Links, deposits and take-back</button>
          </section>
        ) : null}
      </div></div>
      {toast}
    </>
  );
}


const KIND_ICON: Record<Activity["kind"], (p: React.SVGProps<SVGSVGElement>) => React.ReactElement> = {
  deposit: IconIn, approval: IconShield, payment: IconSend, link: IconLink, claim: IconReceive,
  withdraw: IconOut, refund: IconUndo, combine: IconMerge, reclaim: IconUndo, received: IconReceive,
};
// which way the money went, from this wallet's point of view
const KIND_DIR: Record<Activity["kind"], "in" | "out" | "flat"> = {
  deposit: "flat", approval: "flat", payment: "out", link: "out", claim: "in",
  withdraw: "out", refund: "in", combine: "flat", reclaim: "in", received: "in",
};
const KIND_STATUS: Record<Activity["kind"], [string, "ok" | "wait" | "mute"]> = {
  deposit: ["Public deposit", "mute"], approval: ["Now private", "ok"], payment: ["Private", "ok"], link: ["Link made", "wait"],
  claim: ["Claimed", "ok"], withdraw: ["Public", "mute"], refund: ["Refunded", "mute"], combine: ["Tidied", "mute"],
  reclaim: ["Taken back", "mute"], received: ["Paid", "ok"],
};

export function when(at: number | string) {
  const t = typeof at === "number" ? at : Date.parse(at);
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 && new Date(t).getDate() === new Date().getDate()) return `Today, ${new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  return new Date(t).toLocaleDateString([], { day: "numeric", month: "short" }) + ", " + new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function ActivityList({ items }: { items: Activity[] }) {
  if (!items.length) return (
    <div className="empty-art">
      <img src="/art/empty.webp" width={240} height={240} alt="" loading="lazy" decoding="async" />
      <p><b>No activity yet</b>Add USDC, or open a payment link someone sent you. Everything you do shows up here. Your activity syncs encrypted between your devices — Batin stores only ciphertext it can’t read.</p>
      <span className="empty-chains" aria-hidden="true">{(["sei", "base", "stellar", "elysium", "bnb", "celo"] as const).map((c) => <ChainMark key={c} chain={c} size={26} />)}</span>
    </div>
  );
  return (
    <ul className="feed">
      {items.map((a, i) => {
        const Icon = KIND_ICON[a.kind];
        const dir = KIND_DIR[a.kind];
        const [st, tone] = KIND_STATUS[a.kind];
        return (
          <li key={a.at + i}>
            <span className={`fi ${dir}`} aria-hidden="true"><AssetMark chain={a.chain ?? "sei"} sym={a.asset ? ASSETS[a.asset].symbol : "USDC"} size={38} /><span className="fi-dir"><Icon /></span></span>
            <span className="ft">
              <b>{KIND_LABEL[a.kind]}</b>
              {a.note || a.to ? <small className="fsub">{a.note ? a.note.replace(/^payroll: /, "Team · ").replace(/^deposit:(sei|base|elysium|bnb|celo|stellar):(\d+)$/, (_m, c, id) => `Deposit #${id} · ${CHAIN_NAME[c as ChainChoice]}`) : `${dir === "in" ? "From" : "To"} ${a.to}`}</small> : null}
              <small>{when(a.at)}{a.hash ? (a.chain === "stellar"
                ? <> · <a href={stellarTxUrl(a.hash)} rel="noreferrer">Stellar explorer</a></>
                : a.chain === "elysium"
                ? <> · <a href={elysiumTxUrl(a.hash)} rel="noreferrer">Elysium explorer</a></>
                : a.chain === "bnb"
                ? <> · <a href={bnbTxUrl(a.hash)} rel="noreferrer">BNB explorer</a></>
                : a.chain === "celo"
                ? <> · <a href={celoTxUrl(a.hash)} rel="noreferrer">Celo explorer</a></>
                : a.chain === "base" || /Base/.test(a.note ?? "")
                ? <> · <a href={baseTxUrl(a.hash)} rel="noreferrer">Basescan</a></>
                : <> · <a href={txUrl(a.hash)} rel="noreferrer">Seiscan</a></>) : null}</small>
            </span>
            <span className="fv">
              {a.asset && a.amount ? <span className={`fa ${dir}`}>{dir === "in" ? "+" : dir === "out" ? "−" : ""}{fmt(BigInt(a.amount), a.asset)} <span className="sym">{ASSETS[a.asset].symbol}</span></span> : null}
              <span className={`pill ${tone}`}>{st}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}


// ------------------------------------------------------------------ private Base balance
/** Second pool, same seed: USDC claimed "privately on Base" lives here, and can be sent, topped up, or withdrawn from here. */
function BaseBalanceCard({ goChain }: { goChain: GoChain }) {
  const w = useWallet();
  const op = useOp();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const bal = w.baseState?.balances["2"] ?? 0n;
  const max = maxSpendable(w.baseState ?? undefined, 2);
  const start = async () => {
    setErr(null); setDone(null);
    let v: bigint;
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    const problem = evmAddressProblem(to, "base");
    if (problem) return setErr(problem);
    if (v > max) return setErr(max === 0n ? "No private Base USDC to withdraw yet." : `You can withdraw up to ${fmt(max, 2)} USDC at once.`);
    if (!w.baseWallet) return setErr("Wallet is locked.");
    const r = await op.run(
      [{ id: "sync", label: "Read the Base pool" }, { id: "prove", label: "Prove the withdrawal on this device" }, { id: "submit", label: "Submit (Batin pays the Base gas, testnet)" }, { id: "final", label: "Update your Base balance" }],
      (rep) => withdrawBase(w.baseWallet!, v, to.trim() as Hex, rep),
    );
    if (r) {
      await w.log({ kind: "withdraw", asset: 2, amount: v.toString(), hash: r.hash, to: short(to.trim(), 4), note: "private Base balance", chain: "base" });
      w.refreshBase(); setDone(r.hash); setAmount("");
    }
  };
  return (
    <section className="balance" aria-label="Private Base balance" style={{ display: "grid", gap: 8 }}>
      <div className="vault-head">
        <p className="label">Private Base balance</p>
        <button type="button" className="textbtn" onClick={() => w.syncBase()} disabled={w.baseSyncing}>
          {w.baseSyncing ? "Syncing…" : "Sync"}
        </button>
      </div>
      <div className="row">
        <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : w.baseState ? fmt(bal, 2) : "…"}</span>
        <span className="sym">USDC</span>
      </div>
      <p className="tiny">
        {w.baseSyncError
          ? "Couldn't read the Base pool just now. Your money is safe — tap Sync to retry."
          : "On Base Sepolia, same wallet. Links claimed privately on Base land here; you can also send from here or shield public Base USDC in. Testnet only; the Base pool is small, so this hides you among few people for now."}
      </p>
      {done ? <p className="help">Withdrawn. <a href={baseTxUrl(done)} target="_blank" rel="noreferrer">View the Base transaction</a></p> : null}
      {op.view}
      {!open ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "base"); }}>Send</button>
          <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "base"); }}>Add USDC</button>
          {bal > 0n ? <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => setOpen(true)}>Withdraw</button> : null}
        </div>
      ) : null}
      {open ? (
        <div style={{ display: "grid", gap: 10 }}>
          <AmountField asset={2} value={amount} onChange={setAmount} max={max}
            help={<>No fee: Batin sponsors the Base gas on testnet. The withdrawal itself is public — recipient and amount — so use a fresh address.</>} />
          <div className="field">
            <label htmlFor="bto">To (Base address)</label>
            <input id="bto" className="input mono" placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { const r = parseDestination(await navigator.clipboard.readText(), "base"); setTo("address" in r ? r.address : (await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
            {to.trim() && evmAddressProblem(to, "base") ? <p className="field err" role="alert">{evmAddressProblem(to, "base")}</p> : null}
          </div>
          {err ? <p className="field err" role="alert">{err}</p> : null}
          <button className="btn block" onClick={start} disabled={op.running || !amount.trim() || !to.trim()}>Withdraw from Base</button>
          <button className="btn ghost block" onClick={() => setOpen(false)} disabled={op.running}>Cancel</button>
        </div>
      ) : null}
    </section>
  );
}

// ------------------------------------------------------------------ receive
export function Receive({ back, go }: { back: () => void; go?: Go }) {
  const w = useWallet();
  const [tab, setTab] = useState<"private" | "deposit">("private");
  const [toast, say] = useToast();
  const [asset, setAsset] = useState<AssetId | 0>(0);
  const [amount, setAmount] = useState("");
  const [label, setLabel] = useState("");
  const [inv, setInv] = useState(false);
  const [ref, setRef] = useState("");
  const [due, setDue] = useState("");
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tagName, setTagName] = useState("");
  const [tagErr, setTagErr] = useState<string | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [listed, setListed] = useState<{ name: string; hash: string } | null>(null);
  const [found, setFound] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const saved = !stale && w.address ? myListedName(w.address) : null;
  const shown = listed?.name ?? found ?? saved;
  const mineName = myTagName();
  const mine = w.address && mineName ? findTag(mineName) : null;
  const myTag = mine && mine.address === w.address ? mine : null;

  useEffect(() => {
    if (!w.address) return;
    const addr = w.address;
    let gone = false;
    (async () => {
      const local = myListedName(addr);
      if (local) {
        try {
          const on = await readName(w.client, local);
          if (gone) return;
          if (on === addr) return;
          setStale(true);
        } catch { /* keep the name this phone already listed */ }
        return;
      }
      try {
        const name = await ownName(w.client, addr);
        if (gone || !name) return;
        rememberListed(addr, name);
        setFound(name);
      } catch { /* the form stays until a claim lands */ }
    })();
    return () => { gone = true; };
  }, [w.address, w.client]);

  const makeTag = () => {
    setTagErr(null);
    try {
      w.makeTag(tagName);
      setTagName("");
    } catch (e) { setTagErr(explain(e).message); }
  };

  const listName = async () => {
    setTagErr(null);
    setTagBusy(true);
    try {
      const proof = w.signName(tagName);
      const body = JSON.stringify(proof, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
      const res = await fetch("/api/names/v1", { method: "POST", headers: { "content-type": "application/json" }, body });
      const data = await res.json().catch(() => ({}));
      if (data.code === "Already" && typeof data.name === "string" && w.address) {
        rememberListed(w.address, data.name);
        setFound(data.name);
        setTagName("");
        return;
      }
      if (!res.ok) throw new Error(data.error || "The name did not land on Sei.");
      if (w.address) rememberListed(w.address, proof.name);
      setListed({ name: proof.name, hash: data.hash });
      setTagName("");
    } catch (e) { setTagErr(explain(e).message); }
    finally { setTagBusy(false); }
  };

  const make = () => {
    setErr(null);
    if (!w.address) return;
    let token = 0n;
    let amt = 0n;
    if (asset !== 0) {
      token = BigInt(asset);
      if (amount.trim()) {
        try { amt = parseAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
      }
    } else if (amount.trim()) {
      return setErr("Choose SEI or USDC if you want to ask for an amount.");
    }
    let text = label;
    if (inv) {
      if (asset === 0 || amt === 0n) return setErr("An invoice needs an asset and an amount, so this device can tell when it's paid.");
      try { text = invoiceLabel({ ref, due: due || undefined }); } catch (e) { return setErr(explain(e).message.replace(/^reference:/, "Reference:")); }
    }
    try {
      const req = requestFor(w.address, BigInt(NETWORK.chainId), CONTRACTS.pool, { tokenId: token, amount: amt, label: text });
      setUrl(formatRequest(req, location.origin));
      void w.saveAsk({ asset, amount: amt.toString(), label: req.label });
    } catch (e) { setErr(explain(e).message); }
  };

  return (
    <>
      <Top title="Receive" onBack={back} />
      <div className="app-col"><div className="screen">
        <div className="seg" role="group" aria-label="Receive type">
          <button type="button" aria-pressed={tab === "private"} onClick={() => setTab("private")}>Private address</button>
          <button type="button" aria-pressed={tab === "deposit"} onClick={() => setTab("deposit")}>Advanced: deposit addresses</button>
        </div>
        {tab === "deposit" ? (
          <>
            <p className="intro"><strong>Your shield address.</strong> Send normal USDC from any exchange or public wallet to your shield address on Sei, Base, Stellar, Elysium, BNB or Celo — it shields itself into your private balance, Batin closed, sender needs no account. Arrival is public, after shielding it is private. Check the network before sending.</p>
            <FundingCard compact say={say} />
            {SOLVER_URL ? <DepositCard chain="base" say={say} compact /> : null}
            {STELLAR_ENABLED ? <DepositCard chain="stellar" say={say} compact /> : null}
            {ELYSIUM_ENABLED ? <DepositCard chain="elysium" say={say} compact /> : null}
            {BNB_ENABLED ? <DepositCard chain="bnb" say={say} compact /> : null}
            {CELO_ENABLED ? <DepositCard chain="celo" say={say} compact /> : null}
          </>
        ) : (<>
        <h2>Anyone can pay you. Only you can see it.</h2>
        <p className="intro">Safe to share. Someone with a Batin wallet can pay it privately: neither the amount nor the asset appears on-chain, and they learn nothing about your balance.</p>
        {w.address ? <div style={{ textAlign: "center" }}><RequestQr url={formatRequest(requestFor(w.address, BigInt(NETWORK.chainId), CONTRACTS.pool, {}), location.origin)} alt="QR code to pay your Batin address privately" /></div> : null}
        {w.address ? <Address value={w.address} /> : null}
        {w.address ? <ShareCopy value={w.address} label="Share address" shareTitle="My Batin address" toast={say} /> : null}

        <div className="h-sec"><h3>{shown ? "Your name" : "Name"}</h3></div>
        {shown ? (
          <>
            <div className="namecard">
              <div className="nc-top">
                <span className="nc-av" aria-hidden="true">{shown.slice(0, 1).toUpperCase()}</span>
                <div className="nc-body">
                  <p className="your-name" style={{ ["--n" as string]: shown.length + 1 }} title={`@${shown}`}>@{shown}</p>
                  <p className="nc-sub"><IconCheck width={14} height={14} aria-hidden="true" /> <span>Listed on Sei</span>{w.address ? <span className="mono nc-addr">{short(w.address, 4)}</span> : null}</p>
                </div>
              </div>
              <ShareCopy value={`@${shown}`} label="Share name" shareTitle={`Pay @${shown} on Batin`} toast={say} tone="vault" />
            </div>
            <p className="tiny">Anyone can type this and pay you. This address keeps this one name.{listed?.hash ? <> <a href={txUrl(listed.hash)}>View the transaction</a></> : null}</p>
          </>
        ) : (
          <>
            <p className="intro">List a short name on Sei. Anyone can type it and pay this address. The name and this Batin address are public. Your Sei funding account is not. There is no fee. You list one name.</p>
            <div className="field">
              <label htmlFor="tag-name" className="visually-hidden">Name</label>
              <div className="input-at">
                <span aria-hidden="true">@</span>
                <input id="tag-name" className="input" maxLength={16} placeholder="ada" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={tagName} onChange={(e) => setTagName(e.target.value)} />
              </div>
              <p className="help">3 to 16 letters or numbers, starting with a letter.</p>
            </div>
            {tagErr ? <p className="field err" role="alert">{tagErr}</p> : null}
            <button className="btn block" type="button" onClick={listName} disabled={!w.address || !tagName.trim() || tagBusy}>{tagBusy ? "Writing to Sei…" : "List this name"}</button>

            <div className="panel tagpanel">
            <div className="h-sec"><h3><IconLink width={18} height={18} aria-hidden="true" /> Or a tag link</h3></div>
            <p className="intro">A tag link is not written on Sei. The other device remembers the name after it opens the link. Two people can sign the same tag. A name already listed on Sei wins if someone types it.</p>
            {myTag ? <p className="intro">This device's tag is @{myTag.name}.</p> : null}
            {myTag ? <ShareCopy value={formatTag(myTag, location.origin)} label="Share tag" shareTitle={`Pay @${myTag.name} on Batin`} toast={say} /> : null}
            <button className="btn ghost block" type="button" onClick={makeTag} disabled={!w.address || !tagName.trim() || tagBusy}>Make a tag link</button>
            </div>
          </>
        )}

        <div className="h-sec"><h3>Request payment</h3></div>
        <p className="intro">For a shop, a job, a split bill. Make a QR with the amount and what it is for; they scan and pay privately from any chain, it lands in your private balance. No wallet needed for them to start — claiming creates theirs. Anyone without Batin can start at <span className="mono">batin.online/request</span>.</p>
        <MerchantRequestCard />
        <RequestList />
        <p className="tiny">Running a shop? Point of sale, dashboard and checkout live under More, in Business.</p>
        <div className="h-sec"><h3>Ask to be paid (link or invoice)</h3></div>
        <p className="intro">A request link holds no money and no secret. Whoever opens it can pay you, and only you can spend what arrives. Nothing moves until they do.</p>
        <div className="seg" role="group" aria-label="What to ask for">
          <button type="button" aria-pressed={asset === 0} onClick={() => { setAsset(0); setAmount(""); setUrl(null); }}>Any</button>
          <button type="button" aria-pressed={asset === 1} onClick={() => { setAsset(1); setUrl(null); }}>SEI</button>
          <button type="button" aria-pressed={asset === 2} onClick={() => { setAsset(2); setUrl(null); }}>USDC</button>
        </div>
        {asset !== 0 ? (
          <AmountField asset={asset} value={amount} onChange={(v) => { setAmount(v); setUrl(null); }} label="Amount, if you want one" help="Leave this empty and they choose the amount." />
        ) : <p className="help">They choose the asset and the amount.</p>}
        <label className="check"><input type="checkbox" checked={inv} onChange={(e) => { setInv(e.target.checked); setUrl(null); if (e.target.checked && asset === 0) setAsset(2); }} /> This is an invoice (a reference and a due date)</label>
        {inv ? (
          <div className="inv-fields">
            <div className="field">
              <label htmlFor="inv-ref">Reference</label>
              <input id="inv-ref" className="input" maxLength={24} placeholder="INV-0042" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={ref} onChange={(e) => { setRef(e.target.value); setUrl(null); }} />
            </div>
            <div className="field">
              <label htmlFor="inv-due">Due date</label>
              <input id="inv-due" className="input" type="date" value={due} onChange={(e) => { setDue(e.target.value); setUrl(null); }} />
            </div>
          </div>
        ) : (
        <div className="field">
          <label htmlFor="req-note">Note, optional</label>
          <input id="req-note" className="input" maxLength={48} placeholder="Dinner, invoice 14…" value={label} onChange={(e) => { setLabel(e.target.value); setUrl(null); }} />
          <p className="help">Stays in the link, for the person paying. It is not written on Sei, and it is not proof that you wrote it.</p>
        </div>
        )}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        {url ? (
          <>
            <ShareCopy value={url} label={inv ? "Share invoice" : "Share request"} shareTitle={inv ? `Invoice ${ref.trim()}` : "Pay me privately on Batin"} toast={say} copyWarning="Copied. Anyone with the link can pay you. They cannot spend your money." />
            <ul className="ticks" style={{ fontSize: "0.9375rem" }}>
              <li>Every request from this wallet uses the same address. People who see two of them can tell they are both you. The chain still can't.</li>
              <li>If you set an asset and an amount, this device marks the request paid when a new note of that size arrives. Your own deposits and change do not count. Two open requests for the same amount are left unmarked.</li>
            </ul>
          </>
        ) : <button className="btn block" type="button" onClick={make} disabled={!w.address}>{inv ? "Make an invoice link" : "Make a request link"}</button>}

        {w.asks.length ? (
          <>
            <div className="h-sec"><h3>Requests from this device</h3></div>
            <ul className="list">
              {w.asks.map((a) => {
                const fixed = (a.asset === 1 || a.asset === 2) && a.amount !== "0";
                const amb = fixed && w.ambiguous.some((x) => x.asset === a.asset && x.amount === a.amount);
                const iv = asInvoice(a.label);
                const st = iv && !a.paidCommitment ? invoiceStatus(iv) : null;
                return (
                  <li key={a.id}>
                    <span className="t">{iv ? `Invoice ${iv.ref}` : a.label || "Request"}</span>
                    <span className="v">{fixed ? <Amount v={BigInt(a.amount)} a={a.asset as AssetId} /> : "Any amount"}</span>
                    <span className={`s${st?.late ? " late" : ""}`}>{st ? `${st.text}. ` : ""}{a.paidCommitment ? "Paid" : amb ? "A matching payment arrived, but another request asks for the same amount." : fixed ? (a.anchored ? "Waiting for a payment" : "Waiting for the next sync") : "The amount wasn't fixed, so a payment can't be tied to this."}</span>
                    {!a.paidCommitment ? <span className="x"><button className="btn ghost" type="button" onClick={() => w.cancelAsk(a.id)}>Cancel</button></span> : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        <div className="notice"><p>Paying someone who doesn't have a wallet yet? Send them a <strong>link</strong> instead (Send, then &ldquo;As a link&rdquo;). That one holds the money.</p></div>
        <p className="tiny">A batin1 address is not a Sei 0x address. Sending SEI or USDC to it from an exchange won't work. To bring funds in, use Add.</p>
        </>)}
      </div></div>
      {toast}
    </>
  );
}

// ------------------------------------------------------------------ add funds (deposit)
/** Shield public Base Sepolia USDC into the private Base balance, from a browser wallet. */
function BaseAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ eth: bigint; usdc: bigint } | null>(null);
  const [done, setDone] = useState<{ id: bigint; hash: string; from: Hex } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;

  const connect = async () => {
    setErr(null);
    try {
      const f = await connectInjectedBase();
      if (f.kind !== "injected") return;
      setConnected(f.address);
      if (w.baseWallet) setPub(await publicBaseBalances(w.baseWallet.client, f.address).catch(() => null));
    } catch (e) { setErr(explain(e).message); }
  };

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(2, v);
    if (over) return setErr(over);
    if (!w.baseWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your Base wallet" }, { id: "sync", label: "Read the Base pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: "Allow the pool to take USDC" }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your Base balance" },
    ];
    const r = await op.run(defs, (rep) => depositBase(w.baseWallet!, v, rep));
    if (r) {
      await w.log({ kind: "deposit", asset: 2, amount: v.toString(), hash: r.hash, note: "private Base balance", chain: "base" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: 2, amount: v.toString(), hash: r.approvedHash, note: "private Base balance", chain: "base" });
      w.refreshBase();
      setDone({ id: r.id, hash: r.hash, from: r.from });
      if (w.baseWallet) setPub(await publicBaseBalances(w.baseWallet.client, r.from).catch(() => null));
    }
  };

  if (op.steps) return (
    <>
    <Top title="Add funds" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
    <div className="app-col"><div className="screen">
      <h2>{done ? "In your private Base balance" : op.error ? "Deposit stopped" : "Shielding on Base"}</h2>
      {op.view}
      {done ? (
        <div className="result">
          <Success />
          <p className="big">{amount} USDC is now private on Base.</p>
          <p className="muted">The deposit itself is public: anyone can see that {short(done.from)} put {amount} USDC into the Base pool. What you do with it from here is not, though the Base pool is small for now, so it hides you among few people. <a href={baseTxUrl(done.hash)}>View the deposit on Basescan</a>.</p>
          <button className="btn block" onClick={back}>Done</button>
        </div>
      ) : op.error && !op.running ? <button className="btn block" onClick={() => op.reset()}>Back to the form</button> : null}
    </div></div>
    </>
  );

  return (
    <>
    <Top title="Add funds" onBack={back} />
    <div className="app-col"><div className="screen">
      {header}
      <p className="intro">Shield public USDC on Base Sepolia into your private Base balance. The deposit itself is public on Base. Everything you do with it afterwards is private, in a pool that is still small.</p>
      <DepositCard chain="base" say={() => {}} />
      <div className="field">
        <span className="lab">Or from a wallet app (optional)</span>
        {connected ? <p className="help">Connected: <span className="mono">{short(connected)}</span> on Base Sepolia. Refunds, if ever needed, go back to this account.</p> : (
          <>
            <p className="help">{hasInjected
              ? "Uses the wallet built into this browser (for example MetaMask). It switches to Base Sepolia; you approve the deposit there and pay the Base gas yourself — the sponsor only pays for private sends and claims."
              : "No wallet app on this page — you don't need one. Send USDC to your deposit address above and it shields by itself."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available ETH (gas)</dt><dd>{fmt(pub.eth, 1, 6)}</dd><dt>Available USDC</dt><dd>{fmt(pub.usdc, 2)}</dd></dl> : null}
      <AmountField asset={2} value={amount} onChange={setAmount} max={pub?.usdc}
        help={<>USDC on Base Sepolia only — not Sei USDC. Testnet limit: {CAP_TEXT[2].deposit} per deposit. You need a little Base Sepolia ETH for gas; testnet USDC comes from Circle&apos;s faucet (Base Sepolia).</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} USDC on Base</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}

export function Add({ back, initialChain = "sei", goReceive }: { back: () => void; initialChain?: ChainChoice; goReceive?: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [chain, setChain] = useState<ChainChoice>(
    (initialChain === "base" && !SOLVER_URL) || (initialChain === "stellar" && !STELLAR_ENABLED) || (initialChain === "elysium" && !ELYSIUM_ENABLED) || (initialChain === "bnb" && !BNB_ENABLED) || (initialChain === "celo" && !CELO_ENABLED) ? "sei" : initialChain,
  );
  const [asset, setAsset] = useState<AssetId>(1);
  const [amount, setAmount] = useState("");
  const [src, setSrc] = useState<"entry" | "injected">("entry");
  const [injected, setInjected] = useState<Funder | null>(null);
  const auto = useAuto();
  const [manual, setManual] = useState(false);
  const showForm = src === "injected" ? injected?.kind === "injected" : (!auto.enabled || manual);
  useEffect(() => { if (!(src === "entry" && manual)) return; auto.hold(true); return () => auto.hold(false); /* eslint-disable-next-line */ }, [src, manual]);
  const [pub, setPub] = useState<{ sei: bigint; usdc: bigint } | null>(null);
  const [hold, setHold] = useState(false);
  const [done, setDone] = useState<{ id: bigint; hash: string; held: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;
  const from = src === "entry" ? (w.entry?.address as Hex | undefined) : injected?.kind === "injected" ? injected.address : undefined;
  const refresh = async () => { if (from) try { setPub(await publicBalances(w.client, from)); } catch {} };
  useEffect(() => { setPub(null); refresh(); /* eslint-disable-next-line */ }, [from]);

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(asset, v);
    if (over) return setErr(over);
    auto.clearSuppress("sei", asset); // explicit manual shield overrides refund pause
    const f: Funder | null = src === "entry" ? (w.entry ? { kind: "entry", account: w.entry } : null) : injected;
    if (!f) return setErr(src === "injected" ? "Connect your browser wallet first." : "Unlock the wallet first.");
    const defs = [
      { id: "check", label: "Check the funding account" }, { id: "sync", label: "Read the pool" }, { id: "prove", label: "Prove the deposit on this device" },
      ...(asset === 2 ? [{ id: "allow", label: "Allow the pool to take USDC" }] : []),
      { id: "submit", label: "Submit the deposit" }, { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your balance" },
    ];
    const r = await op.run(defs, (rep) => deposit(w.wallet!, f, asset, v, rep, { holdForRefundTest: hold }));
    if (r) {
      await w.log({ kind: "deposit", asset, amount: v.toString(), hash: r.hash, note: hold ? "held for refund test" : undefined });
      if (r.approvedHash) await w.log({ kind: "approval", asset, amount: v.toString(), hash: r.approvedHash });
      w.refresh(); refresh();
      setDone({ id: r.id, hash: r.hash, held: hold });
    }
  };

  if (chain === "base") return (
    <>
      <BaseAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />} />
      {toast}
    </>
  );

  if (chain === "elysium") return (
    <>
      <ElysiumAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />} />
      {toast}
    </>
  );
  if (chain === "bnb") return (
    <>
      <BNBAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />} />
      {toast}
    </>
  );

  if (chain === "celo") return (
    <>
      <CeloAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />} />
      {toast}
    </>
  );

  if (chain === "stellar") return (
    <>
      <StellarAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />} />
      {toast}
    </>
  );

  if (op.steps) return (
    <>
      <Top title="Add funds" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{done ? (done.held ? "Deposit pending" : "In your private Sei balance") : op.error ? "Deposit stopped" : "Depositing"}</h2>
        {op.view}
        {done ? (
          <div className="result">
            <Success tone={done.held ? "wait" : "ok"} />
            <p className="big">{amount} {ASSETS[asset].symbol} {done.held ? "is pending, held for your refund test." : "is now private."}</p>
            <p className="muted">The deposit itself is public: anyone can see that {short(from ?? "")} put {amount} {ASSETS[asset].symbol} in. What you do with it from here is not. <a href={txUrl(done.hash)}>View the deposit</a>.</p>
            <button className="btn block" onClick={back}>Done</button>
          </div>
        ) : op.error && !op.running ? <button className="btn block" onClick={() => op.reset()}>Back to the form</button> : null}
      </div></div>
    </>
  );

  return (
    <>
      <Top title="Add funds" onBack={back} />
      <div className="app-col"><div className="screen">
        <ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />
        <p className="intro">Money comes in from an ordinary Sei account into your private Sei balance. Pick another chain above to add there instead. The deposit itself is public. Everything you do with it afterwards is private.</p>
        <div className="field">
          <span className="lab">From</span>
          <div className="seg" role="group" aria-label="Funding source">
            <button type="button" aria-pressed={src === "entry"} onClick={() => setSrc("entry")}>Your Sei address</button>
            <button type="button" aria-pressed={src === "injected"} onClick={() => setSrc("injected")}>A wallet app</button>
          </div>
        </div>
        {src === "entry" ? (
          <>
            <FundingCard say={say} />
            {auto.enabled && manual ? <p className="help">Automatic deposits are paused while this screen is open.</p> : null}
            {auto.enabled && !manual ? (
              <button className="chip" style={{ justifySelf: "start" }} type="button" onClick={() => setManual(true)}>Deposit a set amount by hand</button>
            ) : null}
          </>
        ) : (
          <div className="field">
            {injected?.kind === "injected" ? <p className="help">Connected: <span className="mono">{short(injected.address)}</span>. Refunds go back to this account.</p> : (
              <>
                <p className="help">{hasInjected ? "Uses the wallet built into this browser (for example MetaMask's or Compass's in-app browser). You approve the deposit there." : "No wallet app on this page. Open Batin inside your wallet app's browser, or send to your Sei address instead: it moves in by itself."}</p>
                <button className="btn ghost block" disabled={!hasInjected} onClick={async () => { try { setInjected(await connectInjected()); } catch (e) { setErr(explain(e).message); } }}>Connect wallet app</button>
              </>
            )}
          </div>
        )}
        {showForm ? (<>
        {pub ? <dl className="kv"><dt>Available SEI</dt><dd>{fmt(pub.sei, 1)}</dd><dt>Available USDC</dt><dd>{fmt(pub.usdc, 2)}</dd></dl> : null}
        <AssetSeg value={asset} onChange={(a) => { setAsset(a); setAmount(""); }} />
        <AmountField asset={asset} value={amount} onChange={setAmount}
          help={<>Round amounts are harder to trace. Testnet limits: {CAP_TEXT[asset].deposit} per deposit, {CAP_TEXT[asset].pool} in the whole pool. Gas is about 0.05 SEI{asset === 2 ? " plus a one-time USDC approval" : ""}.</>} />
        <details className="more">
          <summary>Testnet options</summary>
          <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} /> Don&apos;t ask for approval yet. The deposit stays pending so you can try a refund. (A daily sweep approves leftovers.)</label>
        </details>
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" onClick={start}>Deposit {amount || ""} {ASSETS[asset].symbol}</button>
        </>) : null}
      </div></div>
      {toast}
    </>
  );
}

// ------------------------------------------------------------------ send (address or link)
export function Send({ back, initialChain = "sei", initialTo = "", initialMode }: { back: () => void; initialChain?: ChainChoice; initialTo?: string; initialMode?: "address" | "link" }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [chain, setChain] = useState<ChainChoice>(
    (initialChain === "base" && !SOLVER_URL) || (initialChain === "stellar" && !STELLAR_ENABLED) || (initialChain === "elysium" && !ELYSIUM_ENABLED) || (initialChain === "bnb" && !BNB_ENABLED) || (initialChain === "celo" && !CELO_ENABLED) ? "sei" : initialChain,
  );
  const [mode, setMode] = useState<"address" | "link">(initialMode ?? (initialTo ? "address" : "link"));
  const [asset, setAsset] = useState<AssetId>(2);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState(initialTo);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ url?: string; hash: string; chain: ChainChoice } | null>(null);
  // Base/Elysium are asset-2 only, from their private balances; Sei keeps its asset choice.
  const evm = chain === "base" || chain === "elysium" || chain === "bnb" || chain === "celo";
  const base = evm; // legacy name below: "the sponsored EVM pool screen"
  const evmName = chain === "elysium" ? "Elysium" : chain === "bnb" ? "BNB" : chain === "celo" ? "Celo" : "Base";
  const evmSymbol = chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC";
  const evmWallet = chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : chain === "celo" ? w.celoWallet : w.baseWallet;
  const evmState = chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : chain === "celo" ? w.celoState : w.baseState;
  const evmSyncError = chain === "elysium" ? w.elysiumSyncError : chain === "bnb" ? w.bnbSyncError : chain === "celo" ? w.celoSyncError : w.baseSyncError;
  const effAsset: AssetId = evm ? 2 : asset;
  const st = evm ? evmState : w.state;
  const max = maxSpendable(st ?? undefined, effAsset);
  let typed: bigint | null = null;
  try { typed = amount.trim() ? parseAmount(amount, effAsset) : null; } catch { typed = null; }
  const notes = noteCount(st ?? undefined, effAsset);
  const chainMax: Record<ChainChoice, bigint> = {
    sei: maxSpendable(w.state ?? undefined, 2),
    base: SOLVER_URL ? maxSpendable(w.baseState ?? undefined, 2) : 0n,
    stellar: STELLAR_ENABLED && w.stellarBalance ? (w.stellarBalance.maxSpendable.USDC / 10n) : 0n,
    elysium: 0n, bnb: 0n, // MockUSDC is test money; never suggest it for a real payment
    celo: CELO_ENABLED ? maxSpendable(w.celoState ?? undefined, 2) : 0n,
  };
  const suggested: ChainChoice | null = typed !== null && typed > max
    ? (Object.keys(chainMax) as ChainChoice[]).find((c) => c !== chain && chainMax[c] >= typed) ?? null
    : null;
  const blocked = typed !== null && splitBlocks(st ?? undefined, effAsset, typed);

  const doCombine = async () => {
    setErr(null);
    if (evm) {
      if (!evmWallet) return setErr("Wallet is locked.");
      const r = await op.run(
        [{ id: "sync", label: `Read the ${evmName} pool` }, { id: "prove", label: "Combine two notes on this device" }, { id: "submit", label: `Submit (Batin pays the ${evmName} gas, testnet)` }, { id: "final", label: `Update your ${evmName} balance` }],
        (rep) => (chain === "elysium" ? combineElysium(evmWallet!, rep) : chain === "bnb" ? combineBnb(evmWallet!, rep) : chain === "celo" ? combineCelo(evmWallet!, rep) : combineBase(evmWallet!, rep)),
      );
      if (r) { await w.log({ kind: "combine", asset: 2, hash: r.hash, note: `private ${evmName} balance`, chain: chain === "elysium" ? "elysium" : chain === "bnb" ? "bnb" : chain === "celo" ? "celo" : "base" }); if (chain === "elysium") w.refreshElysium(); else if (chain === "bnb") w.refreshBnb(); else if (chain === "celo") w.refreshCelo(); else w.refreshBase(); op.reset(); say("Combined two notes."); }
      return;
    }
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const r = await op.run(
      [{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Combine two notes on this device" }, { id: "submit", label: "Submit through the testnet sponsor" }, { id: "final", label: "Update your balance" }],
      (rep) => combine(w.wallet!, relayer, asset, rep),
    );
    if (r) { await w.log({ kind: "combine", asset, hash: r.hash }); w.refresh(); op.reset(); say("Combined two notes."); }
  };

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, effAsset); } catch (e) { return setErr(explain(e).message); }
    if (v > max) {
      if (splitBlocks(st ?? undefined, effAsset, v)) return setErr(`This amount is split across ${noteCount(st ?? undefined, effAsset)} notes. One payment can spend two.`);
      return setErr(max === 0n
        ? (evm ? `You have no ${evmSymbol} in your private ${evmName} balance. Add some on ${evmName}, or claim a link privately on ${evmName}.` : `You have no ${ASSETS[effAsset].symbol} in your private Sei balance.`)
        : `You can send up to ${fmt(max, effAsset)} ${ASSETS[effAsset].symbol} in one payment.`);
    }
    if (evm) {
      if (!evmWallet) return setErr("Wallet is locked.");
      if (mode === "address" && to.trim().startsWith("@")) {
        return setErr(`@names aren't resolved on ${evmName} yet. Ask them for their batin1 address and paste that instead.`);
      }
      const defs = [{ id: "sync", label: `Read the ${evmName} pool` }, { id: "prove", label: "Prove the payment on this device" }, { id: "submit", label: `Submit (Batin pays the ${evmName} gas, testnet)` }, { id: "final", label: `Update your ${evmName} balance` }];
      const logChain = chain === "elysium" ? "elysium" as const : chain === "bnb" ? "bnb" as const : chain === "celo" ? "celo" as const : "base" as const;
      const refresh = () => { if (chain === "elysium") w.refreshElysium(); else if (chain === "bnb") w.refreshBnb(); else if (chain === "celo") w.refreshCelo(); else w.refreshBase(); };
      if (mode === "address") {
        const r = await op.run(defs, (rep) => (chain === "elysium" ? sendElysium(evmWallet!, v, to, rep) : chain === "bnb" ? sendBnb(evmWallet!, v, to, rep) : chain === "celo" ? sendCelo(evmWallet!, v, to, rep) : sendBase(evmWallet!, v, to, rep)));
        if (r) { await w.log({ kind: "payment", asset: 2, amount: v.toString(), hash: r.hash, to: short(to.trim(), 5), note: `private ${evmName} balance`, chain: logChain }); refresh(); setResult({ hash: r.hash, chain }); }
      } else {
        const r = await op.run(defs, (rep) => (chain === "elysium" ? createLinkElysium(evmWallet!, v, rep) : chain === "bnb" ? createLinkBnb(evmWallet!, v, rep) : chain === "celo" ? createLinkCelo(evmWallet!, v, rep) : createLinkBase(evmWallet!, v, rep)));
        if (r) { await w.log({ kind: "link", asset: 2, amount: v.toString(), hash: r.hash, note: `private ${evmName} balance`, chain: logChain }); refresh(); setResult({ hash: r.hash, url: r.url, chain }); }
      }
      return;
    }
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const defs = [{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Prove the payment on this device" }, { id: "submit", label: "Submit through the testnet sponsor" }, { id: "final", label: "Update your balance" }];
    if (mode === "address") {
      let payee;
      try { payee = await resolvePayee(w.client, to); } catch (e) { return setErr(explain(e).message); }
      const r = await op.run(defs, (rep) => payAddress(w.wallet!, relayer, asset, v, payee.address, rep));
      if (r) { await w.log({ kind: "payment", asset, amount: v.toString(), hash: r.hash, to: payee.name ? `@${payee.name}` : short(payee.address, 5) }); w.refresh(); setResult({ hash: r.hash, chain }); }
    } else {
      const r = await op.run(defs, (rep) => createLink(w.wallet!, relayer, asset, v, rep));
      if (r) { await w.log({ kind: "link", asset, amount: v.toString(), hash: r.hash }); w.refresh(); setResult({ hash: r.hash, url: r.url, chain }); }
    }
  };

  if (chain === "stellar") return (
    <StellarSendForm back={back} header={<ChainSeg value={chain} onChange={(c) => { setChain(c); setErr(null); }} label="Send from" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />} />
  );

  if (op.steps) return (
    <>
      <Top title="Send" onBack={op.running ? undefined : () => { op.reset(); setResult(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result ? (result.url ? "Your link is ready" : "Sent privately") : op.error ? "Payment stopped" : mode === "link" ? "Making a link" : "Sending"}</h2>
        {op.view}
        {result ? (
          <div className="result">
            <Success />
            {result.url ? (
              <>
                <p className="big">{amount} {ASSETS[effAsset].symbol}, waiting for whoever opens the link.</p>
                <p className="intro">Paying a shop? Show this QR — they scan with their camera, claim creates their wallet, money lands in their private balance. No app install first.</p>
                <div style={{ textAlign: "center" }}><RequestQr url={result.url} alt="QR code holding this payment link. Whoever scans it can claim the money." /></div>
                <ShareCopy value={result.url} label="Share link" shareTitle="A private payment for you" toast={say} copyWarning="Copied. Clipboard history keeps copies; share sheet is safer." />
                <ul className="ticks" style={{ fontSize: "0.9375rem" }}>
                  <li>A link is cash. Anyone who reads it can claim it, until it&apos;s claimed.</li>
                  <li>Chats keep links in backups. Ask the recipient to open it soon.</li>
                  {result.chain === "base" || result.chain === "elysium" || result.chain === "bnb" || result.chain === "celo" ? (
                    <>
                      <li>This is a {result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : "Base"} link: they can claim it into a private {result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : "Base"} balance, or out to a public {result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : "Base"} address. It can&apos;t land on Sei yet.{result.chain === "elysium" || result.chain === "bnb" ? " MockUSDC has no value." : ""}</li>
                      <li>Changed your mind? Open the link yourself and claim it back into your private {result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : "Base"} balance while it&apos;s unclaimed.</li>
                    </>
                  ) : <li>Changed your mind? Take it back from Activity while it&apos;s unclaimed.</li>}
                </ul>
              </>
            ) : <p className="big">{amount} {result.chain === "elysium" || result.chain === "bnb" ? "MockUSDC" : ASSETS[effAsset].symbol} paid{result.chain === "base" || result.chain === "elysium" || result.chain === "bnb" || result.chain === "celo" ? ` into their private ${result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : "Base"} balance` : ""}. On-chain it reads as two tags and two hashes.</p>}
            <p className="tiny">{result.chain === "base" || result.chain === "elysium" || result.chain === "bnb" || result.chain === "celo"
              ? <><a href={result.chain === "elysium" ? elysiumTxUrl(result.hash) : result.chain === "bnb" ? bnbTxUrl(result.hash) : result.chain === "celo" ? celoTxUrl(result.hash) : baseTxUrl(result.hash)}>View the {result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : "Base"} transaction</a>: you&apos;ll see no amount and no recipient. The pool is small for now, so this hides you among few people.</>
              : <><a href={txUrl(result.hash)}>View the transaction</a>: you&apos;ll see no amount and no asset.</>}</p>
            <button className="btn ghost block" onClick={back}>Done</button>
          </div>
        ) : op.error && !op.running ? (
          <>
            {/two notes/i.test(op.error.message) && blocked ? <button className="btn block" onClick={doCombine}>Combine notes</button> : null}
            <button className="btn ghost block" onClick={() => op.reset()}>Back to the form</button>
          </>
        ) : null}
      </div></div>
      {toast}
    </>
  );

  return (
    <>
      <Top title="Pay" onBack={back} />
      <div className="app-col"><div className="screen">
        <ChainSeg value={chain} onChange={(c) => { setChain(c); setErr(null); }} label="Send from" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />
        <div className="seg" role="group" aria-label="Send to">
          <button type="button" aria-pressed={mode === "link"} onClick={() => setMode("link")}>As a link</button>
          <button type="button" aria-pressed={mode === "address"} onClick={() => setMode("address")}>To an address</button>
        </div>
        <p className="intro">{evm
          ? (mode === "link"
            ? `Make a link that holds ${evmSymbol} from your private ${evmName} balance. Whoever opens it can claim it into their private ${evmName} balance, or out to a public ${evmName} address. It can't land on Sei yet, and they don't need a wallet first.${chain === "elysium" || chain === "bnb" ? " MockUSDC has no value." : ""}`
            : `Pay a batin1 address from your private ${evmName} balance. It lands in their private ${evmName} balance, not their Sei one. @names aren't resolved on ${evmName} yet, so you need the address itself. The amount stays hidden, in a pool that is still small.`)
          : (mode === "link" ? "Make a link that holds the money. Send it on WhatsApp or anywhere; whoever opens it claims the payment. They don't need a wallet first." : "Pay a batin1 address, a name on Sei, or a tag whose link this device has opened. The amount stays hidden.")}</p>
        {!evm ? <AssetSeg value={asset} onChange={(a) => { setAsset(a); setAmount(""); }} /> : null}
        <AmountField asset={effAsset} value={amount} onChange={setAmount} max={notes > 2 ? hiddenBalance(st ?? undefined, effAsset) : max} help={evm
          ? <>In your private {evmName} balance: {evmState ? `${fmt(evmState.balances["2"] ?? 0n, 2)} ${evmSymbol}` : `reading the ${evmName} pool…`}. {evmSymbol} only on {evmName}. No fee: Batin sponsors the {evmName} gas on testnet.</>
          : <>In your private Sei balance: {fmt(w.state?.balances[String(asset)] ?? 0n, asset)} {ASSETS[asset].symbol}. Gas is paid by the testnet sponsor.</>} />
        {evm && evmSyncError ? <p className="field err" role="alert">Couldn&apos;t read the {evmName} pool just now. Your money is safe. <button className="textbtn" type="button" onClick={() => { if (chain === "elysium") w.syncElysium(); else if (chain === "bnb") w.syncBnb(); else if (chain === "celo") w.syncCelo(); else w.syncBase(); }}>Sync again</button></p> : null}
        {mode === "address" ? (
          <div className="field">
            <label htmlFor="to">Recipient</label>
            <textarea id="to" className="textarea" placeholder={evm ? "batin1…" : "batin1… or @ada"} value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips"><button className="chip" type="button" onClick={async () => { try { setTo(await navigator.clipboard.readText()); } catch { say("Paste isn't allowed here. Long-press the box instead."); } }}>Paste</button></div>
            {evm
              ? (to.trim().startsWith("@") ? <p className="field err">@names aren&apos;t resolved on {evmName} yet. Paste their batin1 address instead.</p> : null)
              : (to.trim() ? <PayeeLine input={to} client={w.client} /> : null)}
          </div>
        ) : null}
        {suggested ? <p className="help" role="status">Your private {CHAIN_NAME[chain]} balance can&apos;t cover this, but your private {CHAIN_NAME[suggested]} balance can. <button className="textbtn" type="button" onClick={() => { setChain(suggested); setErr(null); }}>Send from {CHAIN_NAME[suggested]} instead</button></p> : null}
        {notes > 2 && !blocked ? <p className="tiny">Your {ASSETS[effAsset].symbol} is split across {notes} notes. One payment can use two. A larger amount asks you to combine them first.</p> : null}
        {blocked ? <p className="field err" role="alert">This amount is split across {notes} notes. One payment can spend two. Combine the largest two, then send. If it is still split, combine again.</p> : err ? <p className="field err" role="alert">{err}</p> : null}
        {blocked
          ? <button className="btn block" onClick={doCombine}>Combine notes</button>
          : <button className="btn block" onClick={start} disabled={evm ? !evmState : !w.state}>{mode === "link" ? (evm ? `Make ${evmName} link` : "Make link") : "Send privately"}</button>}
      </div></div>
      {toast}
    </>
  );
}

function PayeeLine({ input, client }: { input: string; client: ReturnType<typeof useWallet>["client"] }) {
  const [line, setLine] = useState<{ name?: string; address: string } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    const t = setTimeout(() => {
      setLine(null);
      setBad(null);
      resolvePayee(client, input).then(
        (p) => { if (!gone) setLine({ name: p.name ?? undefined, address: p.address }); },
        (e) => { if (!gone) setBad(explain(e).message); },
      );
    }, 250);
    return () => { gone = true; clearTimeout(t); };
  }, [input, client]);
  if (bad) return <p className="field err">{bad}</p>;
  if (!line) return <p className="payee wait" role="status"><span className="nc-av skel" aria-hidden="true" /><span>Checking that name…</span></p>;
  return (
    <p className="payee" role="status">
      <span className="nc-av" aria-hidden="true">{line.name ? line.name.slice(0, 1).toUpperCase() : <IconShield width={16} height={16} />}</span>
      <span>Pays {line.name ? <b>@{line.name}</b> : null}<span className="mono">{line.name ? " · " : ""}{short(line.address, 8)}</span></span>
      <IconCheck width={16} height={16} aria-hidden="true" />
    </p>
  );
}

// ------------------------------------------------------------------ withdraw
export function Withdraw({ back, initialChain = "sei", goChain }: { back: () => void; initialChain?: ChainChoice; goChain?: GoChain }) {
  const [chain, setChain] = useState<ChainChoice>(chainAvailable(initialChain) ? initialChain : "sei");
  const seg = <ChainSeg value={chain} onChange={setChain} label="Withdraw from" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />;
  if (chain === "base") return (<><Top title="Withdraw" onBack={back} /><div className="app-col"><div className="screen">{seg}<p className="intro">Move USDC out of your private Base balance to any Base address. The withdrawal is public: recipient and amount.</p><BaseBalanceCard goChain={goChain ?? (() => {})} /></div></div></>);
  if (chain === "elysium") return (<><Top title="Withdraw" onBack={back} /><div className="app-col"><div className="screen">{seg}<p className="intro">Move MockUSDC out of your private Elysium balance to any Elysium address. Test money, no value. The withdrawal is public.</p><ElysiumBalanceCard goChain={goChain ?? (() => {})} /></div></div></>);
  if (chain === "bnb") return (<><Top title="Withdraw" onBack={back} /><div className="app-col"><div className="screen">{seg}<p className="intro">Move MockUSDC out of your private BNB balance to any BNB address. Test money, no value. The withdrawal is public.</p><BNBBalanceCard goChain={goChain ?? (() => {})} /></div></div></>);
  if (chain === "celo") return (<><Top title="Withdraw" onBack={back} /><div className="app-col"><div className="screen">{seg}<p className="intro">Move USDC out of your private Celo balance to any Celo address. The withdrawal is public: recipient and amount.</p><CeloBalanceCard goChain={goChain ?? (() => {})} /></div></div></>);
  if (chain === "stellar") return <StellarSendForm back={back} header={<>{seg}<p className="intro">Withdraw from Stellar: choose a public Stellar address as the destination below. The withdrawal is public: recipient and amount.</p></>} />;
  return <WithdrawSei back={back} seg={seg} />;
}

function WithdrawSei({ back, seg }: { back: () => void; seg?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [asset, setAsset] = useState<AssetId>(2);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ hash: string } | null>(null);
  const fee = ASSETS[asset].minUnshieldFee;
  const max = maxSpendable(w.state ?? undefined, asset);
  const maxOut = max > fee ? max - fee : 0n;
  let typed: bigint | null = null;
  try { typed = amount.trim() ? parseAmount(amount, asset) : null; } catch { typed = null; }
  const notes = noteCount(w.state ?? undefined, asset);
  const blocked = typed !== null && splitBlocks(w.state ?? undefined, asset, typed + fee);

  const doCombine = async () => {
    setErr(null);
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const r = await op.run(
      [{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Combine two notes on this device" }, { id: "submit", label: "Submit through the testnet sponsor" }, { id: "final", label: "Update your balance" }],
      (rep) => combine(w.wallet!, relayer, asset, rep),
    );
    if (r) { await w.log({ kind: "combine", asset, hash: r.hash }); w.refresh(); op.reset(); }
  };

  const start = async () => {
    setErr(null);
    const problem = evmAddressProblem(to, "sei");
    if (problem) return setErr(problem);
    let v: bigint;
    try { v = parseAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
    if (v > maxOut) {
      if (splitBlocks(w.state ?? undefined, asset, v + fee)) return setErr(`This amount is split across ${noteCount(w.state ?? undefined, asset)} notes. One withdrawal can spend two.`);
      return setErr(maxOut === 0n ? `Not enough ${ASSETS[asset].symbol} to cover the relayer fee.` : `You can withdraw up to ${fmt(maxOut, asset)} ${ASSETS[asset].symbol} at once (after the fee).`);
    }
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const r = await op.run(
      [{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Prove the withdrawal on this device" }, { id: "submit", label: "Submit through the testnet relayer" }, { id: "final", label: "Update your balance" }],
      (rep) => withdraw(w.wallet!, relayer, asset, v, to.trim() as Hex, rep),
    );
    if (r) { await w.log({ kind: "withdraw", asset, amount: v.toString(), hash: r.hash, to: short(to.trim(), 4) }); w.refresh(); setResult({ hash: r.hash }); }
  };
  if (op.steps) return (
    <>
      <Top title="Withdraw" onBack={op.running ? undefined : () => { op.reset(); setResult(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result ? "Withdrawn" : op.error ? "Withdrawal stopped" : "Withdrawing"}</h2>
        {op.view}
        {result ? (
          <div className="result">
            <Success />
            <p className="big">{amount} {ASSETS[asset].symbol} sent to {short(to.trim())}.</p>
            <p className="muted">This is public. Which notes paid for it isn&apos;t. <a href={txUrl(result.hash)}>View the transaction</a>.</p>
            <button className="btn block" onClick={back}>Done</button>
          </div>
        ) : op.error && !op.running ? (
          <>
            {/two notes/i.test(op.error.message) && blocked ? <button className="btn block" onClick={doCombine}>Combine notes</button> : null}
            <button className="btn ghost block" onClick={() => op.reset()}>Back to the form</button>
          </>
        ) : null}
      </div></div>
    </>
  );
  return (
    <>
      <Top title="Withdraw" onBack={back} />
      <div className="app-col"><div className="screen">
        {seg}<p className="intro">Move money out of the pool to any Sei address. The withdrawal is public: recipient, asset and amount. Use a fresh address and a round amount, and leave time after your deposit.</p>
        <AssetSeg value={asset} onChange={(a) => { setAsset(a); setAmount(""); }} />
        <AmountField asset={asset} value={amount} onChange={setAmount} max={notes > 2 ? (hiddenBalance(w.state ?? undefined, asset) > fee ? hiddenBalance(w.state ?? undefined, asset) - fee : 0n) : maxOut} help={<>Relayer fee: {fmt(fee, asset)} {ASSETS[asset].symbol}, taken from your private Sei balance. A private payment has no fee. This one is only for leaving the pool.</>} />
        <div className="field">
          <label htmlFor="wto">To (Sei EVM address)</label>
          <input id="wto" className="input mono" style={{ fontFamily: "var(--mono)", fontSize: "0.9375rem" }} placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <div className="chips">
            <button className="chip" type="button" onClick={async () => { try { setTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            {w.entry ? <button className="chip" type="button" onClick={() => setTo(w.entry!.address)}>My funding account</button> : null}
          </div>
          {to.trim() && evmAddressProblem(to, "sei") ? <p className="field err" role="alert">{evmAddressProblem(to, "sei")}</p> : null}
          {w.entry && to.trim().toLowerCase() === w.entry.address.toLowerCase() ? <p className="help" style={{ color: "var(--amber)" }}>Your funding account made your deposits, so withdrawing to it links them publicly.</p> : null}
        </div>
        {notes > 2 && !blocked ? <p className="tiny">Your {ASSETS[asset].symbol} is split across {notes} notes. One withdrawal can use two, after the fee.</p> : null}
        {blocked ? <p className="field err" role="alert">This amount is split across {notes} notes. One withdrawal can spend two. Combine the largest two, then withdraw again.</p> : err ? <p className="field err" role="alert">{err}</p> : null}
        {blocked
          ? <button className="btn block" onClick={doCombine}>Combine notes</button>
          : <button className="btn block" onClick={start} disabled={!w.state}>Withdraw</button>}
      </div></div>
    </>
  );
}

// ------------------------------------------------------------------ activity
export function ActivityScreen({ back }: { back: () => void }) {
  const w = useWallet();
  const auto = useAuto();
  const op = useOp();
  const [toast, say] = useToast();
  const [filter, setFilter] = useState<"all" | ChainChoice>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const txs = useMemo(() => (w.state ? txIndex(CONTRACTS.pool) : new Map()), [w.state]);

  type EvmChain = "sei" | "base" | "elysium" | "bnb" | "celo";
  const states: Record<EvmChain, typeof w.state> = { sei: w.state, base: w.baseState, elysium: w.elysiumState, bnb: w.bnbState, celo: w.celoState };
  const deposits = (Object.keys(states) as EvmChain[])
    .flatMap((chain) => (states[chain]?.deposits.filter((d) => d.mine) ?? []).map((d) => ({ chain, d })))
    .filter((x) => filter === "all" || filter === x.chain);
  const links = (Object.keys(states) as EvmChain[])
    .flatMap((chain) => (states[chain]?.notes.filter((n) => n.kind === "link") ?? []).map((n) => ({ chain, n })))
    .filter((x) => filter === "all" || filter === x.chain);
  const stellarLinks = w.activity.filter((a) => a.chain === "stellar" && a.kind === "link" && a.link)
    .filter(() => filter === "all" || filter === "stellar");
  const notes = (Object.keys(states) as EvmChain[])
    .flatMap((chain) => (states[chain]?.notes.filter((n) => n.kind === "note" && !n.spent && n.note.amount > 0n) ?? []).map((n) => ({ chain, n })))
    .filter((x) => filter === "all" || filter === x.chain);
  const feed = w.activity.filter((a) => filter === "all" || (a.chain ?? "sei") === filter);
  const linkCount = links.length + stellarLinks.length;

  const doRefund = async (id: bigint) => {
    if (!w.entry) return;
    const dep = w.state?.deposits.find((x) => x.mine && x.id === id);
    if (dep) auto.suppressAuto("sei", Number(dep.assetId), dep.amount);
    setBusy("r" + id);
    const r = await op.run([{ id: "submit", label: "Refund from your funding account" }, { id: "final", label: "Update" }], (rep) => refund(w.wallet!, { kind: "entry", account: w.entry! }, id, rep));
    if (r) { await w.log({ kind: "refund", asset: Number(dep?.assetId) as AssetId, amount: dep?.amount.toString(), hash: r.hash }); w.refresh(); say("Refunded. Auto-shield is paused for this amount — shield it manually in Add when ready"); op.reset(); }
    setBusy(null);
  };
  const doApprove = async (chain: EvmChain, id: bigint) => {
    setBusy("a" + chain + id);
    try {
      const pool = chain === "base" ? BASE_CONTRACTS.pool : chain === "elysium" ? ELYSIUM_CONTRACTS.pool : chain === "bnb" ? BNB_CONTRACTS.pool : chain === "celo" ? CELO_CONTRACTS.pool : CONTRACTS.pool;
      const cs = depositCommitments(pool, id);
      if (!cs) throw new OpError("Couldn't find this deposit's record. Sync and try again.");
      say("Asking for approval…");
      if (chain === "base") await requestBaseApproval(id, cs);
      else if (chain === "elysium") await requestElysiumApproval(id, cs);
      else if (chain === "bnb") await requestBnbApproval(id, cs);
      else if (chain === "celo") await requestCeloApproval(id, cs);
      else await requestApproval(id, cs);
      await w.sync();
      say("Approved");
    } catch (e) { const x = explain(e); say(x.hint ? `${x.message} ${x.hint}` : x.message); }
    setBusy(null);
  };
  const reclaim = async (chain: EvmChain, n: (typeof links)[number]["n"]) => {
    const url = linkUrlForChain(n, chain);
    if (!url) return;
    setBusy("l" + chain + n.leafIndex);
    const defs = [{ id: "find", label: "Find the link's note" }, { id: "prove", label: "Prove on this device" }, { id: "submit", label: "Submit" }, { id: "final", label: "Update" }];
    let r: { status: string; hash?: string } | null = null;
    if (chain === "base" && w.baseWallet) r = (await op.run(defs, (rep) => claimBaseLink(w.baseWallet!, parseLink(url), rep))) ?? null;
    else if (chain === "elysium" && w.elysiumWallet) r = (await op.run(defs, (rep) => claimElysiumLink(w.elysiumWallet!, parseLink(url), rep))) ?? null;
    else if (chain === "bnb" && w.bnbWallet) r = (await op.run(defs, (rep) => claimBnbLink(w.bnbWallet!, parseLink(url), rep))) ?? null;
    else if (chain === "celo" && w.celoWallet) r = (await op.run(defs, (rep) => claimCeloLink(w.celoWallet!, parseLink(url), rep))) ?? null;
    else if (chain === "sei") {
      let relayer: Hex;
      try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { setBusy(null); return say(explain(e).message); }
      r = (await op.run(defs, (rep) => claimLink(w.wallet!, relayer, parseLink(url), rep))) ?? null;
    }
    if (r?.status === "claimed") { await w.log({ kind: "reclaim", asset: Number(n.note.tokenId) as AssetId, amount: n.note.amount.toString(), hash: r.hash, chain }); w.refresh(); if (chain === "base") w.refreshBase(); if (chain === "elysium") w.refreshElysium(); if (chain === "bnb") w.refreshBnb(); if (chain === "celo") w.refreshCelo(); say(`Back in your private ${CHAIN_NAME[chain]} balance`); op.reset(); }
    else if (r?.status === "already-claimed") { say("Too late: the link was claimed."); await w.sync(); op.reset(); }
    setBusy(null);
  };
  const reclaimStellar = async (a: Activity) => {
    if (!a.link || !w.address) return;
    setBusy("ls" + a.at);
    const r = await op.run(
      [{ id: "find", label: "Find the link's note" }, { id: "final", label: "Take it back into your private Stellar balance" }],
      (rep) => getStellarAdapter().claimStellarLink({ ctx: { batinAddress: w.address! }, linkUrl: a.link!, report: (s, st, d) => rep(s === "sync" ? "find" : "final", st, d) }),
    );
    if (r?.status === "claimed") { await w.log({ kind: "reclaim", asset: a.asset, amount: a.amount, hash: r.hash, chain: "stellar" }); w.refreshStellar(); say("Back in your private Stellar balance"); op.reset(); }
    else if (r?.status === "already-claimed") { say("Too late: the link was claimed."); op.reset(); }
    else if (r) { say("Couldn't take it back yet. The link is unchanged."); op.reset(); }
    setBusy(null);
  };

  return (
    <>
      <Top title="Activity" onBack={back} right={<button className="iconbtn" aria-label="Sync" onClick={() => w.sync()}><IconSync /></button>} />
      <div className="app-col"><div className="screen">
        {op.steps && op.running ? op.view : op.error ? op.view : null}
        <div className="seg" role="group" aria-label="Filter by chain">
          {(["all", "sei", "base", "stellar", "elysium", "bnb", "celo"] as const).map((c) => (
            <button key={c} type="button" aria-pressed={filter === c} onClick={() => setFilter(c)}>{c === "all" ? "All" : <><ChainMark chain={c} size={18} /> {CHAIN_NAME[c]}</>}</button>
          ))}
        </div>
        <div className="h-sec"><h3>On this device</h3></div>
        <ActivityList items={feed} />
        {filter === "all" ? <RequestList /> : null}

        <div className="h-sec"><h3>Deposits</h3>{deposits.length ? <span className="count">{deposits.length}</span> : null}</div>
        {deposits.length ? (
          <ul className="list act-list">
            {[...deposits].reverse().map(({ chain, d }) => {
              const a = Number(d.assetId) as AssetId;
              const h = chain === "sei" ? txs.get("dep:" + d.id.toString()) : undefined;
              return (
                <li key={chain + String(d.id)}>
                  <AssetMark chain={chain} sym={ASSETS[a].symbol} size={38} />
                  <span className="t">Deposit #{String(d.id)} · {CHAIN_NAME[chain]}</span>
                  <span className="v"><Amount v={d.amount} a={a} /></span>
                  <span className="s">
                    <span className={`pill ${d.state === "approved" ? "ok" : d.state === "pending" ? "wait" : ""}`}>{d.state === "approved" ? "Approved" : d.state === "pending" ? "Arriving — waiting for approval" : d.state === "refunded" ? "Refunded" : d.state}</span>
                    {h ? <> · <a href={txUrl(h)}>Seiscan</a></> : null}
                  </span>
                  {d.state === "pending" ? (
                    <span className="x">
                      <button className="btn ghost sm" disabled={!!busy} onClick={() => doApprove(chain, d.id)}>{busy === "a" + chain + d.id ? "Asking…" : "Ask for approval"}</button>
                      {chain === "sei" && w.entry && d.depositor.toLowerCase() === w.entry.address.toLowerCase()
                        ? <button className="btn danger sm" disabled={!!busy} onClick={() => doRefund(d.id)}>{busy === "r" + d.id ? "Refunding…" : "Refund"}</button>
                        : <span className="tiny">Only the depositing account can refund it.</span>}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : <p className="empty">No deposits from this wallet{filter === "all" ? "" : ` on ${CHAIN_NAME[filter]}`} yet.</p>}

        <div className="h-sec"><h3>Links and QR cash you sent</h3>{linkCount ? <span className="count">{linkCount}</span> : null}</div>
        {linkCount ? (
          <ul className="list act-list">
            {[...links].reverse().map(({ chain, n }) => {
              const a = Number(n.note.tokenId) as AssetId;
              const url = linkUrlForChain(n, chain);
              return (
                <li key={chain + n.leafIndex}>
                  <AssetMark chain={chain} sym={ASSETS[a].symbol} size={38} />
                  <span className="t">Payment link · {CHAIN_NAME[chain]}</span>
                  <span className="v"><Amount v={n.note.amount} a={a} /></span>
                  <span className="s"><span className={`pill ${n.spent ? "ok" : "wait"}`}>{n.spent ? "Claimed" : "Not claimed yet"}</span></span>
                  {!n.spent && url ? (
                    <span className="x">
                      <button className="btn ghost sm" onClick={async () => { const r = await shareText({ url, title: "A private payment for you" }); if (r === "copied") say("Copied"); }}><IconShare className="ic" /> Share again</button>
                      <button className="btn ghost sm" disabled={!!busy} onClick={() => reclaim(chain, n)}>{busy === "l" + chain + n.leafIndex ? "Taking back…" : "Take back"}</button>
                    </span>
                  ) : null}
                </li>
              );
            })}
            {stellarLinks.map((a) => (
              <li key={"stellar" + a.at}>
                <AssetMark chain="stellar" sym={a.asset ? ASSETS[a.asset].symbol : "USDC"} size={38} />
                <span className="t">Payment link · Stellar</span>
                <span className="v">{a.amount && a.asset ? <Amount v={BigInt(a.amount)} a={a.asset} /> : null}</span>
                <span className="s"><span className="pill wait">Sent from this device</span></span>
                <span className="x">
                  <button className="btn ghost sm" onClick={async () => { const r = await shareText({ url: a.link!, title: "A private payment for you" }); if (r === "copied") say("Copied"); }}><IconShare className="ic" /> Share again</button>
                  <button className="btn ghost sm" disabled={!!busy} onClick={() => reclaimStellar(a)}>{busy === "ls" + a.at ? "Taking back…" : "Take back"}</button>
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="empty">No links yet. Payments you send as a link or QR cash note, from any chain, show here until claimed, and you can take any of them back.</p>}

        <div className="h-sec"><h3>What your balance is made of</h3>{notes.length ? <span className="count">{notes.length}</span> : null}</div>
        {notes.length ? (
          <ul className="list notes act-list">
            {notes.map(({ chain, n }) => (
              <li key={chain + n.leafIndex}>
                <AssetMark chain={chain} sym={ASSETS[Number(n.note.tokenId) as AssetId].symbol} size={38} />
                <span className="t">Note <span className="mono">#{n.leafIndex}</span> · {CHAIN_NAME[chain]}</span>
                <span className="v"><Amount v={n.note.amount} a={Number(n.note.tokenId) as AssetId} /></span>
              </li>
            ))}
          </ul>
        ) : <p className="empty">No unspent notes.</p>}
        <p className="tiny">Each note is readable only with your view key. The device log is encrypted with a key from your seed and isn&apos;t in the backup. After a restore, the chain scans above are the full record.</p>
      </div></div>
      {toast}
    </>
  );
}

// ------------------------------------------------------------------ settings
export function Settings({ back }: { back: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [confirm, setConfirm] = useState("");
  const [pub, setPub] = useState<{ sei: bigint; usdc: bigint } | null>(null);
  const auto = useAuto();
  useEffect(() => { if (w.entry) publicBalances(w.client, w.entry.address as Hex).then(setPub).catch(() => {}); }, [w.entry, w.client]);
  const doCombine = async (a: AssetId) => {
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return say(explain(e).message); }
    const r = await op.run([{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Prove on this device" }, { id: "submit", label: "Submit" }, { id: "final", label: "Update" }], (rep) => combine(w.wallet!, relayer, a, rep));
    if (r) { await w.log({ kind: "combine", asset: a, hash: r.hash }); w.refresh(); say("Combined"); op.reset(); }
  };
  return (
    <>
      <Top title="Settings" onBack={back} />
      <div className="app-col"><div className="screen">
        {op.steps ? op.view : null}
        <section className="field">
          <div className="h-sec"><h3>Backup</h3></div>
          <PasskeyBackupFlow say={say} />
          <p className="help">{w.vault?.backupSavedAt ? `Backup file last saved ${new Date(w.vault.backupSavedAt).toLocaleString()}.` : "Backup file not saved yet."} The file holds your seed, sealed with your backup passphrase{w.vault?.passkey ? " (and your passkey)" : ""}. Keep it too: it is the way back if every passkey device is lost.</p>
          <BackupFlow onSaved={() => { w.markBackupSaved(); say("Backup saved"); }} say={say} />
        </section>
        <section className="field">
          <div className="h-sec"><h3>Unlock</h3></div>
          <p className="help">
            {w.vault?.passkey?.madeHere ? "Passkey on this phone" : w.vault?.passkey ? "Passkey from your backup (works here only if it synced to this phone)" : "Passphrase only"}
            {w.vault?.passkey && w.vault?.passWrapped ? ", backup passphrase as fallback." : "."} The app locks itself after 10 minutes in the background.
          </p>
          {!w.vault?.passkey?.madeHere ? <AddPasskeyButton say={say} /> : null}
          <button className="btn ghost block" onClick={() => w.lock()}>Lock now</button>
        </section>
        <section className="field">
          <div className="h-sec"><h3>Deposit addresses</h3></div>
          <p className="help"><strong>Your shield address.</strong> On Sei, Base, Stellar, Elysium, BNB and Celo, send normal USDC from any exchange or wallet to the shield address and it lands private automatically, Batin closed. Money is public until it shields; public balances are never counted as private.</p>
          <label className="check"><input type="checkbox" checked={auto.enabled} onChange={(e) => auto.setEnabled(e.target.checked)} /> Move money that arrives on any chain into my private balance automatically</label>
          <FundingCard compact say={say} />
          {SOLVER_URL ? <DepositCard chain="base" say={say} compact /> : null}
          {STELLAR_ENABLED ? <DepositCard chain="stellar" say={say} compact /> : null}
          {ELYSIUM_ENABLED ? <DepositCard chain="elysium" say={say} compact /> : null}
            {BNB_ENABLED ? <DepositCard chain="bnb" say={say} compact /> : null}
            {CELO_ENABLED ? <DepositCard chain="celo" say={say} compact /> : null}
        </section>
        {([1, 2] as AssetId[]).some((a) => noteCount(w.state ?? undefined, a) > 2) ? (
          <section className="field">
            <div className="h-sec"><h3>Combine notes</h3></div>
            <p className="help">A payment can spend two notes. Combining merges your two largest into one, privately.</p>
            {([1, 2] as AssetId[]).filter((a) => noteCount(w.state ?? undefined, a) > 2).map((a) => (
              <button key={a} className="btn ghost block" disabled={op.running} onClick={() => doCombine(a)}>Combine {ASSETS[a].symbol} ({noteCount(w.state ?? undefined, a)} notes)</button>
            ))}
          </section>
        ) : null}
        <Records say={say} />
        <section className="field">
          <div className="h-sec"><h3>Network</h3></div>
          <dl className="kv">
            <dt>Chain</dt><dd>{NETWORK.name} ({NETWORK.chainId})</dd>
            <dt>Pool</dt><dd className="mono"><a href={addr(CONTRACTS.pool)}>{short(CONTRACTS.pool)}</a></dd>
            <dt>Relayer</dt><dd className="mono">{w.relayer ? <a href={addr(w.relayer.relayer)}>{short(w.relayer.relayer)}</a> : w.relayerError ?? "…"}</dd>
            <dt>Synced to</dt><dd>{w.info ? w.info.latest.toLocaleString("en-US") : "—"}</dd>
          </dl>
          <p className="tiny"><Link href="/docs/threat-model">What the relayer and approval service can and can&apos;t do</Link></p>
          <p className="help">Used Batin before 27 Nov 2026? That balance is still in the previous pool ({short(LEGACY_POOL.pool)}) and doesn&apos;t show here. Nothing was lost. <Link href="/docs/contracts#retired-pool-until-27-nov-2026">How to get it out</Link></p>
        </section>
        <section className="field danger-zone">
          <div className="h-sec"><h3>Remove from this device</h3></div>
          <p className="help">Deletes the sealed seed and local caches from this browser. Your money stays in the pool; you can restore it with your passkey backup, or your backup file and passphrase. Type <strong>remove</strong> to confirm.</p>
          <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type remove to confirm" autoCapitalize="off" />
          <button className="btn danger block" disabled={confirm.trim().toLowerCase() !== "remove"} onClick={() => w.forget()}>Remove wallet</button>
        </section>
        <p className="tiny">Batin testnet app. Unaudited. The proving key comes from a single-operator test setup. <Link href="/docs">Docs</Link> · <Link href="/docs/licences">Licences</Link></p>
        <p className="tiny">Chain and token logos belong to their respective projects and issuers. Batin uses them only to name chains and assets; none of them endorses Batin.</p>
      </div></div>
      {toast}
    </>
  );
}

// ------------------------------------------------------------------ claim (used by /c)
export function useClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string } | null>(null);
  const start = async () => {
    if (!link || !w.wallet) return;
    setRes(null);
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { setRes({ status: "error" }); return; }
    const r = await op.run([{ id: "find", label: "Find the payment in the pool" }, { id: "prove", label: "Prove the claim on this device" }, { id: "submit", label: "Submit through the testnet sponsor" }, { id: "final", label: "Add it to your balance" }], (rep) => claimLink(w.wallet!, relayer, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") { await w.log({ kind: "claim", asset: Number(link.tokenId) as AssetId, amount: link.amount.toString(), hash: r.hash }); w.refresh(); }
    }
  };
  return { op, res, start };
}

/**
 * Claiming a Base link (used by /c). Never auto-started: the claim screen
 * calls one of these only on an explicit tap. Private lands in the private
 * Base balance in one sponsored proof. Public is two sponsored proofs —
 * claim into the private Base balance, then withdraw the full amount to the
 * public Base address — so if the withdrawal step fails, the money is safe
 * in the private Base balance and can be withdrawn from the home screen.
 */
export function useBaseClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);

  const claimDefs = [
    { id: "find", label: "Find the payment in the Base pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the Base gas, testnet)" },
    { id: "final", label: "Add it to your private Base balance" },
  ];

  const startPrivate = async () => {
    if (!link || !w.baseWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimBaseLink(w.baseWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: r.hash, note: "private Base balance", chain: "base" });
        w.refreshBase();
      }
    }
  };

  const startPublic = async (recipient: string) => {
    if (!link || !w.baseWallet) return;
    const to = recipient.trim() as Hex;
    // Validate before claiming: a bad address must not strand the claim
    // half-done (the money would still be safe privately, but why).
    const problem = evmAddressProblem(to, "base");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the Base pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (sponsored)" },
        { id: "wfinal", label: "Update your Base balance" }],
      async (rep) => {
        const c = await claimBaseLink(w.baseWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: c.hash, note: "private Base balance", chain: "base" });
        w.refreshBase();
        // withdrawBase reports sync/prove/submit/final; map onto the second half.
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawBase(w.baseWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail));
        await w.log({ kind: "withdraw", asset: 2, amount: link.amount.toString(), hash: out.hash, to: short(to, 4), note: "private Base balance", chain: "base" });
        w.refreshBase();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };

  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}
export { linkCommitment };

/**
 * Claiming an Elysium link (used by /c). Never auto-started. Private lands
 * in the private Elysium balance; public is claim-then-withdraw, so a failed
 * withdrawal leaves the money safe privately. MockUSDC has no value.
 */
export function useElysiumClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);
  const claimDefs = [
    { id: "find", label: "Find the payment in the Elysium pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the Elysium gas, testnet)" },
    { id: "final", label: "Add it to your private Elysium balance" },
  ];
  const startPrivate = async () => {
    if (!link || !w.elysiumWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimElysiumLink(w.elysiumWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: r.hash, note: "private Elysium balance", chain: "elysium" });
        w.refreshElysium();
      }
    }
  };
  const startPublic = async (recipient: string) => {
    if (!link || !w.elysiumWallet) return;
    const to = recipient.trim() as Hex;
    const problem = evmAddressProblem(to, "elysium");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the Elysium pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (sponsored)" },
        { id: "wfinal", label: "Update your Elysium balance" }],
      async (rep) => {
        const c = await claimElysiumLink(w.elysiumWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: c.hash, note: "private Elysium balance", chain: "elysium" });
        w.refreshElysium();
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawElysium(w.elysiumWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail));
        await w.log({ kind: "withdraw", asset: 2, amount: link.amount.toString(), hash: out.hash, to: short(to, 4), note: "private Elysium balance", chain: "elysium" });
        w.refreshElysium();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };
  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}

/**
 * Claiming an Bnb link (used by /c). Never auto-started. Private lands
 * in the private BNB balance; public is claim-then-withdraw, so a failed
 * withdrawal leaves the money safe privately. MockUSDC has no value.
 */
export function useBnbClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);
  const claimDefs = [
    { id: "find", label: "Find the payment in the BNB pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the BNB gas, testnet)" },
    { id: "final", label: "Add it to your private BNB balance" },
  ];
  const startPrivate = async () => {
    if (!link || !w.bnbWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimBnbLink(w.bnbWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: r.hash, note: "private BNB balance", chain: "bnb" });
        w.refreshBnb();
      }
    }
  };
  const startPublic = async (recipient: string) => {
    if (!link || !w.bnbWallet) return;
    const to = recipient.trim() as Hex;
    const problem = evmAddressProblem(to, "bnb");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the BNB pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (sponsored)" },
        { id: "wfinal", label: "Update your BNB balance" }],
      async (rep) => {
        const c = await claimBnbLink(w.bnbWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: c.hash, note: "private BNB balance", chain: "bnb" });
        w.refreshBnb();
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawBnb(w.bnbWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail));
        await w.log({ kind: "withdraw", asset: 2, amount: link.amount.toString(), hash: out.hash, to: short(to, 4), note: "private BNB balance", chain: "bnb" });
        w.refreshBnb();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };
  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}


/**
 * Claiming a Celo link (used by /c). Never auto-started. Private lands
 * in the private Celo balance; public is claim-then-withdraw, so a failed
 * withdrawal leaves the money safe privately. MockUSDC has no value.
 */
export function useCeloClaim(link: ReturnType<typeof parseLink> | null) {
  const w = useWallet();
  const op = useOp();
  const [res, setRes] = useState<{ status: string; hash?: string; claimHash?: string; message?: string } | null>(null);
  const claimDefs = [
    { id: "find", label: "Find the payment in the Celo pool" },
    { id: "prove", label: "Prove the claim on this device" },
    { id: "submit", label: "Submit (Batin pays the Celo gas, testnet)" },
    { id: "final", label: "Add it to your private Celo balance" },
  ];
  const startPrivate = async () => {
    if (!link || !w.celoWallet) return;
    setRes(null);
    const r = await op.run(claimDefs, (rep) => claimCeloLink(w.celoWallet!, link, rep));
    if (r) {
      setRes({ status: r.status, hash: r.status === "claimed" ? r.hash : undefined });
      if (r.status === "claimed") {
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: r.hash, note: "private Celo balance", chain: "celo" });
        w.refreshCelo();
      }
    }
  };
  const startPublic = async (recipient: string) => {
    if (!link || !w.celoWallet) return;
    const to = recipient.trim() as Hex;
    const problem = evmAddressProblem(to, "celo");
    if (problem) {
      setRes({ status: "bad-address", message: problem });
      return;
    }
    setRes(null);
    let claimHash: string | undefined;
    const r = await op.run(
      [...claimDefs,
        { id: "wsync", label: "Read the Celo pool again" },
        { id: "wprove", label: "Prove the withdrawal on this device" },
        { id: "wsubmit", label: "Submit the withdrawal (sponsored)" },
        { id: "wfinal", label: "Update your Celo balance" }],
      async (rep) => {
        const c = await claimCeloLink(w.celoWallet!, link, rep);
        if (c.status !== "claimed") return { status: c.status as string };
        claimHash = c.hash;
        await w.log({ kind: "claim", asset: 2, amount: link.amount.toString(), hash: c.hash, note: "private Celo balance", chain: "celo" });
        w.refreshCelo();
        const map = { sync: "wsync", prove: "wprove", submit: "wsubmit", final: "wfinal" } as const;
        const out = await withdrawCelo(w.celoWallet!, link.amount, to, (id, state, detail) => rep(map[id as keyof typeof map] ?? id, state, detail));
        await w.log({ kind: "withdraw", asset: 2, amount: link.amount.toString(), hash: out.hash, to: short(to, 4), note: "private Celo balance", chain: "celo" });
        w.refreshCelo();
        return { status: "withdrawn", hash: out.hash as string };
      },
    );
    if (r) setRes({ status: r.status, hash: "hash" in r ? r.hash : undefined, claimHash });
    else if (claimHash) setRes({ status: "claimed-not-withdrawn", claimHash });
  };
  return { op, res, startPrivate, startPublic, reset: () => { op.reset(); setRes(null); } };
}

