"use client";
import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { ChainMark, Top, useToast } from "./ui";
import { IconCheck } from "./icons";
import { createLink, createLinkBase, createLinkElysium, createLinkBnb, createLinkCelo, createLinkRobinhood, explain, fmt, maxSpendable } from "@/lib/wallet/engine";
import { SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED } from "@/lib/config";
import { getStellarAdapter, usdc6ToStellar7 } from "@/lib/wallet/stellar-adapter";
import type { ChainChoice } from "./Screens";
import { DENOMINATIONS, EXPIRY_DAYS, expiryText, noteSerial } from "@/lib/wallet/qrcash";
import { classifyPayUrl } from "@/lib/wallet/redirection";

/**
 * QR cash: print money. Creates a normal claim link from the private Sei
 * balance and renders it as a printable bearer note. Receiver scans and
 * chooses where it lands (Sei private / Base private / public address) on
 * the existing claim screen. Sender can take it back from Activity until
 * claimed — that reclaim is the recourse, and what voids an expired note.
 */
export function QrCash({ back, initialMode = "give" }: { back: () => void; initialMode?: "give" | "receive" }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [denom, setDenom] = useState<number>(5);
  const [chain, setChain] = useState<ChainChoice>("sei");
  const [days, setDays] = useState<number>(30);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<"give" | "receive">(initialMode);
  const [paste, setPaste] = useState("");
  const [scanErr, setScanErr] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [external, setExternal] = useState<{ url: string; origin: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [note, setNote] = useState<{ url: string; hash: string; denom: number; days: number; qr: string } | null>(null);
  const spendable: Record<ChainChoice, bigint> = {
    sei: maxSpendable(w.state ?? undefined, 2),
    base: maxSpendable(w.baseState ?? undefined, 2),
    stellar: w.stellarBalance ? w.stellarBalance.maxSpendable.USDC / 10n : 0n,
    elysium: maxSpendable(w.elysiumState ?? undefined, 2),
    bnb: maxSpendable(w.bnbState ?? undefined, 2),
    celo: maxSpendable(w.celoState ?? undefined, 2),
    robinhood: maxSpendable(w.robinhoodState ?? undefined, 3),
  };
  const balance: Record<ChainChoice, bigint> = {
    sei: w.state?.balances["2"] ?? 0n,
    base: w.baseState?.balances["2"] ?? 0n,
    stellar: (w.stellarBalance?.usdc ?? 0n) / 10n,
    elysium: w.elysiumState?.balances["2"] ?? 0n,
    bnb: w.bnbState?.balances["2"] ?? 0n,
    celo: w.celoState?.balances["2"] ?? 0n,
    robinhood: w.robinhoodState?.balances["3"] ?? 0n,
  };
  const max = spendable[chain];
  const chainName = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium", bnb: "BNB", celo: "Celo", robinhood: "Robinhood" }[chain];
  const symbol = chain === "robinhood" ? "USDG" : chain === "elysium" || chain === "bnb" ? "USDC" : "USDC";
  const chains = (["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"] as ChainChoice[])
    .filter((c) => c === "sei" || (c === "base" && !!SOLVER_URL) || (c === "stellar" && STELLAR_ENABLED) || (c === "elysium" && ELYSIUM_ENABLED) || (c === "bnb" && BNB_ENABLED) || (c === "celo" && CELO_ENABLED) || (c === "robinhood" && ROBINHOOD_ENABLED));
  const amount = BigInt(denom) * 1_000_000n;
  const minNote = BigInt(Math.min(...DENOMINATIONS)) * 1_000_000n;
  // Preselect the chain holding the most spendable real USDC, visibly.
  // Once the user taps a chain themselves, never move it under them.
  const chainTouched = useRef(false);
  const spendKey = chains.map((c) => spendable[c].toString()).join(",");
  useEffect(() => {
    if (chainTouched.current) return;
    const real = chains.filter((c) => c !== "elysium" && c !== "bnb" && c !== "robinhood");
    const best = [...real, ...chains.filter((c) => c === "elysium" || c === "bnb" || c === "robinhood")]
      .sort((a, b) => (spendable[b] > spendable[a] ? 1 : spendable[b] < spendable[a] ? -1 : 0))[0];
    // Only auto-pick a real chain; USDC test money needs an explicit tap
    // unless it is the only funded chain.
    if (best && spendable[best] >= minNote && ((best !== "elysium" && best !== "bnb" && best !== "robinhood") || real.every((c) => spendable[c] < minNote))) setChain(best);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spendKey]);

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
    else if (chain === "bnb" && w.bnbWallet) r = (await op.run(defs, (rep) => createLinkBnb(w.bnbWallet!, amount, rep))) ?? null;
    else if (chain === "celo" && w.celoWallet) r = (await op.run(defs, (rep) => createLinkCelo(w.celoWallet!, amount, rep))) ?? null;
    else if (chain === "robinhood" && w.robinhoodWallet) r = (await op.run(defs, (rep) => createLinkRobinhood(w.robinhoodWallet!, amount, rep, 3))) ?? null;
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
      await w.log({ kind: "link", asset: chain === "robinhood" ? 3 : 2, amount: amount.toString(), hash: r.hash, note: `QR cash ${denom} ${symbol}`, chain, link: chain === "stellar" ? r.url : undefined });
      w.refresh(); if (chain === "base") w.refreshBase(); if (chain === "elysium") w.refreshElysium(); if (chain === "bnb") w.refreshBnb(); if (chain === "celo") w.refreshCelo(); if (chain === "robinhood") w.refreshRobinhood(); if (chain === "stellar") w.refreshStellar();
      setNote({ url: r.url, hash: r.hash, denom, days, qr: "" });
    }
  };


  const openClaim = (raw: string) => {
    // Known Batin claim routes open in-app. Anything else — including a
    // Batin-looking path on a foreign origin — is external and needs an
    // explicit origin confirmation; a scanned QR must not silently
    // navigate this wallet to an arbitrary site.
    const s = raw.trim();
    const c = classifyPayUrl(s, location.origin);
    if (c.kind === "batin" && /^\/(c|claim)(\/|$)/.test(c.path)) { location.href = c.path; return; }
    if (c.kind === "external") { setExternal({ url: c.url, origin: c.origin }); setScanErr(null); return; }
    setScanErr("That doesn't look like a Batin note or claim link. Paste the full link from the note.");
  };
  const scan = async () => {
    setScanErr(null);
    const BD = (window as any).BarcodeDetector;
    if (!BD || !navigator.mediaDevices?.getUserMedia) { setScanErr("Camera scanning isn't available in this browser. Use your phone camera on the note, or paste the claim link below."); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const v = videoRef.current; if (!v) { stream.getTracks().forEach((x) => x.stop()); return; }
      setScanning(true);
      v.srcObject = stream; await v.play();
      const det = new BD({ formats: ["qr_code"] });
      const t0 = Date.now();
      const tick = async () => {
        if (Date.now() - t0 > 60_000) { stream.getTracks().forEach((x) => x.stop()); setScanning(false); setScanErr("No QR found. Try again, or paste the claim link below."); return; }
        try { const codes = await det.detect(v); if (codes?.[0]?.rawValue) { stream.getTracks().forEach((x) => x.stop()); openClaim(codes[0].rawValue); return; } } catch {}
        requestAnimationFrame(tick);
      };
      tick();
    } catch { setScanning(false); setScanErr("Camera was blocked. Allow camera access, use your phone camera on the note, or paste the claim link below."); }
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
            <li>Lost it? Take it back from Activity while it&apos;s unclaimed.</li>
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
        <div className="seg" role="group" aria-label="QR cash direction">
          <button type="button" aria-pressed={mode === "give"} onClick={() => setMode("give")}>Give cash</button>
          <button type="button" aria-pressed={mode === "receive"} onClick={() => setMode("receive")}>Receive cash</button>
        </div>
        {mode === "receive" ? (<>
        <div className="flow-head"><h2>Receive QR cash</h2>
        <p className="intro">Scan a paper note to claim it.</p></div>
        <div className={scanning ? "scan-frame" : "scan-frame idle"}>
          <video ref={videoRef} playsInline muted hidden={!scanning} aria-label="Camera preview for scanning a QR cash note" />
          <span className="scan-reticle" aria-hidden="true" />
          <p className="scan-hint">{scanning ? "Point at the note's QR code" : "Your camera opens here"}</p>
        </div>
        <button className="btn block" onClick={scan} disabled={scanning}>{scanning ? "Scanning…" : "Scan a note"}</button>
        {external ? (
          <div className="notice" role="alert"><p><strong>That QR code leaves Batin.</strong></p>
            <p className="tiny">It points to <span className="mono">{external.origin}</span>, which is not Batin. A claim page there is not a Batin claim and can ask for anything. Only open it if you trust that site.</p>
            <div className="row2">
              <button className="btn ghost" type="button" onClick={() => setExternal(null)}>Stay in Batin</button>
              <button className="btn" type="button" onClick={() => { location.href = external.url; }}>Open {external.origin}</button>
            </div></div>
        ) : null}
        {scanErr ? <p className="field err" role="alert">{scanErr}</p> : null}
        <details className="paste-alt">
          <summary>Paste the claim link instead</summary>
          <div className="field">
            <label htmlFor="qr-paste">Claim link from the note</label>
            <input id="qr-paste" className="input mono addr-input" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="https://batin.online/c#…" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setPaste((await navigator.clipboard.readText()).trim()); } catch { say("Paste isn't allowed here. Long-press the box instead."); } }}>Paste</button>
            </div>
          </div>
          <button className="btn ghost block" disabled={!paste.trim()} onClick={() => openClaim(paste)}>Open claim</button>
        </details>
        <p className="tiny">A note is bearer cash: whoever claims first gets it. Claim it as soon as you receive it.</p>
        </>) : (<>
        <h2>Print money</h2>

        <p className="intro">Print money as a paper note. Whoever scans it first claims it.</p>
        <div className="field">
          <span className="lab">1. Choose which chain pays for the note</span>
          <ul className="asset-rows" role="group" aria-label="Choose which chain pays for the note">
            {chains.map((c) => {
              const name = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium", bnb: "BNB", celo: "Celo", robinhood: "Robinhood" }[c];
              const sym = c === "elysium" || c === "bnb" ? "USDC" : "USDC";
              const enough = spendable[c] >= minNote;
              return (
                <li key={c}>
                  <button type="button" className="asset-row qr-chain" aria-pressed={chain === c} disabled={!enough}
                    onClick={() => { chainTouched.current = true; setChain(c); setErr(null); }}
                    aria-label={enough ? `Fund the note from ${name}, private balance ${fmt(balance[c], 2)} ${sym}` : `${name} cannot fund a note: ${spendable[c] === 0n ? "no private balance" : `only ${fmt(spendable[c], 2)} ${sym} spendable in one note`}`}>
                    <ChainMark chain={c} />
                    <span className="ar-t">
                      <b>{name}{c === "elysium" || c === "bnb" ? " · test money" : ""}</b>
                      <small>{enough
                        ? chain === c ? "Selected. This balance pays for the note" : "Tap to fund the note from here"
                        : spendable[c] === 0n ? "No private balance here yet" : `Only ${fmt(spendable[c], 2)} ${sym} spendable in one note. Too small`}</small>
                    </span>
                    <span className="ar-v">{fmt(balance[c], 2)} <span className="sym">{sym}</span></span>
                    {chain === c ? <span className="pill" aria-hidden="true"><IconCheck width={14} height={14} /></span> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="help">From your {chainName} balance.{chain === "elysium" || chain === "bnb" ? " USDC is test money." : ""}</p>
        </div>
        <div className="field">
          <span className="lab">2. Denomination ({symbol} from {chainName}, testnet)</span>
          <div className="seg" role="group" aria-label="Denomination">
            {DENOMINATIONS.map((d) => (
              <button key={d} type="button" aria-pressed={denom === d} disabled={BigInt(d) * 1_000_000n > max}
                title={BigInt(d) * 1_000_000n > max ? `More than your spendable ${chainName} balance` : undefined}
                onClick={() => { setDenom(d); setErr(null); }}>{d}</button>
            ))}
          </div>
          <p className="help">Private {chainName} balance: {fmt(balance[chain], 2)} {symbol}{max < balance[chain] ? `, up to ${fmt(max, 2)} in one note` : ""}. Small notes, like cash.</p>
        </div>
        <div className="field">
          <span className="lab">Claim by</span>
          <div className="seg" role="group" aria-label="Claim by">
            {EXPIRY_DAYS.map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{d} days</button>
            ))}
          </div>
          <p className="help">Printed on the note ({expiryText(days)}).</p>
        </div>
        {op.steps ? op.view : null}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        {amount > max ? <p className="field err" role="alert">{max === 0n
          ? `No spendable ${symbol} on ${chainName}. Pick a funded chain above, or Add money first.`
          : `A ${denom} ${symbol} note is more than your spendable ${chainName} balance (${fmt(max, 2)}). Pick a smaller denomination or another chain.`}</p> : null}
        <button className="btn block" onClick={start} disabled={op.running || amount > max}>Make {denom} {symbol} note from {chainName}</button>
        <p className="tiny">A note is cash. Whoever claims it first gets it.</p>
        </>)}
      </div></div>
      {toast}
    </>
  );
}
