"use client";
import { useEffect, useState } from "react";
import { useWallet } from "./WalletProvider";
import { useAuto } from "./AutoShield";
import { shareText } from "./ui";
import { DepositTracker, ShieldRotation, useShieldAddress } from "./Deposit";
import { IconCopy, IconShare, IconLock } from "./icons";
import { fmt } from "@/lib/wallet/engine";
import { shareBackup, loadVault } from "@/lib/wallet/vault";
import { suggestPassphrase, passkeySecret } from "@/lib/wallet/quick";
import { fromB64url } from "@batin/sdk";
import { ASSETS, NETWORK, txUrl, addr } from "@/lib/config";

const sym = (a: 1 | 2) => ASSETS[a].symbol;


/** The built-in funding account, shown as a normal Sei address, with what auto-deposit is doing. */
/** minimal: just the address, its copy buttons and live status. Rotation, the backup address and faucets live in Settings. */
export function FundingCard({ compact, minimal, say }: { compact?: boolean; minimal?: boolean; say: (m: string) => void }) {
  const w = useWallet();
  const a = useAuto();
  if (!w.entry) return null;
  const address = w.entry.address;
  const st = a.auto;
  const shieldHook = useShieldAddress("sei");
  const { shield, error: shieldError, retry: retryShield } = shieldHook;
  return (
    <section className="fund" aria-label="Add money">
      <div className="h-sec"><h3>{compact ? "Sei" : "Your shield address on Sei"}</h3>{a.pub && (a.pub.sei > 0n || a.pub.usdc > 0n) ? <span className="tiny">{fmt(a.pub.sei, 1, 3)} SEI and {fmt(a.pub.usdc, 2, 2)} USDC on your backup address{minimal ? ". See Settings" : ""}</span> : null}</div>
      <p className="muted" style={{ margin: 0 }}>Send USDC on Sei testnet. It turns private by itself.{compact ? null : <> 0.5 USDC or more. Another network or token won&apos;t arrive.</>}</p>
      {shield
        ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{shield}</p>
        : shieldError
          ? <><p className="field err" role="alert">{shieldError}</p><button className="btn ghost" type="button" onClick={retryShield}>Retry</button></>
          : <p className="tiny">Loading your shield address…</p>}
      {shield ? (
        <div className="row2">
          <button className="btn ghost" onClick={async () => { try { await navigator.clipboard.writeText(shield); say("Address copied"); } catch { say("Copy isn't allowed here. Select the address instead."); } }}><IconCopy className="ic" /> Copy</button>
          <button className="btn ghost" onClick={async () => { const r = await shareText({ text: shield, title: "My Sei address for Batin" }); if (r === "copied") say("Address copied"); }}><IconShare className="ic" /> Share</button>
        </div>
      ) : null}
      {minimal ? null : <ShieldRotation chain="sei" say={say} hook={shieldHook} />}
      {minimal ? null : <details>
        <summary className="tiny">Backup address, for SEI or if the shield address fails</summary>
        <p className="tiny">Batin must be open to move money from it.</p>
        <p className="addr evm" data-testid="funding-address">{address}</p>
        <div className="row2">
          <button className="btn ghost" onClick={async () => { try { await navigator.clipboard.writeText(address); say("Address copied"); } catch { say("Copy isn't allowed here. Select the address instead."); } }}><IconCopy className="ic" /> Copy</button>
          <button className="btn ghost" onClick={async () => { const r = await shareText({ text: address, title: "My Sei testnet address" }); if (r === "copied") say("Address copied"); }}><IconShare className="ic" /> Share</button>
        </div>
      </details>}

      {st.s === "moving" ? <DepositTracker chainName="Sei" amountLabel={`${fmt(st.amount, st.asset)} ${sym(st.asset)}`} stage={st.stage} detail={st.detail} progress={w.prove} /> : null}
      {st.s === "gas" ? <DepositTracker chainName="Sei" amountLabel={`${fmt(st.amount, 2)} USDC`} stage="received" detail="No SEI for gas. The testnet sponsor is sending a little" /> : null}
      {st.s === "private" ? <DepositTracker chainName="Sei" amountLabel={`${fmt(st.amount, st.asset)} ${sym(st.asset)}`} stage="private" /> : null}
      {st.s === "private" ? (
        <div className="notice ok" role="status"><p><strong>{fmt(st.amount, st.asset)} {sym(st.asset)} is now private.</strong> <a href={txUrl(st.hash)}>View the deposit</a></p></div>
      ) : null}
      {st.s === "approval" ? <DepositTracker chainName="Sei" amountLabel={`${fmt(st.amount, st.asset)} ${sym(st.asset)}`} stage="approval" detail="Waiting for the testnet approval service" /> : null}
      {st.s === "approval" ? (
        <div className="notice" role="status"><p><strong>{fmt(st.amount, st.asset)} {sym(st.asset)} is in the pool, waiting for approval.</strong> It&apos;s safe, and you can refund it from Activity.</p></div>
      ) : null}
      {st.s === "small" ? (
        <div className="notice"><p>{st.asset === 1
          ? <>{fmt(st.have, 1, 3)} SEI is waiting here. It moves once there&apos;s {fmt(st.need, 1, 2)} SEI.</>
          : <>{fmt(st.have, 2, 2)} USDC is waiting here. It moves from 0.5 USDC up.</>}</p></div>
      ) : null}
      {st.s === "stuck" ? <DepositTracker chainName="Sei" stage="error" detail={st.message} /> : null}
      {st.s === "stuck" ? (
        <div className="notice rubric" role="alert"><p><strong>{st.message}</strong>{st.hint ? <> {st.hint}</> : null}</p><div className="row"><button className="btn ghost" onClick={a.retry}>Try again</button></div></div>
      ) : null}
      {st.s === "paused" ? <DepositTracker chainName="Sei" amountLabel={`${fmt(st.amount, st.asset, 2)} ${sym(st.asset)}`} stage="paused" detail="Auto-shield paused so it doesn't loop back in" /> : null}
      {st.s === "paused" ? (
        <div className="notice" role="status">
          <p><strong>{fmt(st.amount, st.asset, 2)} {sym(st.asset)} refunded here. Auto-shield is paused for this amount</strong>.</p>
          <div className="row"><button className="btn ghost" onClick={a.retry}>Shield it now</button></div>
        </div>
      ) : null}
      {st.s === "off" ? <p className="tiny">Automatic deposits are off (Settings).</p> : null}
      {!minimal && (st.s === "watching" || st.s === "off" || st.s === "private" || st.s === "small") ? (
        <p className="tiny">{a.pub && (a.pub.sei > 0n || a.pub.usdc > 0n) ? "Need more test funds? " : "No test funds? "}<a href={NETWORK.faucet}>Sei faucet</a> for SEI, <a href={NETWORK.usdcFaucet}>Circle faucet</a> for USDC (pick Sei testnet). <a href={addr(address)}>Seiscan</a></p>
      ) : null}
    </section>
  );
}


/** Passkey cloud backup: seal the seed with the passkey, store only the sealed blob server-side.
 *  On a new device the synced passkey fetches and unseals it. Batin can't read it. */
export function PasskeyBackupFlow({ say }: { say: (m: string) => void }) {
  const w = useWallet();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pk = w.vault?.passkey;
  if (!pk) return (
    <p className="muted" style={{ margin: 0 }}>Set up a passkey under Unlock first. Until then, use the backup file.</p>
  );
  const on = !!w.vault?.passkeyBackupAt;
  const go = async () => {
    setErr(null); setBusy(true);
    try {
      const credentialId = fromB64url(pk.credentialId);
      const r = await passkeySecret(pk.rpId, credentialId);
      if (r.kind !== "ok") {
        setErr(r.kind === "no-prf"
          ? "This browser doesn't hand Batin the passkey secret it needs (WebAuthn PRF). Keep the backup file safe instead."
          : "That didn't go through. Tap once more.");
        return;
      }
      await w.enablePasskeyBackup({ credentialId, prfOutput: r.prfOutput });
      say("Passkey backup on");
    } catch (e: any) { setErr(e?.message ?? "Couldn't save the passkey backup. Try again."); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <p className="muted" style={{ margin: 0 }}>
        {on
          ? <>Passkey backup is <strong>on</strong> (saved {new Date(w.vault!.passkeyBackupAt!).toLocaleString()}).</>
          : <>{w.vault?.passkeyBackupFailedAt ? <><strong>Passkey backup is not on yet.</strong> Saving it didn&apos;t go through last time ({new Date(w.vault.passkeyBackupFailedAt).toLocaleString()}). Tap below to try again. </> : null}Turn this on and your passkey brings the wallet back on a new device.</>}
        {" "}If you lose every device with the passkey, only the backup file can save you, so keep both.
      </p>
      <button className={on ? "btn ghost block" : "btn block"} onClick={go} disabled={busy}>
        <IconLock className="ic" /> {busy ? "Waiting for your passkey…" : on ? "Save passkey backup again" : "Turn on passkey backup"}
      </button>
      {err ? <p className="field err" role="alert">{err}</p> : null}
    </div>
  );
}

/** Backup: set a passphrase if the wallet doesn't have one yet, then save the sealed file via the share sheet. */
export function BackupFlow({ onSaved, say }: { onSaved: () => void; say: (m: string) => void }) {
  const w = useWallet();
  const hasPass = !!w.vault?.passWrapped;
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  if (!hasPass) return (
    <form style={{ display: "grid", gap: 12 }} onSubmit={async (e) => {
      e.preventDefault();
      if (p1.length < 12) return setErr("Use at least 12 characters.");
      if (p1 !== p2) return setErr("The two passphrases don't match.");
      setErr(null); setBusy(true);
      try { await w.setBackupPassphrase(p1); say("Passphrase set. Now save the file."); }
      catch (e2: any) { setErr(e2?.message ?? "Couldn't seal the backup."); } finally { setBusy(false); }
    }}>
      <p className="muted" style={{ margin: 0 }}>Pick a passphrase to lock the file. Batin can&apos;t reset it.</p>
      <div className="field">
        <label htmlFor="bp1">Backup passphrase</label>
        <input id="bp1" className="input" type={show ? "text" : "password"} autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} minLength={12} required />
      </div>
      <div className="field">
        <label htmlFor="bp2">Type it again</label>
        <input id="bp2" className="input" type={show ? "text" : "password"} autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} required />
      </div>
      <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show passphrase</label>
      <button type="button" className="chip" style={{ justifySelf: "start" }} onClick={() => { const s = suggestPassphrase(); setP1(s); setP2(s); setShow(true); }}>Suggest a strong one</button>
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" type="submit" disabled={busy}>{busy ? "Sealing… (a few seconds)" : "Seal backup"}</button>
    </form>
  );
  return asked ? (
    <div className="notice ok">
      <p>Did the file save? Check it&apos;s in Files, iCloud Drive or Google Drive before you tap yes.</p>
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
    }}><IconShare className="ic" /> Save backup file</button>
  );
}

const BACKUP_OK_KEY = "batin.v1.backup-ok-dismissed";
/** Backup status where people actually look: home. A new passkey wallet gets a clear
 *  confirmation that backup is on (or plainly that it failed, with the retry path);
 *  after that, one small status line stays so nobody has to guess. */
export function BackupStatus({ onSettings }: { onSettings: () => void }) {
  const w = useWallet();
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => { setDismissed(sessionStorage.getItem(BACKUP_OK_KEY) === "1"); }, []);
  const v = w.vault;
  if (!v?.passkey) return null;
  if (!v.passkeyBackupAt) {
    return (
      <section className="notice rubric" aria-label="Passkey backup is not on">
        <p><strong>Passkey backup is not on yet.</strong> {v.passkeyBackupFailedAt
          ? "Saving it didn't go through, so this wallet still lives only on this device."
          : "This wallet still lives only on this device."}</p>
        <div className="row">
          <button className="btn" onClick={onSettings}>Turn on in Settings</button>
        </div>
      </section>
    );
  }
  const saved = new Date(v.passkeyBackupAt).toLocaleString();
  if (w.isNew && !dismissed) {
    return (
      <section className="notice ok" role="status" aria-label="Passkey backup is on">
        <p><strong>Passkey backup is on.</strong></p>
        <div className="row">
          <button className="btn ghost" onClick={() => { sessionStorage.setItem(BACKUP_OK_KEY, "1"); setDismissed(true); }}>Got it</button>
        </div>
      </section>
    );
  }
  return <p className="tiny" style={{ margin: 0 }}>Passkey backup: <strong>on</strong> · saved {saved}. Check it any time in Settings → Backup.</p>;
}

const NUDGE_KEY = "batin.v1.nudge-dismissed";
/** After the first deposit, until a backup is saved. Dismissing hides it for this session only. */
export function BackupNudge({ say }: { say: (m: string) => void }) {
  const w = useWallet();
  const a = useAuto();
  const [hidden, setHidden] = useState(true);
  const [open, setOpen] = useState(false);
  useEffect(() => { setHidden(sessionStorage.getItem(NUDGE_KEY) === "1"); }, []);
  // a new deposit brings it back even if it was dismissed this session
  useEffect(() => { if (a.auto.s === "private") { sessionStorage.removeItem(NUDGE_KEY); setHidden(false); } }, [a.auto.s]);
  if (w.vault?.backupSavedAt || w.vault?.passkeyBackupAt || !a.firstDepositDone || hidden) return null;
  return (
    <section className="notice rubric nudge" aria-label="Back up your wallet">
      <p><strong>Your wallet has money in it now. Save a backup.</strong> If this browser is cleared or you lose this phone, it&apos;s gone.</p>
      {open ? <BackupFlow onSaved={() => { w.markBackupSaved(); say("Backup saved"); }} say={say} /> : (
        <div className="row">
          <button className="btn" onClick={() => setOpen(true)}>Back up now</button>
          <button className="btn ghost" onClick={() => { sessionStorage.setItem(NUDGE_KEY, "1"); setHidden(true); }}>Not now</button>
        </div>
      )}
    </section>
  );
}
