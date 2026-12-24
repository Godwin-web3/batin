"use client";
import { useEffect, useState } from "react";
import { duePayday } from "@/lib/wallet/payroll";
import Link from "next/link";
import { useWallet } from "../WalletProvider";
import { Top, AssetMark, useToast, haptic, TokenLogo, CountUp, Skeleton } from "../ui";
import { IconIn, IconOut, IconSend, IconReceive, IconGear, IconEye, IconConceal, IconLink, IconMenu, IconTeam, IconChevron, IconScan, IconBook, IconLock, IconList } from "../icons";
import { useMenu } from "../Sidebar";
import { OfflineBar, HatSwitch } from "../chrome";
import { Lockup } from "@/components/Brand";
import { FundingCard, BackupNudge, BackupStatus } from "../Funding";
import { useAuto } from "../AutoShield";
import { DepositCard, DepositTrackerBanner } from "../Deposit";
import { AddPasskeyNotice } from "../Onboarding";
import { fmt, deposit, withdraw, refund, explain } from "@/lib/wallet/engine";
import { ASSETS, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, chainAssets, type AssetId, type ChainKey } from "@/lib/config";
import { sumUsdTotal, extraBalances, unlistedSymbol, unlistedNote } from "@/lib/wallet/asset-rows";
import { StellarBalanceCard } from "../Stellar";
import { fmtStellar, stellar7ToUsdc6 } from "@/lib/wallet/stellar-adapter";
import { ElysiumBalanceCard } from "../Elysium";
import { BNBBalanceCard } from "../Bnb";
import { CeloBalanceCard } from "../Celo";
import type { Activity } from "@/lib/wallet/activity";
import { merchantRequestFor, formatMerchantRequest, phoneLookupId, verifyHandleRecord, verifyPhoneRecord, normalizePhone } from "@batin/sdk";
import { checkDirectoryRecord, confirmPin, directoryWarning, classifyPayUrl } from "@/lib/wallet/redirection";
import { CHAIN_NAME, chainAvailable, SyncLine, when } from "./shared";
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

  // Per-asset balances per chain, driven by CHAIN_ASSETS. The unified
  // total is dollars only (USDC and USDG with real value): cNGN, USDC,
  // native assets and unknown ids never count (lib/wallet/asset-rows).
  const chainBalances: Record<ChainKey, Record<string, bigint> | null> = {
    sei: st ? st.balances : null,
    base: SOLVER_URL ? (w.baseState ? w.baseState.balances : null) : null,
    stellar: null, // Stellar balances are 7dp and shaped differently; handled below
    elysium: ELYSIUM_ENABLED ? (w.elysiumState ? w.elysiumState.balances : null) : null,
    bnb: BNB_ENABLED ? (w.bnbState ? w.bnbState.balances : null) : null,
    celo: CELO_ENABLED ? (w.celoState ? w.celoState.balances : null) : null,
    robinhood: ROBINHOOD_ENABLED ? (w.robinhoodState ? w.robinhoodState.balances : null) : null,
  };
  const chainOn: Record<ChainKey, boolean> = {
    sei: true, base: !!SOLVER_URL, stellar: STELLAR_ENABLED,
    elysium: ELYSIUM_ENABLED, bnb: BNB_ENABLED, celo: CELO_ENABLED, robinhood: ROBINHOOD_ENABLED,
  };
  const stellarUsdc6 = STELLAR_ENABLED ? (w.stellarBalance ? stellar7ToUsdc6(w.stellarBalance.usdc) : null) : null;
  const { total, known: totalKnown, partial: totalPartial } = sumUsdTotal([
    ...(Object.keys(chainBalances) as ChainKey[])
      .filter((c) => c !== "stellar" && chainOn[c])
      .flatMap((c) => chainAssets(c).map((a) => ({
        asset: a.asset, usdTotal: a.usdTotal, mock: a.mock,
        amount: chainBalances[c] ? (chainBalances[c]![String(a.asset)] ?? 0n) : null,
        failed: !!(c === "sei" ? w.syncError : c === "base" ? w.baseSyncError : c === "elysium" ? w.elysiumSyncError : c === "bnb" ? w.bnbSyncError : c === "celo" ? w.celoSyncError : w.robinhoodSyncError),
      }))),
    ...(STELLAR_ENABLED ? [{ asset: 2, usdTotal: true, amount: stellarUsdc6, failed: !!w.stellarSyncError }] : []),
  ]);
  const seiUsdc = st ? bal(2) : null;
  const baseUsdc = chainBalances.base ? (chainBalances.base["2"] ?? 0n) : null;
  const celoUsdc = chainBalances.celo ? (chainBalances.celo["2"] ?? 0n) : null;
  const anyMoney = total > 0n
    || (Object.keys(chainBalances) as ChainKey[]).some((c) => chainBalances[c] && Object.values(chainBalances[c]!).some((v) => v > 0n))
    || (w.stellarBalance?.usdc ?? 0n) > 0n || (w.stellarBalance?.xlm ?? 0n) > 0n;
  const empty = totalKnown && !anyMoney && pending.length === 0;
  // remember the confirmed total, so the next open shows it at once while every chain is read again
  useEffect(() => { if (totalKnown) w.rememberTotal(total); }, [totalKnown, total]); // eslint-disable-line react-hooks/exhaustive-deps
  const showFund = empty || !["watching", "off"].includes(auto.auto.s);
  const act = (v: View) => () => { haptic(); go(v); };
  // Send/Withdraw open on the chain holding the most USDC, never silently Sei.
  const richest: ChainChoice = ([["sei", seiUsdc], ["base", baseUsdc], ["stellar", stellarUsdc6], ["celo", celoUsdc]] as [ChainChoice, bigint | null][])
    .filter(([c, v]) => chainAvailable(c) && v !== null && v > 0n)
    .sort((a, b) => (b[1]! > a[1]! ? 1 : -1))[0]?.[0] ?? "sei";
  const payday = w.payroll.schedule && w.payroll.draft?.trim() ? duePayday(w.payroll.schedule) : null;

  const pubBadge = (c: "base" | "elysium" | "stellar" | "bnb" | "celo" | "robinhood", asset: AssetId, sym: string) => {
    const d = auto.chains[c];
    const pub = d.publicByAsset?.[asset] ?? (asset === 2 ? d.publicUsdc : null);
    if (pub === null || pub === undefined || pub === 0n) return undefined;
    return d.status === "shielding" || d.status === "gas" || d.status === "detected"
      ? `${fmt(pub, asset, 2)} ${sym} public. Shielding`
      : `${fmt(pub, asset, 2)} ${sym} public on deposit address`;
  };
  const CHAIN_LABEL: Record<ChainKey, string> = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium", bnb: "BNB", celo: "Celo", robinhood: "Robinhood" };
  const syncErr: Record<ChainKey, string | null> = {
    sei: w.syncError, base: w.baseSyncError, stellar: w.stellarSyncError,
    elysium: w.elysiumSyncError, bnb: w.bnbSyncError, celo: w.celoSyncError, robinhood: w.robinhoodSyncError,
  };
  const rows: AssetRow[] = (Object.keys(chainBalances) as ChainKey[]).flatMap((chain) => {
    const listed = chainAssets(chain);
    if (!chainOn[chain]) {
      // One unavailable row per chain, named for its first registry asset.
      const a = listed[0];
      return [{ key: chain, chain: chain as ChainChoice, title: `${a.symbol} · ${CHAIN_LABEL[chain]}`, sub: "Unavailable in this build. Any balance there is not shown, not gone", amount: null, sym: a.symbol, zero: false, unavailable: true }];
    }
    const out: AssetRow[] = listed.filter((a) => a.asset !== 1 && (!a.hidden || (chainBalances[chain]?.[String(a.asset)] ?? 0n) > 0n)).map((a) => { // native gas assets (SEI/XLM) are never balance rows
      const isStellar = chain === "stellar";
      const raw = isStellar
        ? (w.stellarBalance ? (a.asset === 2 ? w.stellarBalance.usdc : w.stellarBalance.xlm) : null)
        : chainBalances[chain] ? (chainBalances[chain]![String(a.asset)] ?? 0n) : null;
      const badge = chain !== "sei" ? pubBadge(chain, a.asset, a.symbol) : undefined;
      const arriving = chain === "sei"
        ? pending.filter((d) => Number(d.assetId) === a.asset).reduce((sum, d) => sum + d.amount, 0n)
        : 0n;
      const sub = syncErr[chain] ? "Couldn't sync. Tap to retry"
        : arriving > 0n ? `${fmt(arriving, a.asset, 2)} ${a.symbol} arriving. Waiting for approval, not spendable yet`
        : a.mock ? "Test money, no value · not in your total"
        : a.asset === 4 ? "Naira balance · not in your dollar total"
        : chain === "sei" && pending.length && a.asset === 2 ? `${pending.length} deposit${pending.length === 1 ? "" : "s"} waiting for approval`
        : `Private balance · ${CHAIN_LABEL[chain]}${chain === "base" || chain === "celo" ? " Sepolia" : chain === "sei" ? "" : " testnet"}`;
      return {
        key: `${chain}-${a.asset}`, chain: chain as ChainChoice,
        title: `${a.symbol} · ${CHAIN_LABEL[chain]}`, sub,
        amount: raw === null ? null : isStellar ? fmtStellar(raw) : fmt(raw, a.asset),
        sym: a.symbol, zero: chain !== "robinhood" && raw === 0n && !badge, badge, // Robinhood row always visible
      };
    });
    // Balances in assets this build doesn't list for the chain (cNGN
    // before its registry entry, unknown ids) still get a row: money is
    // never hidden, and never folded into the dollar total.
    if (chain !== "stellar") {
      for (const extra of extraBalances(chainBalances[chain] ?? undefined, listed.map((a) => a.asset))) {
        const sym = unlistedSymbol(extra.asset);
        out.push({
          key: `${chain}-x${extra.asset}`, chain: chain as ChainChoice,
          title: `${sym} · ${CHAIN_LABEL[chain]}`, sub: unlistedNote(extra.asset),
          amount: extra.asset >= 1 && extra.asset <= 4 ? fmt(extra.amount, extra.asset as AssetId) : extra.amount.toString(),
          sym, zero: false,
        });
      }
    }
    return out;
  });
  const visibleRows = rows.filter((r) => showEmpty || empty || !r.zero || r.unavailable);
  const hiddenCount = rows.length - visibleRows.length;

  return (
    <>
      <header className="app-top">
        <div className="bar">
          {menu ? <button className="iconbtn menu-only" aria-label="Open menu" aria-haspopup="dialog" onClick={menu} style={{ marginLeft: -12 }}><IconMenu /></button> : null}
          <Lockup className="wm lockup" />
          <span className="grow" />
          <HatSwitch />
          <span className="net" title="Testnet only. Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood">Testnet</span>
        </div>
      </header>
      <OfflineBar />
      <div className="app-col"><div className="screen home">
        <h1 className="visually-hidden">Your private Batin balance</h1>
        <div className="home-main">
        <section className="balance vault" aria-label="Unified private balance">
          <div className="vault-head">
            <p className="label">Private settlement balance <span className="only-you">Only you</span></p>
            <button type="button" className="vault-eye" aria-label={w.conceal ? "Show balances" : "Hide balances"} aria-pressed={w.conceal} onClick={() => { haptic(); w.setConceal(!w.conceal); }}>{w.conceal ? <IconEye /> : <IconConceal />}</button>
          </div>
          <div className="row lead">
            <TokenLogo a={2} size={36} />
            <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : totalKnown ? <CountUp v={total} a={2} /> : w.lastSeen ? <span className="was" title="Last confirmed total. Updating now.">{fmt(BigInt(w.lastSeen.total), 2)}</span> : <Skeleton w="9rem" h={34} r={8} />}</span>
            <span className="sym">USDC</span>
          </div>
          <p className="tiny" style={{ color: "var(--vault-muted)", margin: 0 }}>
            {!totalKnown && w.lastSeen ? `Last seen ${when(w.lastSeen.at).replace(/^(Just|Today)/, (m) => m.toLowerCase())}. Updating every chain now. ` : null}
            {totalKnown ? (totalPartial ? "One network couldn't sync, so this total may be missing it. Tap its row to retry." : null) : "Reading every network…"}
            {arrivingUsdc > 0n && !w.conceal ? <> <strong>{fmt(arrivingUsdc, 2, 2)} USDC on its way.</strong></> : null}
          </p>
          <SyncLine />
        </section>
        <div className="home-cta">
          <button className="btn" onClick={act("add")}><IconIn width={18} height={18} /> Add money</button>
          <button className="btn ghost" onClick={() => { haptic(); gc("withdraw", richest); }}><IconOut width={18} height={18} /> Withdraw</button>
        </div>
        <nav className="actions" aria-label="Quick actions">
          <button className="action" onClick={act("pay")}><span className="ab"><IconSend /></span>Pay</button>
          <button className="action" onClick={act("receive")}><span className="ab"><IconReceive /></span>Receive</button>
          <button className="action" onClick={act("request")}><span className="ab"><IconLink /></span>Request</button>
          <button className="action" onClick={act("scan")}><span className="ab"><IconScan /></span>Scan</button>
        </nav>
        <DepositTrackerBanner />
        {empty ? (
          <section className="slip empty-home" aria-label="Get test money">
            <b>Your balance is empty.</b>
            <p className="tiny">Get free test USDC from <a href="https://faucet.circle.com" rel="noreferrer">Circle&apos;s faucet</a>, sent to the receive address for that network. Old EVM shield addresses are paused, so do not send to one you saved earlier.</p>
            <button className="btn block" type="button" onClick={act("receive")}>Show my receive address</button>
          </section>
        ) : null}
        {w.inflight.some((r) => r.phase === "sending") ? <p className="sending-line" role="status"><span className="sync-dot" aria-hidden="true" /> Sending {w.inflight.filter((r) => r.phase === "sending").length === 1 ? "a payment" : `${w.inflight.filter((r) => r.phase === "sending").length} payments`}. <button type="button" className="textbtn" onClick={act("activity")}>See it in Activity</button></p> : null}
        {w.inflight.some((r) => r.phase === "unknown") ? <div className="notice rubric" role="status"><p><strong>{w.inflight.filter((r) => r.phase === "unknown").length === 1 ? "A payment isn't confirmed yet." : `${w.inflight.filter((r) => r.phase === "unknown").length} payments aren't confirmed yet.`}</strong> Check it in Activity before you send it again.</p><div className="row"><button className="btn ghost" onClick={act("activity")}>Open Activity</button></div></div> : null}
        {payday ? <div className="notice" role="status"><p><strong>Payday is due.</strong> Your team&apos;s pay is ready to send.</p><div className="row"><button className="btn ghost" onClick={act("payroll")}>Open payroll</button></div></div> : null}
        <div className="h-sec"><h3>Settled by network</h3></div>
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
        <p className="tiny"><Link href="/docs/privacy-limits">What stays private</Link></p>
        <BackupStatus onSettings={() => go("settings")} />
        <BackupNudge say={say} />
        {w.ambiguous.map((a) => (
          <div className="notice" role="status" key={`${a.asset}:${a.amount}`}>
            <p><strong>{a.notes === 1 ? "A payment" : `${a.notes} payments`} of {fmt(BigInt(a.amount), a.asset)} {ASSETS[a.asset].symbol} arrived</strong>, matching {a.requests} open requests. Cancel the one that wasn&apos;t paid, under Receive.</p>
          </div>
        ))}
        <AddPasskeyNotice say={say} />
        {pending.length ? (
          <div className="notice"><p><strong>{pending.length === 1 ? "A deposit is" : `${pending.length} deposits are`} waiting for approval.</strong></p>
            <div className="row"><button className="btn ghost" onClick={() => go("activity")}>See deposits</button></div></div>
        ) : null}
        {openLinks.length ? (
          <div className="notice"><p><strong>{openLinks.length === 1 ? "One link you sent hasn't" : `${openLinks.length} links you sent haven't`} been claimed.</strong></p>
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
export function PayHome({ go, payTo, payLink }: { go: Go; payTo: (to: string) => void; payLink?: () => void }) {
  const w = useWallet();
  const [input, setInput] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ name: string; url: string; fingerprint: string; verified: boolean; warning: string | null; pinKind: "handle" | "phone"; pinKey: string; address: string } | null>(null);
  const [external, setExternal] = useState<{ url: string; origin: string } | null>(null);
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
    if (!v) return setErr("Type an @name or a Batin address.");
    if (/^https?:\/\//i.test(v)) {
      const c = classifyPayUrl(v, location.origin);
      if (c.kind === "batin") { location.assign(c.path); return; }
      if (c.kind === "external") { setExternal({ url: c.url, origin: c.origin }); return; }
      return setErr("That link doesn't look usable. Paste a Batin payment link, @name or address.");
    }
    if (v.startsWith("$")) {
      setBusy(true);
      try {
        const j = await lookup("/api/handle/v1", { action: "lookup", handle: v.slice(1) });
        const check = checkDirectoryRecord("handle", j.handle, j.address,
          () => verifyHandleRecord(j.handle, j.displayName, j.address, j.sig));
        const req = merchantRequestFor(j.address, { name: j.displayName, purpose: `Payment to $${j.handle}` });
        setFound({ name: `${j.displayName} ($${j.handle})`, url: formatMerchantRequest(req, location.origin),
          fingerprint: check.fingerprint, verified: check.verified,
          warning: directoryWarning(check.verified, check.pin),
          pinKind: "handle", pinKey: j.handle, address: j.address });
      } catch (e) { setErr(explain(e).message); } finally { setBusy(false); }
      return;
    }
    if (/^\+?[\d\s-]{7,}$/.test(v)) {
      setBusy(true);
      try {
        const id = await phoneLookupId(v);
        const j = await lookup("/api/phone/v1", { action: "lookup", id });
        const check = checkDirectoryRecord("phone", normalizePhone(v), j.address,
          () => verifyPhoneRecord(id, j.address, j.sig));
        const req = merchantRequestFor(j.address, { purpose: "Phone payment" });
        setFound({ name: v, url: formatMerchantRequest(req, location.origin),
          fingerprint: check.fingerprint, verified: check.verified,
          warning: directoryWarning(check.verified, check.pin),
          pinKind: "phone", pinKey: normalizePhone(v), address: j.address });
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
          <input id="pay-to" className="input" placeholder="@name or batin1…" value={input}
            onChange={(e) => { setInput(e.target.value); setFound(null); }} autoCapitalize="off" autoCorrect="off" spellCheck={false}
            onKeyDown={(e) => { if (e.key === "Enter") void submit(); }} />
        </div>
        {err ? <p className="field err" role="alert">{err}</p> : null}
        {external ? (
          <div className="notice" role="alert"><p><strong>This link leaves Batin.</strong></p>
            <p className="tiny">It goes to <span className="mono">{external.origin}</span>, which is not Batin. A payment page there can ask for anything. Only continue if you trust that site.</p>
            <div className="row2">
              <button className="btn ghost" type="button" onClick={() => setExternal(null)}>Stay in Batin</button>
              <button className="btn" type="button" onClick={() => location.assign(external.url)}>Open {external.origin}</button>
            </div></div>
        ) : found ? (
          <div className="notice"><p>Pay <strong>{found.name}</strong>?</p>
            <p className="tiny">Fingerprint <span className="mono">{found.fingerprint}</span>{found.verified ? " · signature checked on this device" : " · unsigned record"}</p>
            {found.warning ? <p className="field err" role="alert">{found.warning}</p> : <p className="tiny">Check it&apos;s the right person.</p>}
            <button className="btn block" type="button" onClick={() => { confirmPin(found.pinKind, found.pinKey, found.address); location.assign(found.url); }}>Yes, pay {found.name}</button></div>
        ) : <button className="btn block" type="button" onClick={() => void submit()} disabled={busy}>{busy ? "Looking up…" : "Continue"}</button>}
        <button className="btn ghost block" type="button" onClick={() => go("scan")}><IconScan width={18} height={18} /> Scan QR code</button>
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
        <button type="button" className="rowlink" onClick={() => go("split")}><span className="rl-i"><IconTeam /></span><span className="rl-t"><b>Pay several people</b><small>Split a bill or pay helpers in one go. Each payment stays private.</small></span><IconChevron className="rl-c" /></button>
        <button type="button" className="rowlink" onClick={() => (payLink ? payLink() : go("send"))}><span className="rl-i"><IconLink /></span><span className="rl-t"><b>Payment link</b><small>For someone without Batin yet. They claim it, wallet created for them.</small></span><IconChevron className="rl-c" /></button>
        <button type="button" className="rowlink" onClick={() => go("cash")}><span className="rl-i"><IconScan /></span><span className="rl-t"><b>Cash note</b><small>Print or show a QR note. Whoever holds it can claim it.</small></span><IconChevron className="rl-c" /></button>
        <button type="button" className="rowlink" onClick={() => go("withdraw")}><span className="rl-i"><IconOut /></span><span className="rl-t"><b>To a public wallet</b><small>Withdraw to an exchange or external address. This part is public.</small></span><IconChevron className="rl-c" /></button>
      </div></div>
    </>
  );
}


// ------------------------------------------------------------------ more
/** Everything that is not daily pay/receive: Business, identity, cash notes, settings. */
export function MoreHome({ go, onBusiness }: { go: Go; onBusiness?: () => void }) {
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
        {row("cash", IconScan, "Cash notes", "Print or show a QR note. Whoever holds it can claim it.")}
        <button type="button" className="rowlink" onClick={() => { haptic(); onBusiness?.(); }}><span className="rl-i"><IconTeam /></span><span className="rl-t"><b>Switch to business</b><small>Collect and pay out from one private balance: till, checkout and payroll.</small></span><IconChevron className="rl-c" /></button>
        {row("exit", IconOut, "Emergency exit", "Get money out even if Batin's services are down. Try the $1 drill.")}
        {row("settings", IconGear, "Backup and settings", "Passkey backup, restore and wallet settings.")}
        <Link href="/docs" className="rowlink" style={{ textDecoration: "none" }}><span className="rl-i"><IconBook /></span><span className="rl-t"><b>Help and docs</b><small>How Batin works, its limits and testnet status.</small></span><IconChevron className="rl-c" /></Link>
        <button type="button" className="rowlink" onClick={() => w.lock()}><span className="rl-i"><IconLock /></span><span className="rl-t"><b>Lock</b><small>Lock Batin on this phone.</small></span><IconChevron className="rl-c" /></button>
        <p className="tiny">Testnet only. Use test funds.</p>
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
        {chain === "robinhood" ? <RobinhoodBalanceCard goChain={goChain} /> : null}
        {chain === "stellar" ? <StellarBalanceCard onSend={() => goChain("send", "stellar")} onAdd={() => goChain("add", "stellar")} /> : null}
        {chain === "sei" ? (
          <section className="balance" aria-label="Private Sei balance" style={{ display: "grid", gap: 8 }}>
            <div className="vault-head"><p className="label">Private balance · Sei</p>
              <button type="button" className="textbtn" onClick={() => w.sync()} disabled={w.syncing}>{w.syncing ? "Syncing…" : "Sync"}</button></div>
            <div className="row"><span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : w.state ? fmt(w.state.balances["2"] ?? 0n, 2) : "…"}</span><span className="sym">USDC</span></div>
            {chainAssets("sei").filter((a) => a.asset !== 2).map((a) => (w.state?.balances[String(a.asset)] ?? 0n) > 0n
              ? <p className="tiny" key={a.asset}>Plus {w.conceal ? "•••" : fmt(w.state!.balances[String(a.asset)] ?? 0n, a.asset)} {a.symbol} private{a.asset === 4 ? " · naira, not in your dollar total" : ""}. </p> : null)}
            {extraBalances(w.state?.balances, chainAssets("sei").map((a) => a.asset)).map((x) => (
              <p className="tiny" key={x.asset}>Plus {w.conceal ? "•••" : x.asset >= 1 && x.asset <= 4 ? fmt(x.amount, x.asset as AssetId) : x.amount.toString()} {unlistedSymbol(x.asset)} private · {unlistedNote(x.asset).toLowerCase()}. </p>
            ))}
            {(w.state?.deposits ?? []).filter((d) => d.mine && d.state === "pending" && Number(d.assetId) === 2).reduce((s, d) => s + d.amount, 0n) > 0n
              ? <p className="tiny" role="status"><strong>{fmt((w.state?.deposits ?? []).filter((d) => d.mine && d.state === "pending" && Number(d.assetId) === 2).reduce((s, d) => s + d.amount, 0n), 2, 2)} USDC arriving</strong>, waiting for approval.</p>
              : null}
            <p className="tiny">{w.syncError ? "Couldn't read the Sei pool just now. Your money is safe. Tap Sync to retry."
              : w.info ? null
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
  const bal = w.baseState?.balances["2"] ?? 0n;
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
      {chainAssets("base").filter((a) => a.asset !== 2).map((a) => (w.baseState?.balances[String(a.asset)] ?? 0n) > 0n
        ? <p className="tiny" key={a.asset}>Plus {w.conceal ? "•••" : fmt(w.baseState!.balances[String(a.asset)] ?? 0n, a.asset)} {a.symbol} private{a.asset === 4 ? " · naira, not in your dollar total" : ""}. </p> : null)}
      {extraBalances(w.baseState?.balances, chainAssets("base").map((a) => a.asset)).map((x) => (
        <p className="tiny" key={x.asset}>Plus {w.conceal ? "•••" : x.asset >= 1 && x.asset <= 4 ? fmt(x.amount, x.asset as AssetId) : x.amount.toString()} {unlistedSymbol(x.asset)} private · {unlistedNote(x.asset).toLowerCase()}. </p>
      ))}
      <p className="tiny">
        {w.baseSyncError
          ? "Couldn't read the Base pool just now. Your money is safe. Tap Sync to retry."
          : "On Base Sepolia, same wallet. Links claimed privately on Base land here; you can also send from here or shield public Base USDC in. Testnet only; the Base pool is small, so this hides you among few people for now."}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "base"); }}>Send</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "base"); }}>Add USDC</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("withdraw", "base"); }}>Withdraw</button>
      </div>
    </section>
  );
}

/** Robinhood Chain testnet pool: USDG private balance, same wallet. */
export function RobinhoodBalanceCard({ goChain }: { goChain: GoChain }) {
  const w = useWallet();
  const bal = w.robinhoodState?.balances["3"] ?? 0n;
  return (
    <section className="balance" aria-label="Private Robinhood balance" style={{ display: "grid", gap: 8 }}>
      <div className="vault-head">
        <p className="label">Private Robinhood balance</p>
        <button type="button" className="textbtn" onClick={() => w.syncRobinhood()} disabled={w.robinhoodSyncing}>
          {w.robinhoodSyncing ? "Syncing…" : "Sync"}
        </button>
      </div>
      <div className="row">
        <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : w.robinhoodState ? fmt(bal, 3) : "…"}</span>
        <span className="sym">USDG</span>
      </div>
      <p className="tiny">
        {w.robinhoodSyncError
          ? "Couldn't read the Robinhood pool just now. Your money is safe. Tap Sync to retry."
          : "On Robinhood Chain testnet, same wallet. USDG is test money with no value, testnet only, and never counts in your dollar total. Instant shield, no approval wait."}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "robinhood"); }}>Send</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "robinhood"); }}>Add USDG</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("withdraw", "robinhood"); }}>Withdraw</button>
      </div>
    </section>
  );
}
