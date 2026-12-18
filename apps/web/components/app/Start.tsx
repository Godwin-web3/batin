"use client";
// The first screen, and the one-tap start. Light on purpose: it imports nothing from the SDK, so /app
// paints before the wallet code arrives. The passkey prompt runs straight from the tap.
import { useState, type ReactNode } from "react";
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
  const named = tokenId === 1n || tokenId === 2n;
  const asset = (named ? Number(tokenId) : 2) as AssetId;
  const amountText = named && amount > 0n ? `${formatPlain(amount, ASSETS[asset].decimals)} ${ASSETS[asset].symbol}` : null;
  return (
    <>
      <h2>{amountText ?? "Someone asked you to pay them."}</h2>
      <p className="intro" style={{ maxWidth: "26rem" }}>
        {label ? label : "Tap Start and confirm with Face ID or your fingerprint. That makes your wallet on this device. Nothing moves until you pay."}
      </p>
      {label ? <p className="tiny">That note is theirs. Anyone can write it into the link. The app does not check it.</p> : null}
    </>
  );
}

type Phase = "welcome" | "asking" | "tap" | "pass" | "making";

export function StartFlow({ context, onWallet, onRestore, onWarm, notice, lead }: {
  context?: "claim" | "request";
  notice?: string | null;
  onWallet: (how: NewWalletHow) => Promise<void>;
  onRestore: () => void;
  onWarm?: () => void;
  /** Replaces the headline and intro. Used so a request amount stays on the first screen. */
  lead?: ReactNode;
}) {
  const [phase, setPhase] = useState<Phase>("welcome");
  const [msg, setMsg] = useState<string | null>(notice ?? null);
  const [why, setWhy] = useState<string | null>(null);
  const [pending, setPending] = useState<{ rpId: string; credentialId: Uint8Array } | null>(null);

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
    handle(await createPasskey());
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
        <p className="intro">Your passkey is made. Your device asks once more so the passkey can seal the wallet. Every unlock after this is a single tap.</p>
      </div>
      <div className="bottom-actions">
        <button className="btn block" onClick={secondTap}><IconLock className="ic" /> Finish with passkey</button>
        <button className="btn ghost block" onClick={() => { setWhy(null); setPhase("pass"); }}>Use a passphrase instead</button>
        {msg ? <p className="field err" role="alert">{msg}</p> : null}
      </div>
    </div>
  );

  const busy = phase === "asking" || phase === "making";
  return (
    <div className="welcome start-ssr">
      <div style={{ display: "grid", gap: 24 }}>
        {context ? null : lead ? <Mark className="mark" /> : <img className="welcome-art" src="/art/welcome.webp" width={240} height={240} alt="" fetchPriority="high" />}
        {lead ?? (
          <>
            <h2>{context === "claim" ? "Someone sent you money, privately." : context === "request" ? "Someone asked you to pay them." : "Private money, on the chain you choose."}</h2>
            <p className="intro" style={{ maxWidth: "26rem" }}>
              {context === "claim"
                ? "Tap Start and confirm with Face ID or your fingerprint. That makes your wallet on this device, then the payment moves into it."
                : context === "request"
                  ? "Tap Start and confirm with Face ID or your fingerprint. That makes your wallet on this device. The request moves nothing by itself: you pay from a private balance, after you add funds."
                  : "One wallet, private balances on Sei, Base, Stellar, Elysium, BNB and Celo testnets. Anyone can pay your shield address with normal USDC and it lands private. Pay anyone with a link, and they choose where it lands. One tap and Face ID or your fingerprint, and the wallet is yours."}
            </p>
          </>
        )}
      </div>
      <div className="bottom-actions">
        <button className="btn block" onPointerDown={onWarm} onFocus={onWarm} onClick={start} disabled={busy} aria-busy={busy}>
          {phase === "asking" ? "Waiting for your passkey…" : phase === "making" ? "Making your wallet…" : "Start"}
        </button>
        <button className="btn ghost block" onPointerDown={onWarm} onClick={onRestore} disabled={busy}>Restore a wallet</button>
        {msg ? <p className="field err" role="alert">{msg}</p> : null}
        <p className="tiny" style={{ marginTop: 8 }}>Testnet only, test funds only. Unaudited. <Link href="/docs/threat-model">What you trust</Link>.</p>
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
      <h2>Lock it with a passphrase</h2>
      <div className="notice"><p>{why ? <>{why} </> : null}You can still use Batin: a passphrase locks the wallet on this device instead, and later seals your backup file.</p></div>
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
