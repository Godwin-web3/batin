"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, useToast } from "./ui";
import { createLink, explain, fmt, maxSpendable } from "@/lib/wallet/engine";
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
  const [days, setDays] = useState<number>(30);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<{ url: string; hash: string; denom: number; days: number; qr: string } | null>(null);
  const max = maxSpendable(w.state ?? undefined, 2);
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
      ? "You have no USDC in your private balance. Add some first, or claim a link into it."
      : `You can print up to ${fmt(max, 2)} USDC in one note. Combine notes in Activity if your balance is split.`);
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const defs = [
      { id: "sync", label: "Read the pool" },
      { id: "prove", label: "Prove the note on this device" },
      { id: "submit", label: "Submit through the testnet sponsor" },
      { id: "final", label: "Update your balance" },
    ];
    const r = await op.run(defs, (rep) => createLink(w.wallet!, relayer, 2, amount, rep));
    if (r) {
      await w.log({ kind: "link", asset: 2, amount: amount.toString(), hash: r.hash, note: `QR cash ${denom} USDC` });
      w.refresh();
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
        <div className="field">
          <label>Denomination (USDC, testnet)</label>
          <div className="seg" role="group" aria-label="Denomination">
            {DENOMINATIONS.map((d) => (
              <button key={d} type="button" aria-pressed={denom === d} onClick={() => setDenom(d)}>{d}</button>
            ))}
          </div>
          <p className="help">In your private balance: {fmt(w.state?.balances["2"] ?? 0n, 2)} USDC. Small notes, like cash.</p>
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
        <button className="btn block" onClick={start} disabled={!w.state || op.running}>Make {denom} USDC note</button>
        <p className="tiny">Bearer instrument: whoever holds the note can claim it, first claim wins. Testnet only, unaudited, not real money.</p>
      </div></div>
      {toast}
    </>
  );
}
