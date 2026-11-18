"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useWallet } from "./WalletProvider";
import { Top, useToast } from "./ui";
import { Mark } from "@/components/Brand";
import { prfSupported, tryPasskey, shareBackup, loadVault } from "@/lib/wallet/vault";
import { explain } from "@/lib/wallet/engine";
import { IconLock } from "./icons";

function suggestPassphrase(): string {
  const a = "abcdefghjkmnpqrstuvwxyz23456789";
  const r = crypto.getRandomValues(new Uint8Array(20));
  const s = Array.from(r, (x) => a[x % a.length]).join("");
  return s.match(/.{4}/g)!.join("-");
}

export function Welcome({ onCreate, onRestore, context }: { onCreate: () => void; onRestore: () => void; context?: "claim" }) {
  return (
    <div className="welcome">
      <div style={{ display: "grid", gap: 24 }}>
        <Mark className="mark" />
        <h2>{context === "claim" ? "Make a wallet to receive this." : "A private balance on Sei."}</h2>
        <p className="intro" style={{ maxWidth: "26rem" }}>
          {context === "claim"
            ? "It takes a minute. Your wallet is made on this phone; nobody else holds the keys. Then the payment is claimed into it."
            : "Hold SEI and USDC where only you can read the amounts, and pay anyone with an address or a link. This is the testnet app: use test funds only."}
        </p>
      </div>
      <div className="bottom-actions">
        <button className="btn block" onClick={onCreate}>Create a wallet</button>
        <button className="btn ghost block" onClick={onRestore}>Restore from a backup file</button>
        <p className="tiny" style={{ marginTop: 8 }}>Unaudited testnet software. <Link href="/docs/threat-model">What you trust</Link>.</p>
      </div>
    </div>
  );
}

export function CreateFlow({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const w = useWallet();
  const [step, setStep] = useState<"pass" | "key" | "making" | "backup">("pass");
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [prf, setPrf] = useState<"yes" | "maybe" | "no">("maybe");
  const [passkeyNote, setPasskeyNote] = useState<string | null>(null);
  const [toast, say] = useToast();
  useEffect(() => { prfSupported().then(setPrf); }, []);

  const make = async (usePasskey: boolean) => {
    setErr(null); setStep("making");
    let pk = null;
    if (usePasskey) {
      pk = await tryPasskey();
      if (!pk) setPasskeyNote("This browser didn't give Batin a passkey secret (PRF), so you'll unlock with your passphrase.");
    }
    try {
      await w.create(p1, pk);
      setStep("backup");
    } catch (e) { setErr(explain(e).message); setStep("key"); }
  };

  if (step === "pass") return (
    <>
      <Top title="New wallet" onBack={onBack} />
      <div className="app-col"><form className="screen" onSubmit={(e) => {
        e.preventDefault();
        if (p1.length < 12) return setErr("Use at least 12 characters.");
        if (p1 !== p2) return setErr("The two passphrases don't match.");
        setErr(null); setStep("key");
      }}>
        <h2>Choose a backup passphrase</h2>
        <p className="intro">It seals your backup file and unlocks the wallet when a passkey isn&apos;t available. Batin can&apos;t reset it. Keep it in your password manager.</p>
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
        <button className="btn block" type="submit">Continue</button>
      </form></div>
    </>
  );

  if (step === "key" || step === "making") return (
    <>
      <Top title="New wallet" onBack={step === "key" ? () => setStep("pass") : undefined} />
      <div className="app-col"><div className="screen">
        <h2>Unlock with a passkey?</h2>
        <p className="intro">
          A passkey lets Face ID, a fingerprint or your screen lock open the wallet. Batin uses the passkey&apos;s PRF secret
          to seal your seed on this phone; the seed itself is random and never comes from the passkey.
        </p>
        {prf === "no" ? <div className="notice"><p>This browser doesn&apos;t support passkey secrets (PRF). You can still use your passphrase.</p></div> : null}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <div className="bottom-actions">
          <button className="btn block" disabled={step === "making" || prf === "no"} onClick={() => make(true)}>
            <IconLock className="ic" /> {step === "making" ? "Making your wallet…" : "Use a passkey"}
          </button>
          <button className="btn ghost block" disabled={step === "making"} onClick={() => make(false)}>Passphrase only</button>
        </div>
        {step === "making" ? <p className="tiny" aria-live="polite">Sealing the seed with scrypt. This takes a few seconds on a phone.</p> : null}
      </div></div>
    </>
  );

  return (
    <>
      <Top title="Back it up" />
      <div className="app-col"><div className="screen">
        {passkeyNote ? <div className="notice"><p>{passkeyNote}</p></div> : null}
        <h2>Save your backup file now</h2>
        <p className="intro">
          This small file, plus your passphrase, is the only way back into this wallet if you lose the phone or clear the
          browser. It is encrypted. Save it somewhere that isn&apos;t this browser: Files, Drive, or a message to yourself.
        </p>
        <BackupButtons onSaved={() => { w.markBackupSaved(); onDone(); }} say={say} />
        <button className="btn ghost block" onClick={onDone}>Later (not recommended)</button>
      </div></div>
      {toast}
    </>
  );
}

export function BackupButtons({ onSaved, say }: { onSaved: () => void; say: (m: string) => void }) {
  const [asked, setAsked] = useState(false);
  return asked ? (
    <div className="notice ok">
      <p>Did the file save? Check it&apos;s where you expect before you continue.</p>
      <div className="row">
        <button className="btn" onClick={onSaved}>Yes, it&apos;s saved</button>
        <button className="btn ghost" onClick={() => setAsked(false)}>Try again</button>
      </div>
    </div>
  ) : (
    <button className="btn block" onClick={async () => {
      const v = loadVault();
      if (!v) return;
      const r = await shareBackup(v);
      if (r === "cancelled") say("Nothing was saved.");
      else setAsked(true);
    }}>Save backup file</button>
  );
}

export function RestoreFlow({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const w = useWallet();
  const [file, setFile] = useState<any>(null);
  const [name, setName] = useState<string | null>(null);
  const [pass, setPass] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Top title="Restore" onBack={onBack} />
      <div className="app-col"><form className="screen" onSubmit={async (e) => {
        e.preventDefault(); setErr(null);
        if (!file) return setErr("Choose your backup file first.");
        setBusy(true);
        try { await w.restore(file, pass); onDone(); } catch (e2) { setErr(explain(e2).message); } finally { setBusy(false); }
      }}>
        <h2>Restore from a backup file</h2>
        <p className="intro">Your balance isn&apos;t in the file. After unlocking, the app rescans the pool and finds every note your keys can open.</p>
        <div className="field">
          <span className="lab">Backup file</span>
          <input ref={input} type="file" accept="application/json,.json" className="visually-hidden" id="bf" onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            setName(f.name);
            try { setFile(JSON.parse(await f.text())); setErr(null); } catch { setFile(null); setErr("That file isn't a Batin backup."); }
          }} />
          <button type="button" className="btn ghost block" onClick={() => input.current?.click()}>{name ?? "Choose file"}</button>
        </div>
        <div className="field">
          <label htmlFor="rp">Backup passphrase</label>
          <input id="rp" className="input" type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} required />
        </div>
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" type="submit" disabled={busy}>{busy ? "Unlocking…" : "Restore"}</button>
      </form></div>
    </>
  );
}

export function Unlock() {
  const w = useWallet();
  const [pass, setPass] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [usePass, setUsePass] = useState(!w.vault?.passkey);
  const tried = useRef(false);
  const viaPasskey = async () => {
    setErr(null); setBusy(true);
    try { await w.unlockPasskey(); } catch (e: any) { setErr(e?.name === "NotAllowedError" ? "The passkey request was cancelled or timed out." : explain(e).message); setUsePass(true); } finally { setBusy(false); }
  };
  useEffect(() => { if (w.vault?.passkey && !tried.current) { tried.current = true; } }, [w.vault]);
  return (
    <>
      <Top />
      <div className="app-col"><div className="welcome">
        <div style={{ display: "grid", gap: 24 }}>
          <Mark className="mark" />
          <h2>Locked.</h2>
          <p className="intro">Your seed is sealed on this device. Unlock to see your balance.</p>
        </div>
        <div className="bottom-actions">
          {w.vault?.passkey ? <button className="btn block" onClick={viaPasskey} disabled={busy}><IconLock className="ic" /> Unlock with passkey</button> : null}
          {usePass ? (
            <form style={{ display: "grid", gap: 8 }} onSubmit={async (e) => {
              e.preventDefault(); setErr(null); setBusy(true);
              try { await w.unlockPassphrase(pass); } catch (e2) { setErr(explain(e2).message); } finally { setBusy(false); }
            }}>
              <label htmlFor="up" className="visually-hidden">Passphrase</label>
              <input id="up" className="input" type="password" placeholder="Backup passphrase" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
              <button className={w.vault?.passkey ? "btn ghost block" : "btn block"} type="submit" disabled={busy || !pass}>{busy ? "Unlocking…" : "Unlock with passphrase"}</button>
            </form>
          ) : <button className="btn ghost block" onClick={() => setUsePass(true)}>Use passphrase instead</button>}
          {err ? <p className="field err" role="alert">{err}</p> : null}
        </div>
      </div></div>
    </>
  );
}
