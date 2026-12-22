"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, useToast, short, ShareCopy } from "../ui";
import { findTag, myTagName } from "@/lib/wallet/tags";
import { formatTag } from "@batin/sdk";
import type { Go } from "./shared";
import { FundingCard, BackupFlow, PasskeyBackupFlow } from "../Funding";
import { useAuto } from "../AutoShield";
import { DepositCard } from "../Deposit";
import { Records } from "../Records";
import { AddPasskeyButton } from "../Onboarding";
import { noteCount, combine, publicBalances, explain } from "@/lib/wallet/engine";
import { ASSETS, NETWORK, CONTRACTS, LEGACY_POOL, addr, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, chainAssets, type AssetId } from "@/lib/config";

// ------------------------------------------------------------------ settings
export function Settings({ back, go }: { back: () => void; go?: Go }) {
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
    const r = await op.run([{ id: "sync", label: "Check your balance" }, { id: "prove", label: "Get your balance ready" }, { id: "submit", label: "Submit" }, { id: "final", label: "Update" }], (rep) => combine(w.wallet!, relayer, a, rep));
    if (r) { await w.log({ kind: "combine", asset: a, hash: r.hash }); w.refresh(); say("Ready"); op.reset(); }
  };
  return (
    <>
      <Top title="Settings" onBack={back} />
      <div className="app-col"><div className="screen">
        {op.steps ? op.view : null}
        <section className="field">
          <div className="h-sec"><h3>Backup</h3></div>
          <PasskeyBackupFlow say={say} />
          <p className="help">{w.vault?.backupSavedAt ? `Backup file last saved ${new Date(w.vault.backupSavedAt).toLocaleString()}.` : "Backup file not saved yet."} Keep it: it&apos;s the way back if you lose every passkey device.</p>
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
          <div className="h-sec"><h3>Shield addresses</h3></div>
          <p className="help">Your public door into Batin, one per network. <strong>EVM shield addresses are paused:</strong> the old ones can be drained before a payment becomes private, so they are not shown or shared here, and rotating to another old address would not fix it. Use the backup address on each EVM chain, a payment request, or your Batin address until fixed shield addresses are deployed, then share the new address. Stellar&apos;s shield address is not an escrow and is unaffected.</p>
          <label className="check"><input type="checkbox" checked={auto.enabled} onChange={(e) => auto.setEnabled(e.target.checked)} /> Move money that arrives on any chain into my private balance automatically</label>
          <FundingCard compact say={say} />
          {SOLVER_URL ? <DepositCard chain="base" say={say} compact /> : null}
          {STELLAR_ENABLED ? <DepositCard chain="stellar" say={say} compact /> : null}
          {ELYSIUM_ENABLED ? <DepositCard chain="elysium" say={say} compact /> : null}
            {BNB_ENABLED ? <DepositCard chain="bnb" say={say} compact /> : null}
            {CELO_ENABLED ? <DepositCard chain="celo" say={say} compact /> : null}
            {ROBINHOOD_ENABLED ? <DepositCard chain="robinhood" say={say} compact /> : null}
        </section>
        {chainAssets("sei").some((a) => noteCount(w.state ?? undefined, a.asset) > 2) ? (
          <section className="field">
            <div className="h-sec"><h3>Tidy your balance</h3></div>
            <p className="help">Lets a bigger payment go through in one step.</p>
            {chainAssets("sei").filter((a) => noteCount(w.state ?? undefined, a.asset) > 2).map((a) => (
              <button key={a.asset} className="btn ghost block" disabled={op.running} onClick={() => doCombine(a.asset)}>Tidy {a.symbol} ({noteCount(w.state ?? undefined, a.asset)} pieces)</button>
            ))}
          </section>
        ) : null}
        <Records say={say} />
        {(() => {
          const n = myTagName(); const t = w.address && n ? findTag(n) : null;
          return t && t.address === w.address ? (
            <section className="field">
              <div className="h-sec"><h3>Your old name link</h3></div>
              <p className="help">@{t.name} still works. New people should use your @name.</p>
              <ShareCopy value={formatTag(t, location.origin)} label="Share name link" shareTitle={`Pay @${t.name} on Batin`} toast={say} />
            </section>
          ) : null;
        })()}
        {go ? (
          <section className="field">
            <div className="h-sec"><h3>Experiments</h3></div>
            <p className="help">Still being tested.</p>
            <button type="button" className="btn ghost block" onClick={() => go("handle")}>Pay by $handle</button>
            <button type="button" className="btn ghost block" onClick={() => go("phone")}>Pay by phone number</button>
          </section>
        ) : null}
        {go ? (
          <section className="field">
            <div className="h-sec"><h3>Emergency exit</h3></div>
            <p className="help">Get money out even if Batin&apos;s approval service, solver or relayer is down. Your phone proves it and your backup address submits it. Try the $1 drill before you ever need it for real.</p>
            <button type="button" className="btn ghost block" onClick={() => go("exit")}>Emergency exit</button>
          </section>
        ) : null}
        <section className="field">
          <div className="h-sec"><h3>Network</h3></div>
          <dl className="kv">
            <dt>Chain</dt><dd>{NETWORK.name} ({NETWORK.chainId})</dd>
            <dt>Pool</dt><dd className="mono"><a href={addr(CONTRACTS.pool)}>{short(CONTRACTS.pool)}</a></dd>
            <dt>Relayer</dt><dd className="mono">{w.relayer ? <a href={addr(w.relayer.relayer)}>{short(w.relayer.relayer)}</a> : w.relayerError ?? "…"}</dd>
            <dt>Synced to</dt><dd>{w.info ? w.info.latest.toLocaleString("en-US") : "–"}</dd>
          </dl>
          <p className="tiny"><Link href="/docs/threat-model">What the relayer and approval service can and can&apos;t do</Link></p>
          <p className="help">Used Batin before 27 Nov 2026? That balance is still in the previous pool ({short(LEGACY_POOL.pool)}) and doesn&apos;t show here. Nothing was lost. <Link href="/docs/contracts#retired-pool-until-27-nov-2026">How to get it out</Link></p>
        </section>
        <section className="field danger-zone">
          <div className="h-sec"><h3>Remove from this device</h3></div>
          <p className="help">Your money stays safe and can be restored with your passkey or backup file. Type <strong>remove</strong> to confirm.</p>
          <input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type remove to confirm" autoCapitalize="off" />
          <button className="btn danger block" disabled={confirm.trim().toLowerCase() !== "remove"} onClick={() => w.forget()}>Remove wallet</button>
        </section>
        <p className="tiny">Batin testnet app. Unaudited. The proving key comes from a single-operator test setup. <Link href="/docs">Docs</Link> · <Link href="/docs/licences">Licences</Link></p>
        <p className="tiny">Logos belong to their owners. None of them endorses Batin.</p>
      </div></div>
      {toast}
    </>
  );
}
