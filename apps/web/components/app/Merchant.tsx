"use client";
// Payment requests / merchant receive (2026-12-16). Anyone asks to be paid:
// amount, purpose, reference, expiry -> QR/link bound to their batin1 address.
// Payer scans, pays from any chain's private balance, money lands in the
// receiver's private balance (claiming is automatic; withdraw after).
// Guest flow lives at /request: one passkey tap makes the claim identity.
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { merchantRequestFor, formatMerchantRequest } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { AmountField, ShareCopy, ChainMark, useToast } from "./ui";
import { fmt, parseAmount, explain } from "@/lib/wallet/engine";
import { ASSETS, STELLAR_ENABLED, type AssetId } from "@/lib/config";
import { getStellarAdapter } from "@/lib/wallet/stellar-adapter";

export const EXPIRY_CHOICES = [
  { label: "1 hour", secs: 3600 },
  { label: "1 day", secs: 86400 },
  { label: "7 days", secs: 7 * 86400 },
  { label: "No expiry", secs: 0 },
] as const;

export function RequestQr({ url, alt }: { url: string; alt: string }) {
  const [qr, setQr] = useState("");
  useEffect(() => {
    let gone = false;
    QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: "M" })
      .then((d) => { if (!gone) setQr(d); }).catch(() => {});
    return () => { gone = true; };
  }, [url]);
  return qr
    ? <img className="cashnote-qr" src={qr} alt={alt} width={260} height={260} style={{ maxWidth: "100%", height: "auto" }} />
    : <p className="tiny">Drawing QR…</p>;
}

export interface MerchantDraft { amount: string; name: string; purpose: string; reference: string; expirySecs: number; /** 2 USDC (default), 3 USDG, 4 cNGN. Non-USDC mints a v4 request. */ assetId?: 2 | 3 | 4; }

/** Create-request form + QR. Wallet must be unlocked (guest page creates it first). */
/**
 * One request for money. `linkFirst` (Receive, Checkout, a guest's request): the main act is
 * "Create link", with share and copy up front and the QR one tap away. Without it (the till), the QR leads.
 */
export function MerchantRequestCard({ initial, linkFirst = false }: { initial?: Partial<MerchantDraft>; linkFirst?: boolean }) {
  const [showQr, setShowQr] = useState(!linkFirst);
  const w = useWallet();
  const [toast, say] = useToast();
  const [amount, setAmount] = useState(initial?.amount ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [purpose, setPurpose] = useState(initial?.purpose ?? "");
  const [reference, setReference] = useState(initial?.reference ?? "");
  const [expirySecs, setExpirySecs] = useState(initial?.expirySecs ?? 86400);
  const assetId = (initial?.assetId ?? 2) as AssetId;
  const symbol = ASSETS[assetId].symbol;
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<{ amount: bigint; expiry: number } | null>(null);

  const [making, setMaking] = useState(false);
  const make = async () => {
    setErr(null);
    if (!w.address) return setErr("Unlock your wallet first.");
    let amt = 0n;
    if (amount.trim()) {
      try { amt = parseAmount(amount, assetId); } catch (e) { return setErr(explain(e).message); }
      if (amt <= 0n) return setErr("Amount must be above zero, or leave it empty and they choose.");
    }
    const expiry = expirySecs > 0 ? Math.floor(Date.now() / 1000) + expirySecs : 0;
    setMaking(true);
    try {
      // v3: carry deposit addresses so anyone can pay normal USDC from any
      // wallet; it auto-shields into this private balance on arrival.
      // Stellar account + USDC trustline prepared now, best-effort: if setup
      // fails the QR still works for EVM chains + private payment.
      let stellarDeposit: string | undefined;
      if (STELLAR_ENABLED && assetId === 2) {
        try {
          const acct = await getStellarAdapter().prepareDepositAccount({ batinAddress: w.address });
          if (acct.exists && acct.usdcTrustline) stellarDeposit = acct.address;
        } catch { /* EVM + private paths still work */ }
      }
      // Register the shield watcher (signed) so manual payments to the
      // derived escrow address sweep even if Add was never opened.
      try {
        if (assetId === 2) await fetch("/api/solver/shield-address", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ receiver: w.address, auth: w.signShield("standing") }),
        });
      } catch { /* escrow still holds funds safely; sweep on next register */ }
      const req = merchantRequestFor(w.address, {
        assetId: BigInt(assetId),
        amount: amt, expiry, name, purpose, reference,
        // Deposit addresses are USDC-only rails; a non-USDC (v4) request
        // carries none, so nobody is invited to send USDC against it.
        ...(assetId === 2 ? { evmDeposit: w.entry?.address, stellarDeposit } : {}),
      });
      setUrl(formatMerchantRequest(req, location.origin));
      setMade({ amount: amt, expiry });
      void w.saveAsk({
        asset: assetId, amount: amt.toString(),
        label: purpose.trim() || reference.trim() || "Payment request",
        name: name.trim() || undefined, reference: reference.trim() || undefined,
        expiry: expiry || undefined,
      });
    } catch (e) { setErr(explain(e).message); } finally { setMaking(false); }
  };

  // No auto-create (audit Slice B): checkout URL params are attacker-
  // controlled, so a request is only made when the receiver taps create
  // after seeing the amount/name/reference prefilled from the link.

  const reset = () => { setUrl(null); setMade(null); setShowQr(!linkFirst); };

  // name, note, reference and expiry: up front at the till, folded away when the link leads
  const optional = (
    <>
      <div className="field">
        <label htmlFor="mr-name">Your name or shop, optional</label>
        <input id="mr-name" className="input" maxLength={32} placeholder="Your name or shop" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="mr-purpose">What is it for, optional</label>
        <input id="mr-purpose" className="input" maxLength={64} placeholder="What is this payment for?" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="mr-ref">Reference, optional</label>
        <input id="mr-ref" className="input" maxLength={24} placeholder="Reference" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>
      <div className="seg" role="group" aria-label="Request expiry">
        {EXPIRY_CHOICES.map((c) => (
          <button key={c.label} type="button" aria-pressed={expirySecs === c.secs} onClick={() => setExpirySecs(c.secs)}>{c.label}</button>
        ))}
      </div>
    </>
  );

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {!url ? (<>
        <AmountField asset={assetId} value={amount} onChange={setAmount} label={`Amount (${symbol})`}
          help={assetId === 2
            ? "Leave it empty and they choose. They can pay from Batin or from any wallet on Sei, Base, Stellar, Elysium, BNB, Celo or Robinhood. It turns private by itself."
            : `Leave it empty and they choose. They pay ${symbol} from their Sei private balance in Batin.`} />
        {linkFirst ? null : optional}
        {linkFirst ? (
          <details className="more-opts">
            <summary>Add your name, a note or an expiry</summary>
            {optional}
          </details>
        ) : null}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" type="button" onClick={make} disabled={!w.address || making}>{making ? (linkFirst ? "Creating your link…" : "Preparing your deposit addresses…") : linkFirst ? "Create link" : "Make payment QR"}</button>
        <p className="tiny">Anyone can pay it. Only you can spend what arrives.</p>
      </>) : (<>
        <div style={{ textAlign: "center", display: "grid", gap: 8, justifyItems: "center" }}>
          <p className="label">{name.trim() ? `Pay ${name.trim()}` : linkFirst ? "Your payment link" : "Scan to pay"}</p>
          <h2 style={{ margin: 0 }}>{made && made.amount > 0n ? `${fmt(made.amount, assetId)} ${symbol}` : "Pay any amount"}</h2>
          {purpose.trim() ? <p className="intro" style={{ margin: 0 }}>{purpose.trim()}</p> : null}
          {reference.trim() ? <p className="tiny">Reference <span className="mono">{reference.trim()}</span></p> : null}
          {linkFirst ? <p className="link-line mono" aria-label="Payment link">{url.replace(/^https?:\/\//, "")}</p> : null}
          {linkFirst ? (
            <ShareCopy value={url} label="Share link" shareTitle={name.trim() ? `Pay ${name.trim()} on Batin` : "Pay me privately on Batin"} toast={say}
              copyWarning="Copied. Anyone with the link can pay you. They cannot spend your money." />
          ) : null}
          {showQr ? <RequestQr url={url} alt="QR code for this payment request. Scanning it opens Batin to pay." /> : (
            <button className="btn ghost" type="button" onClick={() => setShowQr(true)}>Show QR code</button>
          )}
          <p className="tiny">
            {made && made.expiry > 0
              ? `Expires ${new Date(made.expiry * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.`
              : "No expiry."}
          </p>
          <p className="tiny" aria-hidden="true">
            {(["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"] as const).map((c) => <ChainMark key={c} chain={c} size={20} />)}
          </p>
        </div>
        {linkFirst ? null : <ShareCopy value={url} label="Share request" shareTitle={name.trim() ? `Pay ${name.trim()} on Batin` : "Pay me privately on Batin"} toast={say}
          copyWarning="Copied. Anyone with the link can pay you. They cannot spend your money." />}
        <button className="btn ghost block" type="button" onClick={reset}>New request</button>
      </>)}
      {toast}
    </div>
  );
}

/** Request list with status/receipt, for Receive and Activity. */
export function RequestList() {
  const w = useWallet();
  if (!w.asks.length) return null;
  const now = Math.floor(Date.now() / 1000);
  return (
    <>
      <div className="h-sec"><h3>Payment requests</h3></div>
      <ul className="list">
        {w.asks.map((a) => {
          const fixed = a.amount !== "0";
          const expired = !!a.expiry && now > a.expiry && !a.paidCommitment;
          const amb = fixed && w.ambiguous.some((x) => x.asset === a.asset && x.amount === a.amount);
          return (
            <li key={a.id}>
              <span className="t">{a.reference ? `${a.reference} · ` : ""}{a.label || "Request"}</span>
              <span className="v">{fixed ? `${fmt(BigInt(a.amount), 2)} USDC` : "Any amount"}</span>
              <span className="s">
                {a.paidCommitment
                  ? `Paid${a.paidChain ? ` on ${a.paidChain}` : ""}. In your private balance. Receipt in Activity.`
                  : expired ? "Expired. Make a new QR to be paid."
                  : amb ? "A matching payment arrived, but another request asks for the same amount. Batin will not guess."
                  : fixed ? "Waiting for payment. This device marks it paid when a matching note arrives (Sei matching; other chains show in balance/Activity)."
                  : "Waiting. Amount wasn't fixed, so a payment can't be tied to this."}
                {a.expiry && !a.paidCommitment && !expired ? ` Expires ${new Date(a.expiry * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.` : ""}
              </span>
              {!a.paidCommitment ? <span className="x"><button className="btn ghost" type="button" onClick={() => w.cancelAsk(a.id)}>Cancel</button></span> : null}
            </li>
          );
        })}
      </ul>
      <p className="tiny">Cancelling doesn&apos;t stop someone paying an old link. Expiry does.</p>
    </>
  );
}
