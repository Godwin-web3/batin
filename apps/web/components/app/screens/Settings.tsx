"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, useToast, short } from "../ui";
import { FundingCard, BackupFlow, PasskeyBackupFlow } from "../Funding";
import { useAuto } from "../AutoShield";
import { DepositCard } from "../Deposit";
import { Records } from "../Records";
import { AddPasskeyButton } from "../Onboarding";
import { noteCount, combine, publicBalances, explain } from "@/lib/wallet/engine";
import { ASSETS, NETWORK, CONTRACTS, LEGACY_POOL, addr, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, type AssetId } from "@/lib/config";

// ------------------------------------------------------------------ settings
export function Settings({ back }: { back: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [confirm, setConfirm] = useState("");
  const [pub, setPub] = useState<{ sei: bigint; usdc: bigint } | null>(null);
  const auto = useAuto();
  useEffect(() => { if (w.entry) publicBalances(w.client, w.entry.address as Hex).then(setPub).catch(() => {}); }, [w.entry, w.client]);
  const doCombine = async (a: AssetId) => {
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return say(explain(e).message); }
    const r = await op.run([{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Prove on this device" }, { id: "submit", label: "Submit" }, { id: "final", label: "Update" }], (rep) => combine(w.wallet!, relayer, a, rep));
    if (r) { await w.log({ kind: "combine", asset: a, hash: r.hash }); w.refresh(); say("Combined"); op.reset(); }
  };
  return (
    <>
      <Top title="Settings" onBack={back} />
      <div className="app-col"><div className="screen">
        {op.steps ? op.view : null}
        <section className="field">
          <div className="h-sec"><h3>Backup</h3></div>
          <PasskeyBackupFlow say={say} />
          <p className="help">{w.vault?.backupSavedAt ? `Backup file last saved ${new Date(w.vault.backupSavedAt).toLocaleString()}.` : "Backup file not saved yet."} The file holds your seed, sealed with your backup passphrase{w.vault?.passkey ? " (and your passkey)" : ""}. Keep it too: it is the way back if every passkey device is lost.</p>
          <BackupFlow onSaved={() => { w.markBackupSaved(); say("Backup saved"); }} say={say} />
        </section>
        <section className="field">
          <div className="h-sec"><h3>Unlock</h3></div>
          <p className="help">
            {w.vault?.passkey?.madeHere ? "Passkey on this phone" : w.vault?.passkey ? "Passkey from your backup (works here only if it synced to this phone)" : "Passphrase only"}
            {w.vault?.passkey && w.vault?.passWrapped ? ", backup passphrase as fallback." : "."} The app locks itself after 10 minutes in the background.
          </p>
          {!w.vault?.passkey?.madeHere ? <AddPasskeyButton say={say} /> : null}
          <button className="btn ghost block" onClick={() => w.lock()}>Lock now</button>
        </section>
        <section className="field">
          <div className="h-sec"><h3>Deposit addresses</h3></div>
          <p className="help"><strong>Your shield address.</strong> On Sei, Base, Stellar, Elysium, BNB and Celo, send normal USDC from any exchange or wallet to the shield address and it lands private automatically, Batin closed. Money is public until it shields; public balances are never counted as private.</p>
          <label className="check"><input type="checkbox" checked={auto.enabled} onChange={(e) => auto.setEnabled(e.target.checked)} /> Move money that arrives on any chain into my private balance automatically</label>
          <FundingCard compact say={say} />
          {SOLVER_URL ? <DepositCard chain="base" say={say} compact /> : null}
          {STELLAR_ENABLED ? <DepositCard chain="stellar" say={say} compact /> : null}
          {ELYSIUM_ENABLED ? <DepositCard chain="elysium" say={say} compact /> : null}
            {BNB_ENABLED ? <DepositCard chain="bnb" say={say} compact /> : null}
            {CELO_ENABLED ? <DepositCard chain="celo" say={say} compact /> : null}
        </section>
        {([1, 2] as AssetId[]).some((a) => noteCount(w.state ?? undefined, a) > 2) ? (
          <section className="field">
            <div className="h-sec"><h3>Combine notes</h3></div>
            <p className="help">A payment can spend two notes. Combining merges your two largest into one, privately.</p>
            {([1, 2] as AssetId[]).filter((a) => noteCount(w.state ?? undefined, a) > 2).map((a) => (
              <button key={a} className="btn ghost block" disabled={op.running} onClick={() => doCombine(a)}>Combine {ASSETS[a].symbol} ({noteCount(w.state ?? undefined, a)} notes)</button>
            ))}
          </section>
        ) : null}
        <Records say={say} />
        <section className="field">
          <div className="h-sec"><h3>Network</h3></div>
          <dl className="kv">
            <dt>Chain</dt><dd>{NETWORK.name} ({NETWORK.chainId})</dd>
            <dt>Pool</dt><dd className="mono"><a href={addr(CONTRACTS.pool)}>{short(CONTRACTS.pool)}</a></dd>
            <dt>Relayer</dt><dd className="mono">{w.relayer ? <a href={addr(w.relayer.relayer)}>{short(w.relayer.relayer)}</a> : w.relayerError ?? "…"}</dd>
            <dt>Synced to</dt><dd>{w.info ? w.info.latest.toLocaleString("en-US") : "—"}</dd>
          </dl>
          <p className="tiny"><Link href="/docs/threat-model">What the relayer and approval service can and can&apos;t do</Link></p>
          <p className="help">Used Batin before 27 Nov 2026? That balance is still in the previous pool ({short(LEGACY_POOL.pool)}) and doesn&apos;t show here. Nothing was lost. <Link href="/docs/contracts#retired-pool-until-27-nov-2026">How to get it out</Link></p>
        </section>
        <section className="field danger-zone">
          <div className="h-sec"><h3>Remove from this device</h3></div>
          <p className="help">Deletes the sealed seed and local caches from this browser. Your money stays in the pool; you can restore it with your passkey backup, or your backup file and passphrase. Type <strong>remove</strong> to confirm.</p>
          <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type remove to confirm" autoCapitalize="off" />
          <button className="btn danger block" disabled={confirm.trim().toLowerCase() !== "remove"} onClick={() => w.forget()}>Remove wallet</button>
        </section>
        <p className="tiny">Batin testnet app. Unaudited. The proving key comes from a single-operator test setup. <Link href="/docs">Docs</Link> · <Link href="/docs/licences">Licences</Link></p>
        <p className="tiny">Chain and token logos belong to their respective projects and issuers. Batin uses them only to name chains and assets; none of them endorses Batin.</p>
      </div></div>
      {toast}
    </>
  );
}
