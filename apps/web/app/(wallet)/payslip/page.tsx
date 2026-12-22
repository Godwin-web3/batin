"use client";
// Payslip view: data lives in the URL fragment, never sent to a server.
// Shows only this employee's pay. Checksum makes edits show as invalid.
import { useEffect, useState } from "react";
import { decodePayslip, payslipText, type Payslip } from "@/lib/wallet/payroll";
import { verifyAuth } from "@batin/sdk";
import { txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl, stellarTxUrl } from "@/lib/config";
import { checkPin, confirmPin, addressFingerprint } from "@/lib/wallet/redirection";

export default function Page() {
  const [slip, setSlip] = useState<Payslip | null | undefined>(undefined);
  const [signerChanged, setSignerChanged] = useState<string | null>(null);
  useEffect(() => {
    const h = location.hash;
    // Strip the fragment once read: pay details must not sit in history.
    if (h) history.replaceState(history.state, "", location.pathname);
    const s = decodePayslip(h, verifyAuth);
    if (s?.verified && s.employerAddress) {
      const pin = checkPin("payslip", s.employer, s.employerAddress);
      if (pin.status === "changed") setSignerChanged(pin.oldFingerprint);
      else confirmPin("payslip", s.employer, s.employerAddress);
    }
    setSlip(s);
  }, []);
  if (slip === undefined) return <main className="app-col"><div className="screen"><p className="intro">Opening payslip…</p></div></main>;
  if (!slip) return (
    <main className="app-col"><div className="screen">
      <h2>This payslip link isn't complete</h2>
      <p className="intro">Ask your employer to share the full payslip link again. Nothing was shown or sent anywhere.</p>
      <a className="btn block" href="/app">Open Batin</a>
    </div></main>
  );
  const explorer = slip.tx
    ? slip.chain === "base" ? baseTxUrl(slip.tx) : slip.chain === "elysium" ? elysiumTxUrl(slip.tx) : slip.chain === "bnb" ? bnbTxUrl(slip.tx) : slip.chain === "celo" ? celoTxUrl(slip.tx) : slip.chain === "robinhood" ? robinhoodTxUrl(slip.tx) : slip.chain === "stellar" ? stellarTxUrl(slip.tx) : txUrl(slip.tx)
    : null;
  return (
    <main className="app-col"><div className="screen">
      <p className="label">Payslip {slip.ref}</p>
      <h2>{slip.amount} {slip.symbol}</h2>
      <p className="intro">{slip.employee} · {slip.period}</p>
      <dl className="pay-kv">
        <div><dt>Employer</dt><dd>{slip.employer}</dd></div>
        <div><dt>Employee</dt><dd>{slip.employee}</dd></div>
        <div><dt>Period</dt><dd>{slip.period}</dd></div>
        <div><dt>Date</dt><dd>{slip.date}</dd></div>
        <div><dt>Chain</dt><dd>{slip.chain}</dd></div>
        <div><dt>Status</dt><dd>{slip.status === "link" ? "Claim link issued" : "Paid to private balance"}</dd></div>
      </dl>
      {slip.verified
        ? <p className="tiny">Signed by the employer&apos;s Batin wallet{slip.employerAddress ? <> · signer fingerprint <span className="mono">{addressFingerprint(slip.employerAddress)}</span></> : null} — the amount and details cannot be edited without breaking the signature. The employer name itself is self-asserted; the fingerprint is what identifies the signer.</p>
        : <p className="notice rubric" role="alert">Unsigned payslip: anyone could have made or edited this link. Do not rely on it as proof of pay — ask your employer to share a signed one from Batin.</p>}
      {signerChanged ? <p className="notice rubric" role="alert">This payslip is signed by a different wallet than earlier payslips from &ldquo;{slip.employer}&rdquo; on this device (was fingerprint {signerChanged}). Ask your employer to confirm the change another way before relying on it.</p> : null}
      <p className="tiny">Only your pay is on this payslip. Nobody else's salary, and no balance. The amount is hidden on-chain; this is your employer's issued record{explorer ? <> and the private transfer is <a href={explorer}>on the explorer</a></> : null}. Testnet only, unaudited.</p>
      <button className="btn block" type="button" onClick={() => window.print()}>Print or save PDF</button>
      <button className="btn ghost block" type="button" onClick={() => navigator.clipboard?.writeText(payslipText(slip))}>Copy payslip text</button>
      <a className="btn ghost block" href="/app">Open Batin</a>
    </div></main>
  );
}
