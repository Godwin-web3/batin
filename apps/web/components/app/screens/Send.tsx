"use client";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, AssetSeg, AmountField, ShareCopy, useToast, short, Success } from "../ui";
import { IconShield, IconCheck } from "../icons";
import { RequestQr } from "../Merchant";
import { SlideToSend } from "../SlideToSend";
import { fmt, parseAmount, maxSpendable, noteCount, splitBlocks, hiddenBalance, payAddress, createLink, combine, explain, sendBase, createLinkBase, combineBase, sendElysium, createLinkElysium, combineElysium, sendBnb, createLinkBnb, combineBnb, sendCelo, createLinkCelo, combineCelo } from "@/lib/wallet/engine";
import { ASSETS, txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, type AssetId } from "@/lib/config";
import { StellarSendForm } from "../Stellar";
import type { Activity } from "@/lib/wallet/activity";
import { resolvePayee } from "@/lib/names";
import { ChainSeg, CHAIN_NAME } from "./shared";
import type { View, ChainChoice } from "./shared";
import { Add } from "./Add";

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
            {result.url ? null : (
              <div className="see">
                <div><b>The chain sees</b>Two tags, two hashes and the time.</div>
                <div><b>Only you two see</b>{amount} {result.chain === "elysium" || result.chain === "bnb" ? "MockUSDC" : ASSETS[effAsset].symbol} and who got it.</div>
              </div>
            )}
            <button className="btn block" onClick={back}>Done</button>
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
      <div className="app-col"><div className="screen send">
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
          : <SlideToSend label={mode === "link" ? "Slide to make the link" : "Slide to pay privately"} disabled={(evm ? !evmState : !w.state) || !amount} onConfirm={start} />}
      </div></div>
      {toast}
    </>
  );
}


export function PayeeLine({ input, client }: { input: string; client: ReturnType<typeof useWallet>["client"] }) {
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
