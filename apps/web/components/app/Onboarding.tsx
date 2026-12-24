"use client";
import { useRef, useState } from "react";
import { useWallet } from "./WalletProvider";
import { Top, useToast } from "./ui";
import { PasskeyProblem } from "@/lib/wallet/vault";
import { createPasskey, passkeySecret, discoverPasskey } from "@/lib/wallet/quick";
import { explain } from "@/lib/wallet/engine";
import { IconLock } from "./icons";

export function RestoreFlow({ onDone, onBack }: { onDone: () => void; onBack: () => void }) {
  const w = useWallet();
  const [file, setFile] = useState<any>(null);
  const [name, setName] = useState<string | null>(null);
  const [pass, setPass] = useState("");
  // Passkey and backup-file errors are separate: one shared state rendered
  // the same passkey error twice, once under each restore method.
  const [pkErr, setPkErr] = useState<string | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [pkBusy, setPkBusy] = useState(false);
  const [pkStep, setPkStep] = useState<string | null>(null);
  const viaPasskey = async () => {
    setPkErr(null); setPkBusy(true); setPkStep("Waiting for your passkey…");
    try {
      const r = await discoverPasskey();
      if (r.kind === "cancelled") setPkErr("That didn't go through. Tap once more, or restore from your backup file below.");
      else if (r.kind === "missing") setPkErr("No Batin passkey found on this device. It may not have synced here yet. Restore from your backup file below.");
      else if (r.kind === "no-prf") setPkErr("This browser doesn't hand Batin the passkey secret it needs (WebAuthn PRF). Restore from your backup file below.");
      else { setPkStep("Passkey confirmed. Looking for your backup…"); await w.restorePasskeyBackup(r); onDone(); }
    } catch (e2) { setPkErr(explain(e2).message); } finally { setPkBusy(false); setPkStep(null); }
  };
  return (
    <>
      <Top title="Restore" onBack={onBack} />
      <div className="app-col">
      <div className="screen" style={{ paddingBottom: 0 }}>
        <h2>Restore with your passkey</h2>
        {w.phase === "locked" ? <p className="notice" role="note">Another wallet is locked on this device. Restoring replaces it here, so make sure you have its backup first.</p> : null}
        <p className="intro">If passkey backup was on, confirm with Face ID or your fingerprint to bring your wallet back.</p>
        <button className="btn block" onClick={viaPasskey} disabled={pkBusy}><IconLock className="ic" /> {pkBusy ? (pkStep ?? "Waiting for your passkey…") : "Restore with passkey"}</button>
        {pkErr ? <p className="restore-err" role="alert">{pkErr}</p> : null}
      </div>
      <form className="screen" onSubmit={async (e) => {
        e.preventDefault(); setFileErr(null);
        if (!file) return setFileErr("Choose your backup file first.");
        setBusy(true);
        try { await w.restore(file, pass); onDone(); } catch (e2) { setFileErr(explain(e2).message); } finally { setBusy(false); }
      }}>
        <h2>Or restore from a backup file</h2>
        <p className="intro">Your balance comes back after unlocking.</p>
        <div className="field">
          <span className="lab">Backup file</span>
          <input ref={input} type="file" accept="application/json,.json" className="visually-hidden" id="bf" onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            setName(f.name);
            try { setFile(JSON.parse(await f.text())); setFileErr(null); } catch { setFile(null); setFileErr("That file isn't a Batin backup."); }
          }} />
          <button type="button" className="btn ghost block" onClick={() => input.current?.click()}>{name ?? "Choose file"}</button>
        </div>
        <div className="field">
          <label htmlFor="rp">Backup passphrase</label>
          <input id="rp" className="input" type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} required />
        </div>
        {fileErr ? <p className="restore-err" role="alert">{fileErr}</p> : null}
        <button className="btn block" type="submit" disabled={busy}>{busy ? "Unlocking…" : "Restore"}</button>
      </form></div>
    </>
  );
}

export function Unlock({ onRestoreDifferent }: { onRestoreDifferent?: () => void } = {}) {
  const w = useWallet();
  const v = w.vault;
  const canPass = !!v?.passWrapped;
  const pk = v?.passkey && v.prfWrapped ? v.passkey : null;
  const [pass, setPass] = useState("");
  const [err, setErr] = useState<{ title: string; next?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // a passkey that came in a backup file from another phone often isn't here: lead with the passphrase
  const [usePass, setUsePass] = useState(canPass && (!pk || !pk.madeHere));
  const [fresh, setFresh] = useState(false);
  const [eraseWord, setEraseWord] = useState("");
  const passRef = useRef<HTMLInputElement>(null);
  const viaPasskey = async () => {
    setErr(null); setBusy(true);
    try { await w.unlockPasskey(); }
    catch (e: any) {
      const m = e instanceof PasskeyProblem ? e.message : explain(e).message;
      setErr({
        title: m,
        next: canPass ? "Unlock with your backup passphrase below. Once you're in, Settings can set up a passkey on this phone."
          : "Try again. This wallet has no backup passphrase yet, so the passkey is the only way in on this phone.",
      });
      if (canPass) { setUsePass(true); setTimeout(() => passRef.current?.focus(), 50); }
    } finally { setBusy(false); }
  };
  return (
    <>
      <Top />
      <div className="app-col"><div className="welcome">
        <div style={{ display: "grid", gap: 24 }}>
          <img className="welcome-art" src="/art/backup.webp" width={240} height={240} alt="" />
          <h2>Welcome back.</h2>
          <p className="intro">Your wallet is locked on this device. Unlock it to see your balance.</p>
        </div>
        <div className="bottom-actions">
          {err ? <div className="notice rubric" role="alert"><p><strong>{err.title}</strong></p>{err.next ? <p>{err.next}</p> : null}</div> : null}
          {pk ? <button className={usePass && !pk.madeHere ? "btn ghost block" : "btn block"} onClick={viaPasskey} disabled={busy}><IconLock className="ic" /> {pk.madeHere ? "Unlock with passkey" : "Try the passkey from your backup"}</button> : null}
          {usePass && canPass ? (
            <form style={{ display: "grid", gap: 8 }} onSubmit={async (e) => {
              e.preventDefault(); setErr(null); setBusy(true);
              try { await w.unlockPassphrase(pass); } catch (e2) { setErr({ title: explain(e2).message }); } finally { setBusy(false); }
            }}>
              <label htmlFor="up" className="visually-hidden">Backup passphrase</label>
              <input ref={passRef} id="up" className="input" type="password" placeholder="Backup passphrase" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
              <button className={pk?.madeHere ? "btn ghost block" : "btn block"} type="submit" disabled={busy || !pass}>{busy ? "Unlocking…" : "Unlock with passphrase"}</button>
            </form>
          ) : canPass ? <button className="btn ghost block" onClick={() => setUsePass(true)}>Use backup passphrase instead</button> : null}
          {onRestoreDifferent ? <button className="textbtn" type="button" onClick={onRestoreDifferent}>Restore a different wallet</button> : null}
          {!fresh ? (
            <button className="textbtn" type="button" onClick={() => setFresh(true)}>Create new wallet / Erase this device wallet</button>
          ) : (
            <div className="notice rubric" role="alert" style={{ display: "grid", gap: 10, textAlign: "left" }}>
              <p><strong>Erase this wallet from this device and start fresh?</strong></p>
              <p>Back up first. If this wallet has money and you have no passkey backup and no backup file with its passphrase, erasing makes that money unrecoverable — Batin cannot restore it for you.</p>
              <p>This clears only Batin&apos;s data in this browser and returns to onboarding to create a new wallet. It does not delete your passkey, any passkey cloud backup, or a backup file you saved, and it does not move or delete money on-chain.</p>
              <label htmlFor="erase-word">Type <strong>ERASE</strong> to confirm</label>
              <input id="erase-word" className="input" autoCapitalize="characters" autoComplete="off" value={eraseWord} onChange={(e) => setEraseWord(e.target.value)} placeholder="ERASE" />
              <button className="btn danger block" type="button" disabled={eraseWord.trim() !== "ERASE"} onClick={() => w.forget()}>Erase this device wallet</button>
              <button className="btn ghost block" type="button" onClick={() => { setFresh(false); setEraseWord(""); }}>Keep this wallet</button>
            </div>
          )}
        </div>
      </div></div>
    </>
  );
}

/** Seal the unlocked seed with a new passkey made on this phone. */
export function AddPasskeyButton({ say, primary }: { say: (m: string) => void; primary?: boolean }) {
  const w = useWallet();
  const [pending, setPending] = useState<{ rpId: string; credentialId: Uint8Array } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = async (prf: { rpId: string; credentialId: Uint8Array; prfOutput: Uint8Array }) => { await w.addPasskeyHere(prf); setPending(null); say("Passkey set up. Next time, unlock with one tap."); };
  const go = async () => {
    setErr(null); setBusy(true);
    try {
      if (pending) {
        const r = await passkeySecret(pending.rpId, pending.credentialId);
        if (r.kind === "ok") await done({ ...pending, prfOutput: r.prfOutput });
        else setErr(r.kind === "cancelled" ? "That didn't go through. Tap once more." : "This browser doesn't hand out the passkey secret Batin needs (WebAuthn PRF). Keep using your passphrase.");
        return;
      }
      const r = await createPasskey();
      if (r.kind === "ready") await done(r);
      else if (r.kind === "needs-tap") { setPending({ rpId: r.rpId, credentialId: r.credentialId }); }
      else if (r.kind === "cancelled") setErr("Nothing changed.");
      else setErr(`${r.reason} Keep using your passphrase.`);
    } catch (e) { setErr(explain(e).message); } finally { setBusy(false); }
  };
  return (
    <>
      <button className={primary ? "btn" : "btn ghost block"} onClick={go} disabled={busy}><IconLock className="ic" /> {pending ? "One more tap to finish" : "Set up a passkey on this phone"}</button>
      {err ? <p className="field err" role="alert">{err}</p> : null}
    </>
  );
}

/** After a restore: offer Face ID / fingerprint unlock instead of the passphrase every time. */
export function AddPasskeyNotice({ say }: { say: (m: string) => void }) {
  const w = useWallet();
  const [hide, setHide] = useState(() => { try { return localStorage.getItem("batin.v1.passkey-notice-dismissed") === "1"; } catch { return false; } });
  if (hide || !w.vault || w.vault.passkey?.madeHere || !w.vault.passWrapped) return null;
  return (
    <div className="notice">
      <p><strong>Unlock with Face ID or your fingerprint?</strong></p>
      <div className="row"><AddPasskeyButton say={say} primary /><button className="btn ghost" onClick={() => { try { localStorage.setItem("batin.v1.passkey-notice-dismissed", "1"); } catch {} setHide(true); }}>Not now</button></div>
    </div>
  );
}
