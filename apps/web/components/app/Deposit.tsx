"use client";
// Shared deposit-address card (Phase 2): every chain shows its seed-derived
// deposit address, the PUBLIC balance sitting on it, and what auto-shield
// is doing. Public money is never presented as private; it is always
// findable here until it shields.
import { useEffect, useState } from "react";
import { useWallet } from "./WalletProvider";
import { useAuto, type DepositChain } from "./AutoShield";
import { ShareCopy, Steps } from "./ui";
import type { Step } from "@/lib/wallet/engine";
import { fmt } from "@/lib/wallet/engine";
import { fmtStellar } from "@/lib/wallet/stellar-adapter";

const NAME: Record<DepositChain, string> = { base: "Base", elysium: "Elysium", stellar: "Stellar", bnb: "BNB" };
const TOKEN: Record<DepositChain, string> = { base: "USDC", elysium: "MockUSDC (test, no value)", stellar: "USDC", bnb: "MockUSDC (test, no value)" };


/** Shield address (all five chains): plain-send USDC from any exchange or
 *  public wallet, it auto-shields into the private balance with the
 *  receiver offline. Registered with the solver watcher; cached so it
 *  shows instantly and survives reloads. */
const SHIELD_CACHE = "batin.v1.shield-addresses";
export function useShieldAddress(chain: DepositChain | "sei"): { shield: string | null; error: string | null; retry: () => void } {
  const w = useWallet();
  const [shield, setShield] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const receiver = w.address;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!receiver) return;
    try {
      const c = JSON.parse(localStorage.getItem(SHIELD_CACHE) ?? "{}");
      if (c.receiver === receiver && c.vaults?.[chain]) setShield(c.vaults[chain]);
    } catch {}
    let live = true;
    fetch("/api/solver/shield-address", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiver }),
    }).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!live) return;
      if (r.ok && j.shieldAddresses?.[chain]) {
        setShield(j.shieldAddresses[chain]); setError(null);
        try { localStorage.setItem(SHIELD_CACHE, JSON.stringify({ receiver, vaults: j.shieldAddresses })); } catch {}
      } else if (!shield) {
        setError("Shield address couldn't load — check connection and reopen Add. The fallback address below still works.");
      }
    }).catch(() => { if (live && !shield) setError("Shield address couldn't load — check connection and reopen Add. The fallback address below still works."); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiver, chain, attempt]);
  return { shield, error, retry: () => { setError(null); setAttempt((a) => a + 1); } };
}

export type TrackerStage = "received" | "moving" | "approval" | "private" | "error" | "paused";
/** Deposit process tracker, same on every chain: Received -> Moving -> Private. */
export function DepositTracker({ chainName, amountLabel, stage, detail, progress }: {
  chainName: string; amountLabel?: string; stage: TrackerStage; detail?: string;
  progress?: { label: string; frac: number } | null;
}) {
  const at = stage === "received" || stage === "paused" ? 0 : stage === "private" ? 2 : 1;
  const labels = [`Received on your ${chainName} address`, "Moving to your private balance", "Private"];
  const steps: Step[] = labels.map((label, i) => ({
    id: i === 1 ? "prove" : `s${i}`, label,
    state: stage === "private" || i < at ? "done" : i === at ? (stage === "error" ? "error" : stage === "paused" ? "done" : "active") : "todo",
    detail: i === at && stage !== "private" ? (detail ?? "") : "",
  }));
  return (
    <div aria-label={`Deposit progress on ${chainName}`}>
      <Steps steps={steps} progress={progress} />
      {amountLabel ? <p className="tiny" aria-live="polite">{amountLabel}{stage === "private" ? " is now private." : stage === "error" ? " didn't finish moving." : stage === "paused" ? " is paused, still public." : ". Safe — if you switch tabs or close Batin, this resumes when you return."}</p> : null}
    </div>
  );
}

/** Home banner: any chain deposit in flight gets the tracker, not just Sei. */
export function DepositTrackerBanner() {
  const a = useAuto();
  const items: React.ReactNode[] = [];
  if (a.auto.s === "moving" || a.auto.s === "gas" || a.auto.s === "approval" || a.auto.s === "stuck") {
    const st = a.auto;
    items.push(<DepositTracker key="sei" chainName="Sei"
      amountLabel={st.s === "stuck" ? undefined : `${fmt(st.amount, st.asset)} ${st.asset === 1 ? "SEI" : "USDC"}`}
      stage={st.s === "stuck" ? "error" : st.s === "approval" ? "approval" : st.s === "gas" ? "received" : st.stage === "received" ? "received" : "moving"}
      detail={st.s === "stuck" ? st.message : st.s === "approval" ? "Waiting for the testnet approval service" : st.s === "gas" ? "Getting gas from the testnet sponsor" : st.detail} />);
  }
  (Object.keys(NAME) as DepositChain[]).forEach((chain) => {
    const d = a.chains[chain];
    if (!["detected", "gas", "shielding", "approval", "stuck"].includes(d.status)) return;
    items.push(<DepositTracker key={chain} chainName={NAME[chain]}
      amountLabel={`${fmt(d.amount ?? 0n, 2, 2)} ${chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"}`}
      stage={d.status === "stuck" ? "error" : d.status === "approval" ? "approval" : d.status === "detected" || d.status === "gas" ? "received" : "moving"}
      detail={d.status === "stuck" ? d.message : d.status === "gas" ? "Getting gas from the testnet sponsor" : d.detail ?? "Shielding into your private balance"} />);
  });
  if (!items.length) return null;
  return <section className="notice" aria-label="Deposit in progress">{items}</section>;
}

export function DepositCard({ chain, say, compact }: {
  chain: DepositChain; say: (m: string) => void; compact?: boolean;
}) {
  const w = useWallet();
  const a = useAuto();
  const d = a.chains[chain];
  const address = d.address ?? (chain !== "stellar" ? w.entry?.address ?? null : null);
  const name = NAME[chain];
  const { shield, error: shieldError, retry: retryShield } = useShieldAddress(chain);
  const hasShield = true;
  const native = d.publicNative === null ? null
    : chain === "stellar" ? fmtStellar(d.publicNative)
    : (Number(d.publicNative) / 1e18).toFixed(6).replace(/0+$/, "").replace(/\.$/, ".0");
  return (
    <section className="fund" aria-label={hasShield ? `Shield address on ${name}` : `Deposit address on ${name}`}>
      <div className="h-sec">
        <h3>{hasShield ? `Your shield address · ${name}` : compact ? `Your ${name} address, but private` : `Your address, but private · ${name}`}</h3>
        {d.publicUsdc !== null && d.publicUsdc > 0n
          ? <span className="tiny">public on fallback: {fmt(d.publicUsdc, 2, 2)} {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"}</span>
          : null}
      </div>
      {hasShield ? (
        <>
          <p className="muted" style={{ margin: 0 }}>
            <strong>Send normal {TOKEN[chain]} here from any exchange or public wallet</strong> on {name} testnet.
            It shields itself into your private balance — you don&apos;t need Batin open, and the sender needs no Batin account.
            From 0.5 {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"} up. Wrong network or wrong token won&apos;t shield.
            The arrival amount is public; after shielding, what you do with it is private.
          </p>
          {shield
            ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{shield}</p>
            : shieldError
              ? <><p className="field err" role="alert">{shieldError}</p><button className="btn ghost" type="button" onClick={retryShield}>Retry</button></>
              : <p className="tiny">Loading your shield address…</p>}
          {shield ? <ShareCopy value={shield} toast={say} label={`Copy ${name} shield address`} /> : null}
          <details>
            <summary className="tiny">Fallback public deposit address (Batin must be open to shield)</summary>
            {address
              ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{address}</p>
              : <p className="tiny">Unlock the wallet to see your deposit address.</p>}
            {address ? <ShareCopy value={address} toast={say} label={`Copy ${name} fallback address`} /> : null}
            <p className="tiny">{chain === "stellar"
              ? "Your own Stellar account with its USDC trustline. Money sent here is public until Batin shields it with the app open."
              : "Same address as Sei, different network — check the network before sending. Money sent here is public until Batin shields it; if you switch tabs mid-shield it resumes when you return."}</p>
          </details>
        </>
      ) : (
        <>
          {!compact ? (
            <p className="muted" style={{ margin: 0 }}>
              You don&apos;t send money to Batin. Send {TOKEN[chain]} on {name} testnet to your own address below
              {a.enabled ? " and it shields itself into your private balance." : ", then shield it below."}
              {" "}Until it shields, the arrival is public: anyone can see it landed. After shielding and approval, what you do with it is private.
            </p>
          ) : null}
          {address
            ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{address}</p>
            : <p className="tiny">Setting up your Stellar deposit account…</p>}
          {address ? <ShareCopy value={address} toast={say} label={`Copy ${name} deposit address`} /> : null}
        </>
      )}
      {d.publicUsdc !== null ? (
        <p className="tiny">
          Public balance: {fmt(d.publicUsdc, 2, 2)} {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"}
          {native !== null ? <> · {native} {d.nativeSym}</> : null}
          {chain === "stellar" && d.ready ? " · account + USDC trustline ready" : ""}
          . Public means not private yet.
        </p>
      ) : null}
      {["detected", "gas", "shielding", "approval", "private", "stuck", "paused"].includes(d.status) ? (
        <DepositTracker chainName={name}
          amountLabel={`${fmt(d.amount ?? 0n, 2, 2)} ${chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"}`}
          stage={d.status === "private" ? "private" : d.status === "stuck" ? "error" : d.status === "paused" ? "paused" : d.status === "approval" ? "approval" : d.status === "shielding" ? "moving" : "received"}
          detail={d.status === "gas" ? `No ${d.nativeSym} for gas — Batin asked the testnet gas sponsor`
            : d.status === "detected" ? "Shielding starts in a moment"
            : d.status === "shielding" ? (d.detail ?? "Shielding into your private balance")
            : d.status === "approval" ? (d.detail ?? "In the pool, waiting for approval — safe")
            : d.status === "paused" ? "Auto-shield paused so it doesn't loop back in"
            : undefined}
          progress={w.prove} />
      ) : null}
      {d.status === "private" ? (
        <div className="notice ok" role="status"><p><strong>{fmt(d.amount ?? 0n, 2, 2)} {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"} is now private on {name}.</strong> The deposit itself was public; what you do with it from here isn&apos;t.</p></div>
      ) : null}
      {d.status === "small" ? <p className="tiny">Batin shields automatically from 0.5 USDC up, so the gas is worth it. This stays public on the address until then — it is not lost.</p> : null}
      {d.status === "stuck" ? (
        <div className="notice rubric" role="alert">
          <p><strong>{d.message ?? "Auto-shield didn't finish."}</strong></p>
          <div className="row"><button className="btn ghost" onClick={() => a.retryChain(chain)}>Try again</button></div>
        </div>
      ) : null}
      {d.status === "paused" ? (
        <div className="notice" role="status">
          <p><strong>{fmt(d.amount ?? 0n, 2, 2)} {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"} refunded here. Auto-shield is paused for this amount</strong> so it doesn&apos;t loop back in.</p>
          <div className="row"><button className="btn ghost" onClick={() => a.retryChain(chain)}>Shield it now</button></div>
        </div>
      ) : null}
      {d.status === "off" ? <p className="tiny">Automatic deposits are off (Settings). Shield manually below.</p> : null}
      {d.status === "unavailable" ? <p className="tiny">{name} deposits aren&apos;t available in this build right now. Nothing sent here is private until it shields.</p> : null}
      {chain === "stellar" ? <p className="tiny">XLM on this address stays public and is never auto-shielded — the account needs its reserve. Shield XLM manually in Add if you want it private.</p> : null}
    </section>
  );
}
