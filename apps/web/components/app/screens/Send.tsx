"use client";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, AssetSeg, AmountField, ShareCopy, useToast, short, Success, Seen } from "../ui";
import { IconShield, IconCheck } from "../icons";
import { RequestQr } from "../Merchant";
import { fmt, parseAmount, maxSpendable, noteCount, splitBlocks, hiddenBalance, payAddress, createLink, combine, explain, sendBase, createLinkBase, combineBase, sendElysium, createLinkElysium, combineElysium, sendBnb, createLinkBnb, combineBnb, sendCelo, createLinkCelo, combineCelo, sendRobinhood, createLinkRobinhood, combineRobinhood, preparePayAddress, prepareCreateLink, submitPreparedSei, prepareSendBase, prepareCreateLinkBase, submitPreparedBase, prepareSendElysium, prepareCreateLinkElysium, submitPreparedElysium, prepareSendBnb, prepareCreateLinkBnb, submitPreparedBnb, prepareSendCelo, prepareCreateLinkCelo, submitPreparedCelo, prepareSendRobinhood, prepareCreateLinkRobinhood, submitPreparedRobinhood, type PreparedTx, type Reporter } from "@/lib/wallet/engine";
import { bindingKey } from "@/lib/wallet/prepared-proof";
import { usePrepared, preparedLine } from "../usePrepared";
import { ASSETS, txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, chainAssets, chainAsset, chainAssetSymbol, type AssetId } from "@/lib/config";
import { StellarSendForm } from "../Stellar";
import type { Activity } from "@/lib/wallet/activity";
import { resolvePayee } from "@/lib/names";
import { addressFingerprint, checkPin, confirmPin } from "@/lib/wallet/redirection";
import type { Payee } from "@/lib/wallet/tags";
import { sameUnresolved, type Inflight } from "@/lib/wallet/inflight-rules";
import { ChainSeg, CHAIN_NAME } from "./shared";
import type { View, ChainChoice } from "./shared";
import { Add } from "./Add";

// ------------------------------------------------------------------ send (address or link)
export function Send({ back, initialChain = "sei", initialTo = "", initialMode, onActivity }: { back: () => void; initialChain?: ChainChoice; initialTo?: string; initialMode?: "address" | "link"; onActivity?: () => void }) {
  // an earlier payment just like this one that never got a confirmed answer
  const [held, setHeld] = useState<Inflight | null>(null);
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [chain, setChain] = useState<ChainChoice>(
    (initialChain === "base" && !SOLVER_URL) || (initialChain === "stellar" && !STELLAR_ENABLED) || (initialChain === "elysium" && !ELYSIUM_ENABLED) || (initialChain === "bnb" && !BNB_ENABLED) || (initialChain === "celo" && !CELO_ENABLED) || (initialChain === "robinhood" && !ROBINHOOD_ENABLED) ? "sei" : initialChain,
  );
  const [mode, setMode] = useState<"address" | "link">(initialMode ?? (initialTo ? "address" : "link"));
  const [asset, setAsset] = useState<AssetId>(2);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState(initialTo);
  const [err, setErr] = useState<string | null>(null);
  // a payment to an address can't be undone, so it gets one look before it goes
  const [review, setReview] = useState(false);
  // The exact resolution the review screen showed. Pay re-resolves and
  // refuses if the address moved between review and pay.
  const [reviewed, setReviewed] = useState<Payee | null>(null);
  const [resolving, setResolving] = useState(false);
  const publicAddr = /^0x[0-9a-fA-F]{40}$/.test(to.trim()) || /^G[A-Z2-7]{55}$/.test(to.trim());
  const [result, setResult] = useState<{ url?: string; hash: string; chain: ChainChoice } | null>(null);
  // Asset list comes from the chain's registry (CHAIN_ASSETS): today Sei
  // holds USDC only (SEI is gas) and Robinhood holds USDG; a
  // redeploy that adds USDG/cNGN shows up here with no screen change.
  const evm = chain === "base" || chain === "elysium" || chain === "bnb" || chain === "celo" || chain === "robinhood";
  const base = evm; // legacy name below: "the sponsored EVM pool screen"
  const evmName = chain === "elysium" ? "Elysium" : chain === "bnb" ? "BNB" : chain === "celo" ? "Celo" : chain === "robinhood" ? "Robinhood" : "Base";
  const evmWallet = chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : chain === "celo" ? w.celoWallet : chain === "robinhood" ? w.robinhoodWallet : w.baseWallet;
  const evmState = chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : chain === "celo" ? w.celoState : chain === "robinhood" ? w.robinhoodState : w.baseState;
  const evmSyncError = chain === "elysium" ? w.elysiumSyncError : chain === "bnb" ? w.bnbSyncError : chain === "celo" ? w.celoSyncError : chain === "robinhood" ? w.robinhoodSyncError : w.baseSyncError;
  const effAsset: AssetId = chainAsset(chain, asset)?.asset ?? chainAssets(chain)[0].asset;
  const evmSymbol = chainAssetSymbol(chain, effAsset);
  const st = evm ? evmState : w.state;
  const max = maxSpendable(st ?? undefined, effAsset);
  let typed: bigint | null = null;
  try { typed = amount.trim() ? parseAmount(amount, effAsset) : null; } catch { typed = null; }
  const notes = noteCount(st ?? undefined, effAsset);
  const stateOf: Record<ChainChoice, typeof w.state> = {
    sei: w.state, base: w.baseState, stellar: null,
    elysium: w.elysiumState, bnb: w.bnbState, celo: w.celoState, robinhood: w.robinhoodState,
  };
  const chainMax = Object.fromEntries((Object.keys(stateOf) as ChainChoice[]).map((c) => {
    const entry = chainAsset(c, effAsset);
    // Same asset only; mock/test money is never suggested for a payment.
    const v = !entry || entry.mock ? 0n
      : c === "stellar" ? (STELLAR_ENABLED && effAsset === 2 && w.stellarBalance ? w.stellarBalance.maxSpendable.USDC / 10n : 0n)
      : maxSpendable(stateOf[c] ?? undefined, effAsset);
    return [c, v];
  })) as Record<ChainChoice, bigint>;
  const suggested: ChainChoice | null = typed !== null && typed > max
    ? (Object.keys(chainMax) as ChainChoice[]).find((c) => c !== chain && chainMax[c] >= typed) ?? null
    : null;
  const blocked = typed !== null && splitBlocks(st ?? undefined, effAsset, typed);

  // Background proving: seal the payment while the user reviews (address)
  // or while a link amount sits stable, so Pay waits only for what's left.
  // The proof is keyed by every bound field; any change discards it and
  // confirm falls back to proving in the foreground. Nothing is submitted
  // by preparing.
  const bg = usePrepared<PreparedTx>();
  const noopReport: Reporter = () => {};
  const sendKey = typed !== null ? bindingKey({ kind: "send", chain, asset: effAsset, amount: typed.toString(), to: reviewed?.address ?? to.trim() }) : null;
  const linkKey = typed !== null ? bindingKey({ kind: "link", chain, asset: effAsset, amount: typed.toString() }) : null;
  const prepareFor = (kind: "send" | "link"): Promise<PreparedTx> => {
    if (evm) {
      if (!evmWallet) return Promise.reject(new Error("Wallet is locked."));
      if (kind === "link") return (chain === "elysium" ? prepareCreateLinkElysium(evmWallet, typed!, noopReport, effAsset) : chain === "bnb" ? prepareCreateLinkBnb(evmWallet, typed!, noopReport, effAsset) : chain === "celo" ? prepareCreateLinkCelo(evmWallet, typed!, noopReport, effAsset) : chain === "robinhood" ? prepareCreateLinkRobinhood(evmWallet, typed!, noopReport, effAsset) : prepareCreateLinkBase(evmWallet, typed!, noopReport, effAsset));
      return (chain === "elysium" ? prepareSendElysium(evmWallet, typed!, to, noopReport, effAsset) : chain === "bnb" ? prepareSendBnb(evmWallet, typed!, to, noopReport, effAsset) : chain === "celo" ? prepareSendCelo(evmWallet, typed!, to, noopReport, effAsset) : chain === "robinhood" ? prepareSendRobinhood(evmWallet, typed!, to, noopReport, effAsset) : prepareSendBase(evmWallet, typed!, to, noopReport, effAsset));
    }
    return (async () => {
      const relayer = (w.relayer ?? (await w.getRelayer())).relayer;
      return kind === "link"
        ? prepareCreateLink(w.wallet!, relayer, effAsset, typed!, noopReport)
        : preparePayAddress(w.wallet!, relayer, effAsset, typed!, reviewed?.address ?? to.trim(), noopReport);
    })();
  };
  // Address: fields are stable and resolved on the review screen.
  useEffect(() => {
    if (mode !== "address" || !review || !sendKey || typed === null || typed > max || blocked || held || result || op.steps) return;
    bg.prepare(sendKey, () => prepareFor("send"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, review, sendKey]);
  // Link: no review screen, so prepare once the amount sits stable.
  useEffect(() => {
    if (mode !== "link" || !linkKey || typed === null || typed <= 0n || typed > max || blocked || held || result || op.steps) { if (mode === "link" && typed === null) bg.invalidate(); return; }
    const t = setTimeout(() => bg.prepare(linkKey, () => prepareFor("link")), 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, linkKey]);

  const doCombine = async () => {
    setErr(null);
    if (evm) {
      if (!evmWallet) return setErr("Wallet is locked.");
      const r = await op.run(
        [{ id: "sync", label: `Check your ${evmName} balance` }, { id: "prove", label: "Get your balance ready on this phone" }, { id: "submit", label: "Send it — free for them, Batin sponsors the gas" }, { id: "final", label: "Update your balance" }],
        (rep) => (chain === "elysium" ? combineElysium(evmWallet!, rep, effAsset) : chain === "bnb" ? combineBnb(evmWallet!, rep, effAsset) : chain === "celo" ? combineCelo(evmWallet!, rep, effAsset) : chain === "robinhood" ? combineRobinhood(evmWallet!, rep, effAsset) : combineBase(evmWallet!, rep, effAsset)),
      );
      if (r) { await w.log({ kind: "combine", asset: effAsset, hash: r.hash, note: `private ${evmName} balance`, chain: chain === "elysium" ? "elysium" : chain === "bnb" ? "bnb" : chain === "celo" ? "celo" : chain === "robinhood" ? "robinhood" : "base" }); if (chain === "elysium") w.refreshElysium(); else if (chain === "bnb") w.refreshBnb(); else if (chain === "celo") w.refreshCelo(); else if (chain === "robinhood") w.refreshRobinhood(); else w.refreshBase(); op.reset(); say("Ready. Now send."); }
      return;
    }
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const r = await op.run(
      [{ id: "sync", label: "Check your balance" }, { id: "prove", label: "Get your balance ready on this phone" }, { id: "submit", label: "Send it — free for them, Batin sponsors the gas" }, { id: "final", label: "Update your balance" }],
      (rep) => combine(w.wallet!, relayer, effAsset, rep),
    );
    if (r) { await w.log({ kind: "combine", asset: effAsset, hash: r.hash }); w.refresh(); op.reset(); say("Ready. Now send."); }
  };

  useEffect(() => { setHeld(null); }, [amount, to, chain, mode]);

  /** True when an unconfirmed payment just like this one is still on the list: show it instead of paying twice. */
  const holdIfRepeat = (t: Omit<Inflight, "id" | "at" | "phase">) => {
    const same = sameUnresolved(w.inflight, t);
    if (same) setHeld(same);
    return !!same;
  };

  const start = async () => {
    setErr(null); setHeld(null);
    let v: bigint;
    try { v = parseAmount(amount, effAsset); } catch (e) { return setErr(explain(e).message); }
    if (v > max) {
      if (splitBlocks(st ?? undefined, effAsset, v)) return setErr("Your balance needs one quick step before this payment. Tap Get it ready.");
      return setErr(max === 0n
        ? (evm ? `You have no ${evmSymbol} in your private ${evmName} balance. Add some on ${evmName}, or claim a link privately on ${evmName}.` : `You have no ${evmSymbol} in your private Sei balance.`)
        : `You can send up to ${fmt(max, effAsset)} ${evmSymbol} in one payment.`);
    }
    if (evm) {
      if (!evmWallet) return setErr("Wallet is locked.");
      if (mode === "address" && to.trim().startsWith("@")) {
        return setErr(`@names aren't resolved on ${evmName} yet. Ask them for their batin1 address and paste that instead.`);
      }
      const defs = [{ id: "sync", label: `Check your ${evmName} balance` }, { id: "prove", label: "Seal the payment on this phone" }, { id: "submit", label: "Send it — free for them, Batin sponsors the gas" }, { id: "final", label: "Update your balance" }];
      const logChain = chain === "elysium" ? "elysium" as const : chain === "bnb" ? "bnb" as const : chain === "celo" ? "celo" as const : chain === "robinhood" ? "robinhood" as const : "base" as const;
      const refresh = () => { if (chain === "elysium") w.refreshElysium(); else if (chain === "bnb") w.refreshBnb(); else if (chain === "celo") w.refreshCelo(); else if (chain === "robinhood") w.refreshRobinhood(); else w.refreshBase(); };
      if (mode === "address") {
        const track = { kind: "payment" as const, chain: logChain, asset: effAsset, amount: v.toString(), to: to.trim() };
        if (holdIfRepeat(track)) return;
        const submitP = chain === "elysium" ? submitPreparedElysium : chain === "bnb" ? submitPreparedBnb : chain === "celo" ? submitPreparedCelo : chain === "robinhood" ? submitPreparedRobinhood : submitPreparedBase;
        const r = await op.run(defs, async (rep) => {
          const key = bindingKey({ kind: "send", chain, asset: effAsset, amount: v.toString(), to: to.trim() });
          if (bg.stateFor(key) === "preparing" || bg.stateFor(key) === "ready") {
            rep("sync", "done"); rep("prove", "active", "sealing in the background");
            const p = await bg.take(key);
            if (p) { rep("prove", "done", "sealed while you reviewed"); return submitP(evmWallet!, p, rep); }
          }
          return (chain === "elysium" ? sendElysium(evmWallet!, v, to, rep, effAsset) : chain === "bnb" ? sendBnb(evmWallet!, v, to, rep, effAsset) : chain === "celo" ? sendCelo(evmWallet!, v, to, rep, effAsset) : chain === "robinhood" ? sendRobinhood(evmWallet!, v, to, rep, effAsset) : sendBase(evmWallet!, v, to, rep, effAsset));
        }, track);
        if (r) { await w.log({ kind: "payment", asset: effAsset, amount: v.toString(), hash: r.hash, to: short(to.trim(), 5), note: `private ${evmName} balance`, chain: logChain }); refresh(); setResult({ hash: r.hash, chain }); }
      } else {
        const track = { kind: "link" as const, chain: logChain, asset: effAsset, amount: v.toString() };
        if (holdIfRepeat(track)) return;
        const submitP = chain === "elysium" ? submitPreparedElysium : chain === "bnb" ? submitPreparedBnb : chain === "celo" ? submitPreparedCelo : chain === "robinhood" ? submitPreparedRobinhood : submitPreparedBase;
        const r = await op.run(defs, async (rep) => {
          const key = bindingKey({ kind: "link", chain, asset: effAsset, amount: v.toString() });
          if (bg.stateFor(key) === "preparing" || bg.stateFor(key) === "ready") {
            rep("sync", "done"); rep("prove", "active", "sealing in the background");
            const p = await bg.take(key);
            if (p) { rep("prove", "done", "sealed while you reviewed"); const out = await submitP(evmWallet!, p, rep); return { ...out, url: out.url! }; }
          }
          return (chain === "elysium" ? createLinkElysium(evmWallet!, v, rep, effAsset) : chain === "bnb" ? createLinkBnb(evmWallet!, v, rep, effAsset) : chain === "celo" ? createLinkCelo(evmWallet!, v, rep, effAsset) : chain === "robinhood" ? createLinkRobinhood(evmWallet!, v, rep, effAsset) : createLinkBase(evmWallet!, v, rep, effAsset));
        }, track);
        if (r) { await w.log({ kind: "link", asset: effAsset, amount: v.toString(), hash: r.hash, note: `private ${evmName} balance`, chain: logChain }); refresh(); setResult({ hash: r.hash, url: r.url, chain }); }
      }
      return;
    }
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const defs = [{ id: "sync", label: "Check your balance" }, { id: "prove", label: "Seal the payment on this phone" }, { id: "submit", label: "Send it — free for them, Batin sponsors the gas" }, { id: "final", label: "Update your balance" }];
    if (mode === "address") {
      let payee;
      try { payee = await resolvePayee(w.client, to); } catch (e) { return setErr(explain(e).message); }
      if (reviewed && payee.address !== reviewed.address) {
        setReviewed(null);
        return setErr(`@${reviewed.name ?? "name"} now resolves to a different address than the one you reviewed (fingerprint ${addressFingerprint(payee.address)}). Nothing was paid. Review it again.`);
      }
      if (payee.name) confirmPin("name", payee.name, payee.address);
      const track = { kind: "payment" as const, chain: "sei" as const, asset: effAsset, amount: v.toString(), to: payee.name ? `@${payee.name}` : payee.address };
      if (holdIfRepeat(track)) return;
      const r = await op.run(defs, async (rep) => {
        const key = bindingKey({ kind: "send", chain, asset: effAsset, amount: v.toString(), to: payee.address });
        if (bg.stateFor(key) === "preparing" || bg.stateFor(key) === "ready") {
          rep("sync", "done"); rep("prove", "active", "sealing in the background");
          const p = await bg.take(key);
          if (p) { rep("prove", "done", "sealed while you reviewed"); return submitPreparedSei(w.wallet!, p, rep); }
        }
        return payAddress(w.wallet!, relayer, effAsset, v, payee.address, rep);
      }, track);
      if (r) { await w.log({ kind: "payment", asset: effAsset, amount: v.toString(), hash: r.hash, to: payee.name ? `@${payee.name}` : short(payee.address, 5) }); w.refresh(); setResult({ hash: r.hash, chain }); }
    } else {
      const track = { kind: "link" as const, chain: "sei" as const, asset: effAsset, amount: v.toString() };
      if (holdIfRepeat(track)) return;
      const r = await op.run(defs, async (rep) => {
        const key = bindingKey({ kind: "link", chain, asset: effAsset, amount: v.toString() });
        if (bg.stateFor(key) === "preparing" || bg.stateFor(key) === "ready") {
          rep("sync", "done"); rep("prove", "active", "sealing in the background");
          const p = await bg.take(key);
          if (p) { rep("prove", "done", "sealed while you reviewed"); const out = await submitPreparedSei(w.wallet!, p, rep); return { ...out, url: out.url! }; }
        }
        return createLink(w.wallet!, relayer, effAsset, v, rep);
      }, track);
      if (r) { await w.log({ kind: "link", asset: effAsset, amount: v.toString(), hash: r.hash }); w.refresh(); setResult({ hash: r.hash, url: r.url, chain }); }
    }
  };

  if (chain === "stellar") return (
    <StellarSendForm back={back} header={<ChainSeg value={chain} onChange={(c) => { setChain(c); setErr(null); setReview(false); setReviewed(null); bg.invalidate(); }} label="Send from" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />} />
  );

  if (op.steps) return (
    <>
      <Top title="Send" onBack={op.away ? back : op.running ? undefined : () => { op.reset(); setResult(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result ? (result.url ? "Your link is ready." : "Paid. Privately.") : op.error ? (op.outcome === "nothing" ? "Payment stopped." : "Not confirmed yet.") : mode === "link" ? "Making your link…" : "Paying…"}</h2>
        {op.view}
        {result ? (
          <div className="result">
            <Success />
            {result.url ? (
              <>
                <p className="big">{amount} {evmSymbol}, waiting for whoever opens the link.</p>
                <p className="intro">In person? They scan this QR with their camera.</p>
                <div style={{ textAlign: "center" }}><RequestQr url={result.url} alt="QR code holding this payment link. Whoever scans it can claim the money." /></div>
                <ShareCopy value={result.url} label="Share link" shareTitle="A private payment for you" toast={say} copyWarning="Copied. Clipboard history keeps copies. The share sheet is safer." />
                <ul className="ticks" style={{ fontSize: "0.9375rem" }}>
                  <li>They receive exactly this amount. Claiming is free for them — no gas needed. Batin sponsors their first claim in the beta.</li>
                  <li>A link is cash. Anyone who reads it can claim it, until it&apos;s claimed.</li>
                  <li>{result.chain === "sei" ? "You can take it back from Activity until it's claimed." : "You can take it back by opening the link yourself until it's claimed."}</li>
                </ul>
              </>
            ) : <p className="big">{amount} {evmSymbol} paid{result.chain === "base" || result.chain === "elysium" || result.chain === "bnb" || result.chain === "celo" || result.chain === "robinhood" ? ` into their private ${result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : chain === "robinhood" ? "Robinhood" : "Base"} balance` : ""}.</p>}
            <p className="tiny">{result.chain === "base" || result.chain === "elysium" || result.chain === "bnb" || result.chain === "celo" || result.chain === "robinhood"
              ? <><a href={result.chain === "elysium" ? elysiumTxUrl(result.hash) : result.chain === "bnb" ? bnbTxUrl(result.hash) : result.chain === "celo" ? celoTxUrl(result.hash) : result.chain === "robinhood" ? robinhoodTxUrl(result.hash) : baseTxUrl(result.hash)}>View the {result.chain === "elysium" ? "Elysium" : result.chain === "bnb" ? "BNB" : result.chain === "celo" ? "Celo" : chain === "robinhood" ? "Robinhood" : "Base"} transaction</a></>
              : <><a href={txUrl(result.hash)}>View the transaction</a></>}</p>
            <button className="btn ghost block" onClick={back}>Done</button>
          </div>
        ) : op.error && !op.running ? (
          <>
            {/two notes/i.test(op.error.message) && blocked ? <button className="btn block" onClick={doCombine}>Get it ready</button> : null}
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
        <ChainSeg value={chain} onChange={(c) => { setChain(c); setErr(null); setReview(false); setReviewed(null); bg.invalidate(); }} label="Send from" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />
        <div className="seg" role="group" aria-label="Send to">
          <button type="button" aria-pressed={mode === "link"} onClick={() => { setMode("link"); setReview(false); setReviewed(null); bg.invalidate(); }}>As a link</button>
          <button type="button" aria-pressed={mode === "address"} onClick={() => { setMode("address"); bg.invalidate(); }}>To an address</button>
        </div>
        {mode === "link" || evm ? <p className="intro">{mode === "link" ? "A link is cash: whoever opens it first claims it." : `Paste their batin1 address. Names don't work on ${evmName} yet.`}</p> : null}
        <AssetSeg value={effAsset} assets={chainAssets(chain)} onChange={(a) => { setAsset(a); setAmount(""); setErr(null); setReview(false); setReviewed(null); bg.invalidate(); }} />
        <AmountField asset={effAsset} value={amount} onChange={setAmount} max={notes > 2 ? hiddenBalance(st ?? undefined, effAsset) : max} help={evm
          ? <>You have {evmState ? `${fmt(evmState.balances[String(effAsset)] ?? 0n, effAsset)} ${evmSymbol}` : "…"} on {evmName}. They receive exactly this amount — private sends and claims are free for the receiver, no gas needed. Batin sponsors their first claim in the beta.{effAsset === 4 ? " cNGN is naira, not dollars." : ""}</>
          : <>You have {fmt(w.state?.balances[String(effAsset)] ?? 0n, effAsset)} {evmSymbol} on Sei. They receive exactly this amount — private sends and claims are free for the receiver, no gas needed. Batin sponsors their first claim in the beta.{effAsset === 4 ? " cNGN is naira, not dollars." : ""}</>} />
        {evm && evmSyncError ? <p className="field err" role="alert">Couldn&apos;t read the {evmName} pool just now. Your money is safe. <button className="textbtn" type="button" onClick={() => { if (chain === "elysium") w.syncElysium(); else if (chain === "bnb") w.syncBnb(); else if (chain === "celo") w.syncCelo(); else if (chain === "robinhood") w.syncRobinhood(); else w.syncBase(); }}>Sync again</button></p> : null}
        {mode === "address" ? (
          <div className="field">
            <label htmlFor="to">Recipient</label>
            <textarea id="to" className="textarea" placeholder={evm ? "batin1…" : "batin1… or @ada"} value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips"><button className="chip" type="button" onClick={async () => { try { setTo(await navigator.clipboard.readText()); } catch { say("Paste isn't allowed here. Long-press the box instead."); } }}>Paste</button></div>
            {publicAddr
              ? <p className="field err" role="alert">That&apos;s a public wallet address. Use Withdraw to send there.</p>
              : evm
              ? (to.trim().startsWith("@") ? <p className="field err">@names aren&apos;t resolved on {evmName} yet. Paste their batin1 address instead.</p> : null)
              : (to.trim() ? <PayeeLine input={to} client={w.client} /> : null)}
          </div>
        ) : null}
        {suggested ? <p className="help" role="status">Your private {CHAIN_NAME[chain]} balance can&apos;t cover this, but your private {CHAIN_NAME[suggested]} balance can. <button className="textbtn" type="button" onClick={() => { setChain(suggested); setErr(null); }}>Send from {CHAIN_NAME[suggested]} instead</button></p> : null}
        {held ? (
          <div className="notice rubric" role="alert">
            <p><strong>A payment just like this one may already have gone.</strong></p>
            <p>{fmt(BigInt(held.amount), held.asset ?? 2)} {chainAssetSymbol(held.chain, held.asset ?? 2)}{held.to ? <> to {held.to.startsWith("@") ? held.to : short(held.to, 6)}</> : " as a link"}, started {new Date(held.at).toLocaleString()}. It never got a confirmed answer. Check your balance and Activity before you pay again.</p>
            <div className="row2">
              {onActivity ? <button className="btn ghost" type="button" onClick={onActivity}>Open Activity</button> : null}
              <button className="btn ghost" type="button" onClick={async () => { await w.clearInflight(held.id); setHeld(null); say("Cleared. You can pay now."); }}>It didn&apos;t go. Clear it</button>
            </div>
          </div>
        ) : null}
        {blocked ? <p className="field err" role="alert">Tap Get it ready first. A large amount may need it twice.</p> : err ? <p className="field err" role="alert">{err}</p> : typed !== null && typed > max ? <p className="field err" role="alert">{max === 0n ? `You have no ${evmSymbol} in your private ${evmName} balance yet. Add some first.` : `You can send up to ${fmt(max, effAsset)} ${evmSymbol} in one payment.`}</p> : null}
        <Seen compact chain={<>That a private payment happened, and when.{evm ? <> The {evmName} pool is small, so fewer payments hide yours.</> : null}</>} you={mode === "link" ? "The amount, and when it's claimed." : "The amount, and who you paid."} />
        {mode === "link" && linkKey && preparedLine(bg.stateFor(linkKey)) ? <p className="tiny" role="status">{preparedLine(bg.stateFor(linkKey))}</p> : null}
        {blocked
          ? <button className="btn block" onClick={doCombine}>Get it ready</button>
          : mode === "address" && review ? (
            <div className="slip review" role="group" aria-label="Check this payment">
              <p className="rv-amt">{amount || "0"} <small>{evmSymbol}</small></p>
              <p className="tiny">To <b className="mono">{reviewed?.name ? `@${reviewed.name}` : short(reviewed?.address ?? to.trim(), 8)}</b>, from your {CHAIN_NAME[chain]} balance. They receive exactly this amount, free — no gas needed. A payment can&apos;t be taken back.</p>
              {reviewed ? <p className="tiny">Address <span className="mono">{short(reviewed.address, 8)}</span> · fingerprint <span className="mono">{addressFingerprint(reviewed.address)}</span>{reviewed.source === "chain" ? " · resolved from the Base registry just now" : reviewed.source === "tag-fallback" ? " · Base registry could not be read, using the tag saved on this device" : reviewed.source === "tag" ? " · from a signed tag on this device" : ""}</p> : null}
              {reviewed?.source === "tag-fallback" ? <p className="field err" role="alert">Batin could not check the Base registry, so this uses the saved tag. If @{reviewed.name} moved on-chain, this pays the old address. Only continue if you know it is still theirs.</p> : null}
              {reviewed?.name && checkPin("name", reviewed.name, reviewed.address).status === "changed" ? <p className="field err" role="alert">@{reviewed.name} paid a different address last time (fingerprint {checkPin("name", reviewed.name, reviewed.address).status === "changed" ? (checkPin("name", reviewed.name, reviewed.address) as { oldFingerprint: string }).oldFingerprint : ""}). Only continue if they told you they moved.</p> : null}
              {sendKey && preparedLine(bg.stateFor(sendKey)) ? <p className="tiny" role="status">{preparedLine(bg.stateFor(sendKey))}</p> : null}
              <div className="row2">
                <button className="btn ghost" type="button" onClick={() => { setReview(false); setReviewed(null); bg.invalidate(); }}>Change</button>
                <button className="btn" type="button" disabled={typed === null || typed > max} onClick={() => { setReview(false); void start(); }}>Pay now</button>
              </div>
            </div>
          )
          : <button className="btn block" onClick={async () => {
              if (mode !== "address") return void start();
              setErr(null);
              if (!amount.trim()) return setErr("Type an amount first.");
              if (!to.trim()) return setErr("Add who you're paying.");
              if (publicAddr) return;
              if (evm) { setReviewed(null); setReview(true); return; }
              // Resolve BEFORE review so the review binds a real address.
              setResolving(true);
              try { setReviewed(await resolvePayee(w.client, to)); setReview(true); }
              catch (e) { setErr(explain(e).message); }
              finally { setResolving(false); }
            }} disabled={resolving || (evm ? !evmState : !w.state) || typed === null || typed <= 0n || typed > max}>{resolving ? "Checking that name…" : mode === "link" ? "Make the link" : "Review payment"}</button>}
      </div></div>
      {toast}
    </>
  );
}


export function PayeeLine({ input, client }: { input: string; client: ReturnType<typeof useWallet>["client"] }) {
  const [line, setLine] = useState<{ name?: string; address: string; source?: string } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    const t = setTimeout(() => {
      setLine(null);
      setBad(null);
      resolvePayee(client, input).then(
        (p) => { if (!gone) setLine({ name: p.name ?? undefined, address: p.address, source: p.source }); },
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
      <span>Pays {line.name ? <b>@{line.name}</b> : null}<span className="mono">{line.name ? " · " : ""}{short(line.address, 8)} · {addressFingerprint(line.address)}</span>{line.source === "tag-fallback" ? <span> · registry unread, saved tag</span> : null}</span>
      <IconCheck width={16} height={16} aria-hidden="true" />
    </p>
  );
}
