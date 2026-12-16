"use client";
// Guest payment request (/request): a merchant/freelancer/friend with no
// Batin wallet asks to be paid. Form first, then one passkey tap creates the
// claim identity (wallet seed sealed on this device, passkey cloud backup
// on), then the QR appears. No balance, no onboarding tour. When paid, money
// lands in their private balance automatically; withdraw after, one tap.
import { useState } from "react";
import Link from "next/link";
import { useWallet } from "./WalletProvider";
import { StartFlow } from "./Start";
import { Unlock, RestoreFlow } from "./Onboarding";
import { Top, Busy } from "./chrome";
import { MerchantRequestCard, RequestList, EXPIRY_CHOICES, type MerchantDraft } from "./Merchant";

export function GuestRequest() {
  const w = useWallet();
  const [draft, setDraft] = useState<MerchantDraft>({ amount: "", name: "", purpose: "", reference: "", expirySecs: 86400 });
  const [step, setStep] = useState<"form" | "passkey" | "restore">("form");
  const [err, setErr] = useState<string | null>(null);

  if (w.phase === "loading") {
    return <div className="app"><Top title="Request payment" /><div className="app-col"><main id="main"><Busy text="Opening…" /></main></div></div>;
  }
  if (step === "restore" && w.phase !== "ready") {
    return <div className="app"><RestoreFlow onDone={() => setStep("form")} onBack={() => setStep("form")} /></div>;
  }
  if (w.phase === "locked") {
    return <div className="app"><Unlock onRestoreDifferent={() => setStep("restore")} /></div>;
  }
  if (w.phase === "ready") {
    return (
      <div className="app"><Top title="Request payment" /><div className="app-col"><main id="main"><div className="screen">
        <h2>Get paid privately</h2>
        <p className="intro">Show the QR or share the link. They pay from any chain&apos;s private balance; it lands in yours automatically. Withdraw to your usual wallet any time after.</p>
        <MerchantRequestCard initial={draft} autoCreate={!!draft.amount || !!draft.purpose || !!draft.name} />
        <RequestList />
        <Link href="/app" className="btn ghost block">Open your wallet</Link>
        <p className="tiny">Testnet only, test funds only. Unaudited. Your passkey is your wallet — restore on another device with the same passkey.</p>
      </div></main></div></div>
    );
  }
  // No wallet yet: form first, passkey second.
  if (step === "passkey") {
    return (
      <div className="app"><main id="main"><Top title="Request payment" /><div className="app-col">
        <StartFlow
          lead={<>
            <h2>{draft.amount ? `${draft.amount} USDC` : "Get paid privately"}</h2>
            <p className="intro" style={{ maxWidth: "26rem" }}>
              One passkey tap creates your claim identity on this phone. No seed phrase, no balance needed.
              Your payment QR appears right after, and money paid to it lands in your private balance.
            </p>
          </>}
          onWallet={(how) => w.create(how)}
          onRestore={() => setStep("restore")}
        />
      </div></main></div>
    );
  }
  const set = (k: keyof MerchantDraft) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  return (
    <div className="app"><Top title="Request payment" /><div className="app-col"><main id="main"><div className="screen">
      <h2>Get paid, no wallet needed first</h2>
      <p className="intro">For shops, freelancers, anyone. Fill this in, tap once with your passkey, show the QR. Customers pay privately; the money is yours in your private balance, withdraw when you like.</p>
      <div className="field">
        <label htmlFor="g-amount">Amount (USDC)</label>
        <input id="g-amount" className="input amount" inputMode="decimal" placeholder="0" value={draft.amount} onChange={set("amount")} />
        <p className="help">Leave empty and the payer chooses.</p>
      </div>
      <div className="field">
        <label htmlFor="g-name">Your name or shop, optional</label>
        <input id="g-name" className="input" maxLength={32} placeholder="Mama Ngozi Stores" value={draft.name} onChange={set("name")} />
      </div>
      <div className="field">
        <label htmlFor="g-purpose">What is it for, optional</label>
        <input id="g-purpose" className="input" maxLength={64} placeholder="Rice and stew, invoice, split bill…" value={draft.purpose} onChange={set("purpose")} />
      </div>
      <div className="field">
        <label htmlFor="g-ref">Reference, optional</label>
        <input id="g-ref" className="input" maxLength={24} placeholder="SHOP-42" autoCapitalize="characters" autoCorrect="off" spellCheck={false} value={draft.reference} onChange={set("reference")} />
      </div>
      <div className="seg" role="group" aria-label="Request expiry">
        {EXPIRY_CHOICES.map((c) => (
          <button key={c.label} type="button" aria-pressed={draft.expirySecs === c.secs} onClick={() => setDraft((d) => ({ ...d, expirySecs: c.secs }))}>{c.label}</button>
        ))}
      </div>
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" type="button" onClick={() => {
        if (draft.amount.trim() && !(Number(draft.amount) > 0)) return setErr("Amount must be above zero, or leave it empty.");
        setErr(null); setStep("passkey");
      }}>Make my payment QR</button>
      <button className="btn ghost block" type="button" onClick={() => setStep("restore")}>I already have a Batin wallet</button>
      <p className="tiny">Testnet only, test funds only. Unaudited. The QR holds no secret: anyone can pay it, only you can spend what arrives.</p>
    </div></main></div></div>
  );
}
