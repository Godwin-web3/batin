"use client";
import { useState } from "react";
import { duePayday } from "@/lib/wallet/payroll";
import { evmAddressProblem, parseDestination } from "@/lib/wallet/address";
import Link from "next/link";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, AmountField, AssetMark, useToast, short, haptic, TokenLogo, CountUp, Skeleton } from "../ui";
import { IconIn, IconOut, IconSend, IconReceive, IconGear, IconEye, IconConceal, IconLink, IconMenu, IconTeam, IconChevron, IconScan, IconBook, IconLock, IconList } from "../icons";
import { useMenu } from "../Sidebar";
import { Wordmark } from "@/components/Brand";
import { FundingCard, BackupNudge, BackupStatus } from "../Funding";
import { useAuto } from "../AutoShield";
import { DepositCard, DepositTrackerBanner } from "../Deposit";
import { AddPasskeyNotice } from "../Onboarding";
import { fmt, parseAmount, maxSpendable, deposit, withdraw, refund, explain, withdrawBase } from "@/lib/wallet/engine";
import { ASSETS, baseTxUrl, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, type AssetId } from "@/lib/config";
import { StellarBalanceCard } from "../Stellar";
import { fmtStellar, stellar7ToUsdc6 } from "@/lib/wallet/stellar-adapter";
import { ElysiumBalanceCard } from "../Elysium";
import { BNBBalanceCard } from "../Bnb";
import type { Activity } from "@/lib/wallet/activity";
import { merchantRequestFor, formatMerchantRequest, phoneLookupId } from "@batin/sdk";
import { CHAIN_NAME, chainAvailable, SyncLine } from "./shared";
import type { View, Go, ChainChoice, GoChain, AssetRow } from "./shared";
import { Receive } from "./Receive";
import { Add } from "./Add";
import { Send } from "./Send";
import { Withdraw } from "./Withdraw";
import { Settings } from "./Settings";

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
  // Unified total: real testnet USDC only. Elysium MockUSDC has no value and is never summed in.
  const parts = [seiUsdc, ...(SOLVER_URL ? [baseUsdc] : []), ...(STELLAR_ENABLED ? [stellarUsdc] : [])];
  const totalKnown = parts.every((p) => p !== null);
  const total = parts.reduce<bigint>((s, p) => s + (p ?? 0n), 0n);
  const anyMoney = total > 0n || bal(1) > 0n || (w.stellarBalance?.xlm ?? 0n) > 0n || (elysiumMock ?? 0n) > 0n || (bnbMock ?? 0n) > 0n;
  const empty = totalKnown && !anyMoney && pending.length === 0;
  const showFund = empty || !["watching", "off"].includes(auto.auto.s);
  const act = (v: View) => () => { haptic(); go(v); };
  // Send/Withdraw open on the chain holding the most USDC, never silently Sei.
  const richest: ChainChoice = ([["sei", seiUsdc], ["base", baseUsdc], ["stellar", stellarUsdc]] as [ChainChoice, bigint | null][])
    .filter(([c, v]) => chainAvailable(c) && v !== null)
    .sort((a, b) => (b[1]! > a[1]! ? 1 : -1))[0]?.[0] ?? "sei";
  const payday = w.payroll.schedule && w.payroll.draft?.trim() ? duePayday(w.payroll.schedule) : null;

  const pubBadge = (c: "base" | "elysium" | "stellar" | "bnb") => {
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
            {totalKnown ? "Across Sei, Base and Stellar. Elysium and BNB MockUSDC is test money and stays out of this total." : "Reading every pool before showing a total — no partial sums."}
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
        {row("payroll", IconTeam, "Payroll", "Pay a team privately in one go (Sei).")}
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



// ------------------------------------------------------------------ private Base balance
/** Second pool, same seed: USDC claimed "privately on Base" lives here, and can be sent, topped up, or withdrawn from here. */
export function BaseBalanceCard({ goChain }: { goChain: GoChain }) {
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
