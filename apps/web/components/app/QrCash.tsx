"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, useToast } from "./ui";
import { createLink, createLinkBase, createLinkElysium, explain, fmt, maxSpendable } from "@/lib/wallet/engine";
import { SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED } from "@/lib/config";
import { getStellarAdapter, usdc6ToStellar7 } from "@/lib/wallet/stellar-adapter";
import type { ChainChoice } from "./Screens";
import { DENOMINATIONS, EXPIRY_DAYS, expiryText, noteSerial } from "@/lib/wallet/qrcash";

/**
 * QR cash: print money. Creates a normal claim link from the private Sei
 * balance and renders it as a printable bearer note. Receiver scans and
 * chooses where it lands (Sei private / Base private / public address) on
 * the existing claim screen. Sender can take it back from Activity until
 * claimed — that reclaim is the recourse, and what voids an expired note.
 */
export function QrCash({ back }: { back: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [denom, setDenom] = useState<number>(5);
  const [chain, setChain] = useState<ChainChoice>("sei");
  const [days, setDays] = useState<number>(30);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<{ url: string; hash: string; denom: number; days: number; qr: string } | null>(null);
  const max = chain === "base" ? maxSpendable(w.baseState ?? undefined, 2)
    : chain === "elysium" ? maxSpendable(w.elysiumState ?? undefined, 2)
    : chain === "stellar" ? (w.stellarBalance ? w.stellarBalance.maxSpendable.USDC / 10n : 0n)
    : maxSpendable(w.state ?? undefined, 2);
  const chainName = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium" }[chain];
  const symbol = chain === "elysium" ? "MockUSDC" : "USDC";
  const chains = (["sei", "base", "stellar", "elysium"] as ChainChoice[])
    .filter((c) => c === "sei" || (c === "base" && !!SOLVER_URL) || (c === "stellar" && STELLAR_ENABLED) || (c === "elysium" && ELYSIUM_ENABLED));
  const amount = BigInt(denom) * 1_000_000n;

  useEffect(() => {
    if (!note || note.qr) return;
    QRCode.toDataURL(note.url, { width: 640, margin: 2, errorCorrectionLevel: "M" })
      .then((qr) => setNote((n) => (n ? { ...n, qr } : n)))
      .catch(() => setErr("Couldn't draw the QR code. The link below still works."));
  }, [note]);

  const start = async () => {
    setErr(null);
    if (amount > max) return setErr(max === 0n
      ? `You have no ${symbol} in your private ${chainName} balance. Add some first, or claim a link into it.`
      : `You can print up to ${fmt(max, 2)} ${symbol} in one note. Combine notes in Activity if your balance is split.`);
    const defs = [
      { id: "sync", label: `Read the ${chainName} pool` },
      { id: "prove", label: "Prove the note on this device" },
      { id: "submit", label: "Submit through the testnet sponsor" },
      { id: "final", label: "Update your balance" },
    ];
    let r: { url: string; hash: string } | null = null;
    if (chain === "base" && w.baseWallet) r = (await op.run(defs, (rep) => createLinkBase(w.baseWallet!, amount, rep))) ?? null;
    else if (chain === "elysium" && w.elysiumWallet) r = (await op.run(defs, (rep) => createLinkElysium(w.elysiumWallet!, amount, rep))) ?? null;
    else if (chain === "stellar" && w.address) {
      const q = await getStellarAdapter().quoteSendFromStellar({ ctx: { batinAddress: w.address }, asset: "USDC", amount: usdc6ToStellar7(amount), destination: { kind: "link" } }).catch((e) => { setErr(explain(e).message); return null; });
      if (!q) return;
      const res = await op.run(defs, (rep) => getStellarAdapter().executeSendFromStellar({
        ctx: { batinAddress: w.address! }, quote: q,
        report: (stage, state, detail) => rep(stage === "sync" ? "sync" : stage === "prove" ? "prove" : stage === "submit" ? "submit" : "final", state, detail),
      }));
      if (res?.status === "sent" && res.linkUrl) r = { url: res.linkUrl, hash: res.stellarTxHash ?? "" };
      else if (res) return setErr("The note didn't land. Check your Stellar balance before trying again, so you don't print twice.");
    } else if (chain === "sei") {
      let relayer: Hex;
      try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
      r = (await op.run(defs, (rep) => createLink(w.wallet!, relayer, 2, amount, rep))) ?? null;
    }
    if (r) {
      await w.log({ kind: "link", asset: 2, amount: amount.toString(), hash: r.hash, note: `QR cash ${denom} ${symbol}`, chain, link: chain === "stellar" ? r.url : undefined });
      w.refresh(); if (chain === "base") w.refreshBase(); if (chain === "elysium") w.refreshElysium(); if (chain === "stellar") w.refreshStellar();
      setNote({ url: r.url, hash: r.hash, denom, days, qr: "" });
    }
  };

  if (note) return (
    <>
      <Top title="QR cash" onBack={back} />
      <div className="app-col"><div className="screen">
        <div className="cashnote" id="cashnote">
          <div className="cashnote-head"><span>BATIN</span><span>TESTNET · NOT REAL MONEY</span></div>
          <p className="cashnote-amt">{note.denom} <small>USDC</small></p>
          {note.qr ? <img className="cashnote-qr" src={note.qr} alt="QR code holding this cash note. Anyone who scans it can claim the money." width={260} height={260} /> : <p className="tiny">Drawing QR…</p>}
          <p className="cashnote-how">Scan to claim. You choose where it lands: private balance or a public address. No wallet needed first.</p>
          <div className="cashnote-meta">
            <span>Serial {noteSerial(note.url)}</span>
            <span>Claim by {expiryText(note.days)}</span>
          </div>
          <p className="cashnote-warn">This note is cash. Whoever holds it can claim it, first claim wins. Keep it like money. After the date above the sender may take it back.</p>
        </div>
        <div className="no-print">
          <button className="btn block" onClick={() => window.print()}>Print / save as PDF</button>
          <button className="btn ghost block" onClick={async () => { try { await navigator.clipboard.writeText(note.url); say("Link copied. Clipboard history keeps copies; the printed note is safer."); } catch { say("Copy isn't allowed here."); } }}>Copy claim link instead</button>
          <ul className="ticks" style={{ fontSize: "0.9375rem" }}>
            <li>Changed your mind, or note lost? Take it back from Activity while it&apos;s unclaimed. That voids the paper.</li>
            <li>Hand it over in person. A photo of this note is the money.</li>
            <li>Small notes only, like cash. Print several instead of one big one.</li>
          </ul>
          <button className="btn ghost block" onClick={() => { setNote(null); op.reset(); }}>Print another note</button>
          <button className="btn ghost block" onClick={back}>Done</button>
        </div>
      </div></div>
      {toast}
    </>
  );

  return (
    <>
      <Top title="QR cash" onBack={back} />
      <div className="app-col"><div className="screen">
        <h2>Print money</h2>
        <p className="intro">Turn private balance into a paper note. Hand it to anyone; they scan and choose where it lands, private balance or public address, no wallet needed first. It can&apos;t go to the wrong chain, and you can take it back from Activity until it&apos;s claimed.</p>
        {chains.length > 1 ? (
          <div className="field">
            <label>Fund the note from</label>
            <div className="seg" role="group" aria-label="Fund the note from">
              {chains.map((c) => (
                <button key={c} type="button" aria-pressed={chain === c} onClick={() => setChain(c)}>{{ sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium" }[c]}</button>
              ))}
            </div>
            <p className="help">The note holds {symbol} from your private {chainName} balance.{chain === "elysium" ? " MockUSDC is test money with no value." : ""} Whoever scans it claims on the claim screen.</p>
          </div>
        ) : null}
        <div className="field">
          <label>Denomination ({symbol}, testnet)</label>
          <div className="seg" role="group" aria-label="Denomination">
            {DENOMINATIONS.map((d) => (
              <button key={d} type="button" aria-pressed={denom === d} onClick={() => setDenom(d)}>{d}</button>
            ))}
          </div>
          <p className="help">In your private {chainName} balance: {fmt(chain === "base" ? w.baseState?.balances["2"] ?? 0n : chain === "elysium" ? w.elysiumState?.balances["2"] ?? 0n : chain === "stellar" ? (w.stellarBalance?.usdc ?? 0n) / 10n : w.state?.balances["2"] ?? 0n, 2)} {symbol}. Small notes, like cash.</p>
        </div>
        <div className="field">
          <label>Claim by</label>
          <div className="seg" role="group" aria-label="Claim by">
            {EXPIRY_DAYS.map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>
            ))}
          </div>
          <p className="help">Printed on the note ({expiryText(days)}). After that, take it back from Activity to void the paper.</p>
        </div>
        {op.steps ? op.view : null}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" onClick={start} disabled={op.running}>Make {denom} {symbol} note</button>
        <p className="tiny">Bearer instrument: whoever holds the note can claim it, first claim wins. Testnet only, unaudited, not real money.</p>
      </div></div>
      {toast}
    </>
  );
}
