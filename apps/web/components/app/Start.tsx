"use client";
// The first screen, and the one-tap start. Light on purpose: it imports nothing from the SDK, so /app
// paints before the wallet code arrives. The passkey prompt runs straight from the tap.
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Mark } from "@/components/Brand";
import { createPasskey, passkeySecret, suggestPassphrase, webauthnAvailable, type PasskeyResult, type NewWalletHow } from "@/lib/wallet/quick";
import { ASSETS, type AssetId } from "@/lib/config";
import { IconLock } from "./icons";

export type { NewWalletHow };

/** Whole units plus up to 4 decimal places. No SDK import: this screen stays light. */
function formatPlain(amount: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = (amount % base).toString().padStart(decimals, "0").slice(0, 4).replace(/0+$/, "");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${grouped}.${frac}` : grouped;
}

/** First screen of a payment request. The amount is the only headline. The note is not. */
export function RequestLead({ tokenId, amount, label }: { tokenId: bigint; amount: bigint; label: string }) {
  const named = tokenId >= 1n && tokenId <= 4n;
  const asset = (named ? Number(tokenId) : 2) as AssetId;
  const amountText = named && amount > 0n ? `${formatPlain(amount, ASSETS[asset].decimals)} ${ASSETS[asset].symbol}${asset === 4 ? " (naira, not dollars)" : ""}` : null;
  return (
    <>
      <h2>{amountText ?? "Someone asked you to pay them."}</h2>
      <p className="intro" style={{ maxWidth: "26rem" }}>
        {label ? label : "Tap Start and confirm with Face ID or your fingerprint. That makes your wallet on this phone. Nothing moves until you pay."}
      </p>
      {label ? <p className="tiny">That note is theirs. Batin doesn&apos;t check it.</p> : null}
    </>
  );
}

type Phase = "onboard" | "welcome" | "asking" | "tap" | "pass" | "making";

const ONBOARDING = [
  {
    head: "Money moves publicly. Batin gives it a private destination.",
    body: "Batin is a private payment and settlement layer for people, businesses, and applications. What arrives is public. What you hold and pay next stays yours.",
  },
  {
    head: "Share one address. Or send a link.",
    body: "Share your shield address or a payment link. They pay from any wallet, and the receiver claims on the chain they choose.",
  },
  {
    head: "Your passkey is your wallet.",
    body: "One tap with Face ID or your fingerprint makes your wallet. No seed phrase to write down. On a new device, restore with the same passkey.",
  },
] as const;

export function StartFlow({ context, onWallet, onRestore, onWarm, notice, lead }: {
  context?: "claim" | "request" | "pos" | "checkout";
  notice?: string | null;
  onWallet: (how: NewWalletHow) => Promise<void>;
  onRestore: () => void;
  onWarm?: () => void;
  /** Replaces the headline and intro. Used so a request amount stays on the first screen. */
  lead?: ReactNode;
}) {
  const [phase, setPhase] = useState<Phase>(context || lead || notice ? "welcome" : "onboard");
  const [step, setStep] = useState(0);
  const [msg, setMsg] = useState<string | null>(notice ?? null);
  const [why, setWhy] = useState<string | null>(null);
  const [pending, setPending] = useState<{ rpId: string; credentialId: Uint8Array } | null>(null);
  // a passkey prompt can hang where the device has no screen lock to offer: after a while, say so and offer a way out
  const [slow, setSlow] = useState(false);
  const [offerPass, setOfferPass] = useState(false);
  const ask = useRef<AbortController | null>(null);
  useEffect(() => {
    if (phase !== "asking") { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), 8_000);
    return () => clearTimeout(t);
  }, [phase]);
  const stopAsking = (to: "welcome" | "pass") => {
    ask.current?.abort(); ask.current = null;
    if (to === "pass") { setWhy("No passkey prompt came up on this device."); setPhase("pass"); }
    else { setPhase(pending ? "tap" : "welcome"); setMsg("Stopped. Nothing was created."); }
  };

  const finish = async (how: NewWalletHow) => {
    setPhase("making"); setMsg(null);
    try { await onWallet(how); }
    catch (e: any) { setPhase("welcome"); setMsg(e?.message ?? "Something went wrong making the wallet. Nothing was saved."); }
  };
  const handle = (r: PasskeyResult) => {
    if (r.kind === "ready") return finish({ prf: { rpId: r.rpId, credentialId: r.credentialId, prfOutput: r.prfOutput } });
    if (r.kind === "needs-tap") { setPending({ rpId: r.rpId, credentialId: r.credentialId }); setPhase("tap"); return; }
    if (r.kind === "cancelled") { setPhase("welcome"); setMsg("Nothing was created. Tap Start when you're ready."); return; }
    setWhy(r.reason); setPhase("pass");
  };
  const start = async () => {
    setMsg(null); onWarm?.();
    if (!webauthnAvailable()) { setWhy("This browser can't make passkeys."); setPhase("pass"); return; }
    setPhase("asking");
    const ac = new AbortController(); ask.current = ac;
    // some browsers never show a prompt and never answer: stop after a minute and offer the passphrase
    const quit = setTimeout(() => {
      if (ask.current !== ac) return;
      ac.abort(); ask.current = null;
      setPhase("welcome"); setOfferPass(true);
      setMsg("No passkey prompt came up on this device. Try again, or use a passphrase.");
    }, 30_000);
    const r = await createPasskey(ac.signal);
    clearTimeout(quit);
    if (ask.current !== ac) return; // the person stopped waiting; this answer is stale
    ask.current = null;
    handle(r);
  };
  const secondTap = async () => {
    if (!pending) return;
    setMsg(null); setPhase("asking");
    const r = await passkeySecret(pending.rpId, pending.credentialId);
    if (r.kind === "ok") return finish({ prf: { ...pending, prfOutput: r.prfOutput } });
    if (r.kind === "cancelled") { setPhase("tap"); setMsg("That didn't go through. Tap once more, or use a passphrase instead."); return; }
    setWhy("Your passkey was made, but this browser doesn't hand Batin the secret it needs to seal the wallet (WebAuthn PRF).");
    setPhase("pass");
  };

  if (phase === "pass" || (phase === "making" && why)) return <PassphraseStart why={why} busy={phase === "making"} onBack={() => { setPhase("welcome"); setWhy(null); }} onDone={(p) => finish({ passphrase: p })} />;

  if (phase === "tap") return (
    <div className="welcome">
      <div style={{ display: "grid", gap: 24 }}>
        <Mark className="mark" />
        <h2>One more tap.</h2>
        <p className="intro">Your phone asks once more to lock the wallet. After this, unlocking is one tap.</p>
      </div>
      <div className="bottom-actions">
        <button className="btn block" onClick={secondTap}><IconLock className="ic" /> Finish with passkey</button>
        <button className="btn ghost block" onClick={() => { setWhy(null); setPhase("pass"); }}>Use a passphrase instead</button>
        {msg ? <p className="field err" role="alert">{msg}</p> : null}
      </div>
    </div>
  );

  if (phase === "onboard") {
    const current = ONBOARDING[step];
    const last = step === ONBOARDING.length - 1;
    return (
      <div className="welcome start-ssr onboard">
        <div style={{ display: "grid", gap: 20 }}>
          <Mark className="mark" title="Batin" />
          <p className="tiny onboard-count" aria-label={`Step ${step + 1} of ${ONBOARDING.length}`}>{step + 1} of {ONBOARDING.length}</p>
          <h2>{current.head}</h2>
          <p className="intro" style={{ maxWidth: "26rem" }}>{current.body}</p>
          <p className="tiny chains-line">Stablecoins on seven testnets: Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood. USDC on Elysium and BNB, USDG on Robinhood. SEI is gas only.</p>
          <div className="onboard-dots" aria-hidden="true">
            {ONBOARDING.map((_, i) => <span key={i} className={i === step ? "on" : undefined} />)}
          </div>
        </div>
        <div className="bottom-actions">
          {last ? (
            <>
              <button className="btn block" onPointerDown={onWarm} onFocus={onWarm} onClick={start}>Start</button>
              <button className="btn ghost block" onPointerDown={onWarm} onClick={onRestore}>Restore on this device</button>
            </>
          ) : (
            <button className="btn block" onPointerDown={onWarm} onFocus={onWarm} onClick={() => setStep(step + 1)}>Continue</button>
          )}
          <div className="onboard-nav">
            {step > 0 ? <button className="btn ghost" type="button" onClick={() => setStep(step - 1)}>Back</button> : <span />}
            {!last ? <button className="btn ghost" type="button" onClick={() => setPhase("welcome")}>Skip</button> : null}
          </div>
          <p className="tiny" style={{ marginTop: 8 }}>Testnet only. Use test funds. <Link href="/docs/threat-model">What you trust</Link></p>
        </div>
      </div>
    );
  }

  const busy = phase === "asking" || phase === "making";
  const head = context === "claim" ? "Someone sent you money, privately."
    : context === "request" ? "Someone asked you to pay them."
    : context === "pos" ? "Collect publicly. Settle privately."
    : context === "checkout" ? "Checkout that settles privately."
    : "Money moves publicly. Batin gives it a private destination.";
  const body = context === "claim" ? "Tap Start and confirm with Face ID or your fingerprint. That makes your wallet on this phone. Then the payment moves in."
    : context === "request" ? "Tap Start and confirm with Face ID or your fingerprint. That makes your wallet on this phone. Nothing moves until you choose to pay."
    : context === "pos" ? "Make your wallet with one tap and the till opens next. Customers pay from any wallet. Sales settle in your private balance."
    : context === "checkout" ? "Make your wallet with one tap and your checkout opens next. Shoppers pay from any wallet. Sales land in your private balance."
    : "A private payment and settlement layer for people, businesses, and applications. Get paid from any wallet with a payment request, and hold what arrives privately. Shield addresses are live on Base, Stellar and Robinhood; Sei, Elysium, BNB and Celo use a backup address for now.";
  return (
    <div className="welcome start-ssr">
      <div style={{ display: "grid", gap: 20 }}>
        {context === "claim" || context === "request" ? null : <Mark className="mark" title="Batin" />}
        {lead ?? (
          <>
            <h2>{head}</h2>
            <p className="intro" style={{ maxWidth: "26rem" }}>{body}</p>
            <p className="tiny chains-line">Stablecoins on seven testnets: Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood. USDC on Elysium and BNB, USDG on Robinhood. SEI is gas only.</p>
          </>
        )}
      </div>
      <div className="bottom-actions">
        <button className="btn block" onPointerDown={onWarm} onFocus={onWarm} onClick={start} disabled={busy} aria-busy={busy}>
          {phase === "asking" ? "Waiting for your passkey…" : phase === "making" ? "Making your wallet…" : "Start"}
        </button>
        {phase === "asking" ? (
          <div className="pk-wait" role="status">
            {slow ? <p className="tiny">No prompt? Use a passphrase instead.</p> : null}
            <div className="row2">
              <button className="btn ghost" type="button" onClick={() => stopAsking("welcome")}>Cancel</button>
              <button className="btn ghost" type="button" onClick={() => stopAsking("pass")}>Use a passphrase</button>
            </div>
          </div>
        ) : <>
          {offerPass ? <button className="btn ghost block" type="button" onClick={() => { setWhy("No passkey prompt came up on this device."); setPhase("pass"); }}>Use a passphrase instead</button> : null}
          <button className="btn ghost block" onPointerDown={onWarm} onClick={onRestore} disabled={busy}>Restore on this device</button>
        </>}
        {msg ? <p className="field err" role="alert">{msg}</p> : null}
        <p className="tiny" style={{ marginTop: 8 }}>Testnet only. Use test funds. <Link href="/docs/threat-model">What you trust</Link></p>
      </div>
    </div>
  );
}

function PassphraseStart({ why, busy, onBack, onDone }: { why: string | null; busy: boolean; onBack: () => void; onDone: (p: string) => void }) {
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="screen" onSubmit={(e) => {
      e.preventDefault();
      if (p1.length < 12) return setErr("Use at least 12 characters.");
      if (p1 !== p2) return setErr("The two passphrases don't match.");
      setErr(null); onDone(p1);
    }}>
      <h2>Lock it with a passphrase.</h2>
      <div className="notice"><p>{why ? <>{why} </> : null}A passphrase locks the wallet on this phone instead.</p></div>
      <p className="intro">Batin can&apos;t reset it. Keep it in your password manager.</p>
      <div className="field">
        <label htmlFor="p1">Passphrase</label>
        <input id="p1" className="input" type={show ? "text" : "password"} autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} minLength={12} required />
        <p className="help">At least 12 characters. A few unrelated words work well.</p>
      </div>
      <div className="field">
        <label htmlFor="p2">Type it again</label>
        <input id="p2" className="input" type={show ? "text" : "password"} autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} required />
      </div>
      <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show passphrase</label>
      <button type="button" className="chip" style={{ justifySelf: "start" }} onClick={() => { const s = suggestPassphrase(); setP1(s); setP2(s); setShow(true); }}>Suggest a strong one</button>
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" type="submit" disabled={busy}>{busy ? "Sealing… (a few seconds)" : "Make my wallet"}</button>
      <button className="btn ghost block" type="button" onClick={onBack} disabled={busy}>Back</button>
    </form>
  );
}
