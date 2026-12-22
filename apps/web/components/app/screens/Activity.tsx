"use client";
import { useMemo, useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, ChainMark, AssetMark, useToast, shareText } from "../ui";
import { IconSync, IconShare } from "../icons";
import { useAuto } from "../AutoShield";
import { RequestList } from "../Merchant";
import { deposit, refund, claimLink, requestApproval, linkUrlForChain, requestBaseApproval, requestElysiumApproval, requestBnbApproval, requestCeloApproval, explain, OpError, claimBaseLink, claimElysiumLink, claimBnbLink, claimCeloLink, claimRobinhoodLink } from "@/lib/wallet/engine";
import { txIndex, depositCommitments } from "@/lib/wallet/events";
import { ASSETS, CONTRACTS, txUrl, BASE_CONTRACTS, ELYSIUM_CONTRACTS, BNB_CONTRACTS, CELO_CONTRACTS, ROBINHOOD_CONTRACTS, type AssetId, chainAssetSymbol } from "@/lib/config";
import { getStellarAdapter, fmtStellar } from "@/lib/wallet/stellar-adapter";
import type { Activity } from "@/lib/wallet/activity";
import { parseLink } from "@batin/sdk";
import { Amount, CHAIN_NAME, when, ActivityList } from "./shared";
import type { ChainChoice } from "./shared";
import { Add } from "./Add";

// ------------------------------------------------------------------ activity
export function ActivityScreen({ back }: { back: () => void }) {
  const w = useWallet();
  const auto = useAuto();
  const op = useOp();
  const [toast, say] = useToast();
  const [filter, setFilter] = useState<"all" | ChainChoice>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const txs = useMemo(() => (w.state ? txIndex(CONTRACTS.pool) : new Map()), [w.state]);

  type EvmChain = "sei" | "base" | "elysium" | "bnb" | "celo" | "robinhood";
  const states: Record<EvmChain, typeof w.state> = { sei: w.state, base: w.baseState, elysium: w.elysiumState, bnb: w.bnbState, celo: w.celoState, robinhood: w.robinhoodState };
  // finished deposits already sit in the list above; only the ones still waiting need their own row
  const deposits = (Object.keys(states) as EvmChain[])
    .flatMap((chain) => (states[chain]?.deposits.filter((d) => d.mine && d.state === "pending") ?? []).map((d) => ({ chain, d })))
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
    const r = await op.run([{ id: "submit", label: "Send it back to your Sei address" }, { id: "final", label: "Update" }], (rep) => refund(w.wallet!, { kind: "entry", account: w.entry! }, id, rep));
    if (r) { await w.log({ kind: "refund", asset: Number(dep?.assetId) as AssetId, amount: dep?.amount.toString(), hash: r.hash }); w.refresh(); say("Refunded. It won't move back in by itself. Add it again when you're ready."); op.reset(); }
    setBusy(null);
  };
  const doApprove = async (chain: EvmChain, id: bigint) => {
    setBusy("a" + chain + id);
    try {
      const pool = chain === "base" ? BASE_CONTRACTS.pool : chain === "elysium" ? ELYSIUM_CONTRACTS.pool : chain === "bnb" ? BNB_CONTRACTS.pool : chain === "celo" ? CELO_CONTRACTS.pool : chain === "robinhood" ? ROBINHOOD_CONTRACTS.pool : CONTRACTS.pool;
      const cs = depositCommitments(pool, id);
      if (!cs) throw new OpError("Couldn't find this deposit's record. Sync and try again.");
      say("Asking for approval…");
      if (chain === "base") await requestBaseApproval(id, cs);
      else if (chain === "elysium") await requestElysiumApproval(id, cs);
      else if (chain === "bnb") await requestBnbApproval(id, cs);
      else if (chain === "celo") await requestCeloApproval(id, cs);
      else if (chain === "robinhood") say("Robinhood shields are instant. Syncing.");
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
    else if (chain === "robinhood" && w.robinhoodWallet) r = (await op.run(defs, (rep) => claimRobinhoodLink(w.robinhoodWallet!, parseLink(url), rep))) ?? null;
    else if (chain === "sei") {
      let relayer: Hex;
      try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { setBusy(null); return say(explain(e).message); }
      r = (await op.run(defs, (rep) => claimLink(w.wallet!, relayer, parseLink(url), rep))) ?? null;
    }
    if (r?.status === "claimed") { await w.log({ kind: "reclaim", asset: Number(n.note.tokenId) as AssetId, amount: n.note.amount.toString(), hash: r.hash, chain }); w.refresh(); if (chain === "base") w.refreshBase(); if (chain === "elysium") w.refreshElysium(); if (chain === "bnb") w.refreshBnb(); if (chain === "celo") w.refreshCelo(); if (chain === "robinhood") w.refreshRobinhood(); say(`Back in your private ${CHAIN_NAME[chain]} balance`); op.reset(); }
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

  const unconfirmed = w.inflight.filter((r) => filter === "all" || r.chain === filter);
  const shortTo = (t: string) => (t.length > 14 ? `${t.slice(0, 8)}…${t.slice(-4)}` : t);

  return (
    <>
      <Top title="Activity" onBack={back} right={<button className="iconbtn" aria-label="Sync" onClick={() => w.sync()}><IconSync /></button>} />
      <div className="app-col"><div className="screen">
        {op.steps && op.running ? op.view : op.error ? op.view : null}
        <div className="chainpick" role="group" aria-label="Filter by chain">
          {(["all", "sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"] as const).map((c) => (
            <button key={c} type="button" aria-pressed={filter === c} onClick={() => setFilter(c)}>{c === "all" ? "All" : <><ChainMark chain={c} size={18} />{CHAIN_NAME[c]}</>}</button>
          ))}
        </div>

        {unconfirmed.length ? <div className="h-sec"><h3>Not confirmed yet</h3><span className="count">{unconfirmed.length}</span></div> : null}
        {unconfirmed.length ? <p className="tiny">Some may have gone. Check your balance before you send one again.</p> : null}
        {unconfirmed.length ? (
          <ul className="list act-list">
            {unconfirmed.map((r) => (
              <li key={r.id}>
                <AssetMark chain={r.chain} sym={chainAssetSymbol(r.chain, (r.asset ?? 2) as AssetId)} size={38} />
                <span className="t">{r.kind === "link" ? "Payment link" : r.kind === "withdraw" ? "Withdrawal" : "Payment"}{r.to ? <> to {r.to.startsWith("@") ? r.to : shortTo(r.to)}</> : null}</span>
                <span className="v">{r.chain === "stellar" ? `${fmtStellar(BigInt(r.amount))} ${chainAssetSymbol(r.chain, (r.asset ?? 2) as AssetId)}` : <Amount v={BigInt(r.amount)} a={(r.asset ?? 2) as AssetId} chain={r.chain} />}</span>
                <span className="s"><span className="pill wait">{r.phase === "sending" ? "Sending" : "Unknown"}</span> · {CHAIN_NAME[r.chain]} · {when(r.at)}</span>
                {r.phase === "unknown" ? (
                  <span className="x">
                    <button className="btn ghost sm" type="button" onClick={async () => { await w.clearInflight(r.id); say("Cleared."); }}>I&apos;ve checked. Clear it</button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {deposits.length ? <div className="h-sec"><h3>Waiting for approval</h3><span className="count">{deposits.length}</span></div> : null}
        {deposits.length ? (
          <ul className="list act-list">
            {[...deposits].reverse().map(({ chain, d }) => {
              const a = Number(d.assetId) as AssetId;
              const h = chain === "sei" ? txs.get("dep:" + d.id.toString()) : undefined;
              return (
                <li key={chain + String(d.id)}>
                  <AssetMark chain={chain} sym={chainAssetSymbol(chain, a)} size={38} />
                  <span className="t">Arriving on {CHAIN_NAME[chain]}</span>
                  <span className="v"><Amount v={d.amount} a={a} chain={chain} /></span>
                  <span className="s">
                    <span className={`pill ${d.state === "approved" ? "ok" : d.state === "pending" ? "wait" : ""}`}>{d.state === "approved" ? "Approved" : d.state === "pending" ? "Waiting" : d.state === "refunded" ? "Refunded" : d.state}</span>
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
        ) : null}

        {linkCount ? <div className="h-sec"><h3>Links not claimed yet</h3><span className="count">{linkCount}</span></div> : null}
        {linkCount ? (
          <ul className="list act-list">
            {[...links].reverse().map(({ chain, n }) => {
              const a = Number(n.note.tokenId) as AssetId;
              const url = linkUrlForChain(n, chain);
              return (
                <li key={chain + n.leafIndex}>
                  <AssetMark chain={chain} sym={chainAssetSymbol(chain, a)} size={38} />
                  <span className="t">Payment link · {CHAIN_NAME[chain]}</span>
                  <span className="v"><Amount v={n.note.amount} a={a} chain={chain} /></span>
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
                <AssetMark chain="stellar" sym={a.asset ? chainAssetSymbol("stellar", a.asset) : "USDC"} size={38} />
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
        ) : null}

        {deposits.length || linkCount ? <div className="h-sec"><h3>Everything</h3></div> : null}
        <ActivityList items={feed} hasMoney={notes.length > 0} />
        {filter === "all" ? <RequestList /> : null}

        <details className="more">
        <summary>The sealed notes behind your balance{notes.length ? ` (${notes.length})` : ""}</summary>
        {notes.length ? (
          <ul className="list notes act-list">
            {notes.map(({ chain, n }) => (
              <li key={chain + n.leafIndex}>
                <AssetMark chain={chain} sym={chainAssetSymbol(chain, Number(n.note.tokenId) as AssetId)} size={38} />
                <span className="t">Note <span className="mono">#{n.leafIndex}</span> · {CHAIN_NAME[chain]}</span>
                <span className="v"><Amount v={n.note.amount} a={Number(n.note.tokenId) as AssetId} chain={chain} /></span>
              </li>
            ))}
          </ul>
        ) : <p className="empty">No notes yet.</p>}
        </details>
      </div></div>
      {toast}
    </>
  );
}
