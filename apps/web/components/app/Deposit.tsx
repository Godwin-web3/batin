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
import { decodeAddress, escrowShieldAddress } from "@batin/sdk";

/** Permissionless escrow shield factories: address is CREATE2-derived on
 *  this device from the batin1 address — no server call, works offline,
 *  anyone can sweep it into the pool for a capped fee, note bound to you. */
const ESCROW: Record<string, { factory: string; pool: string; usdc: string; poseidon5: string }> = {
  sei: { factory: "0x5fd3ef1d3ba08ead04c2b1b8ed330d0d4cc740fb", pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D", usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", poseidon5: "0xd87c6a7530d172f84053fd8e78be031523c3749b" },
  base: { factory: "0x7831446973ee1b2cac98350aa84a0fd3f9e0d912", pool: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", poseidon5: "0xd35e3ca3766cf55c67e1324868d4408d1ed706c0" },
  elysium: { factory: "0xac9307943e9a873cc76a963f3fea8c1185c73e5d", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b" },
  bnb: { factory: "0xd6fcd7ecd8b59039746d7c2c2e8168ba07577f0f", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x2ef273470de68ca8642112b82c61e61dbf8eccf4" },
  celo: { factory: "0xfa9fb7bc847068e5edf177152a6c7c51c1c1ed5a", pool: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45", usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", poseidon5: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f" },
};
export function derivedEscrowAddress(chain: string, receiver: string | null): string | null {
  const cfg = ESCROW[chain];
  if (!cfg || !receiver) return null;
  try { return escrowShieldAddress(cfg, decodeAddress(receiver).ownerPub, 0n); } catch { return null; }
}

const NAME: Record<DepositChain, string> = { base: "Base", elysium: "Elysium", stellar: "Stellar", bnb: "BNB", celo: "Celo" };
const TOKEN: Record<DepositChain, string> = { base: "USDC", elysium: "MockUSDC (test, no value)", stellar: "USDC", bnb: "MockUSDC (test, no value)", celo: "USDC" };


/** Shield address (all six chains): plain-send USDC from any exchange or
 *  public wallet, it auto-shields into the private balance with the
 *  receiver offline. Registered with the solver watcher; cached so it
 *  shows instantly and survives reloads. */
const SHIELD_CACHE = "batin.v1.shield-addresses";
export type ShieldSlot = { id: string; label: string; mode: string; expiresAt: string | null; status: string; shieldAddresses: Record<string, string> };
export function useShieldAddress(chain: DepositChain | "sei"): { shield: string | null; slots: ShieldSlot[]; error: string | null; retry: () => void; act: (body: Record<string, unknown>) => Promise<string | null> } {
  const w = useWallet();
  const [shield, setShield] = useState<string | null>(null);
  const [slots, setSlots] = useState<ShieldSlot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const receiver = w.address;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!receiver) return;
    const derived = derivedEscrowAddress(chain, receiver);
    if (derived) { setShield(derived); setError(null); }
    try {
      const c = JSON.parse(localStorage.getItem(SHIELD_CACHE) ?? "{}");
      if (!derived && c.receiver === receiver && c.vaults?.[chain]) setShield(c.vaults[chain]);
    } catch {}
    let live = true;
    fetch("/api/solver/shield-address", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiver }),
    }).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!live) return;
      if (r.ok && j.shieldAddresses?.[chain]) {
        // EVM standing address is the client-derived escrow; solver only
        // registers the watcher + rotating slots. Never let a stale solver
        // response replace the derived address.
        if (!derivedEscrowAddress(chain, receiver)) setShield(j.shieldAddresses[chain]);
        setSlots(j.slots ?? []); setError(null);
        try { localStorage.setItem(SHIELD_CACHE, JSON.stringify({ receiver, vaults: j.shieldAddresses })); } catch {}
      } else if (!shield && !derivedEscrowAddress(chain, receiver)) {
        setError("Shield address couldn't load. Check connection and reopen Add. The fallback address below still works.");
      }
    }).catch(() => { if (live && !shield && !derivedEscrowAddress(chain, receiver)) setError("Shield address couldn't load. Check connection and reopen Add. The fallback address below still works."); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiver, chain, attempt]);
  const act = async (body: Record<string, unknown>): Promise<string | null> => {
    try {
      const r = await fetch("/api/solver/shield-address", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ receiver, ...body }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return j.error ?? "That didn't work. Try again.";
      if (j.shieldAddresses?.[chain]) setShield(j.shieldAddresses[chain]);
      setSlots(j.slots ?? []);
      try { localStorage.setItem(SHIELD_CACHE, JSON.stringify({ receiver, vaults: j.shieldAddresses })); } catch {}
      return null;
    } catch { return "Couldn't reach the shield service. Try again."; }
  };
  return { shield, slots, error, act, retry: () => { setError(null); setAttempt((a) => a + 1); } };
}


/** Optional rotating shield addresses: standing address above is for
 *  long-term senders (payments to it are linkable to each other); a fresh
 *  address per sender/request breaks that link. Expired/rotated addresses
 *  keep forwarding, so money sent to an old one still shields. */
export function ShieldRotation({ chain, say, hook }: { chain: DepositChain | "sei"; say: (m: string) => void; hook?: ReturnType<typeof useShieldAddress> }) {
  const own = useShieldAddress(chain);
  const { slots, act } = hook ?? own;
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const err = await act(body);
    setBusy(false);
    say(err ?? ok);
    if (!err) setLabel("");
  };
  return (
    <details>
      <summary className="tiny">Rotating addresses (optional, more private)</summary>
      <p className="tiny">
        The address above is your <strong>standing address</strong> , keep it for people who pay you often.
        Payments to it can be linked to each other publicly. For a new sender or a one-off payment,
        make a <strong>fresh address</strong> instead. Expired or rotated addresses keep forwarding into
        your private balance, so money sent to an old one is never lost. Just stop sharing it.
      </p>
      <div className="row2">
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={48}
          placeholder="Who is it for? (optional)" aria-label="Fresh address label" />
        <button className="btn ghost" type="button" disabled={busy}
          onClick={() => run({ action: "fresh", label, expiresDays: 30 }, "Fresh shield address made (30 days)")}>
          New fresh address
        </button>
      </div>
      {slots.map((slot) => (
        <div key={slot.id} style={{ marginTop: 8 }}>
          <p className="tiny" style={{ margin: 0 }}>
            <strong>{slot.label}</strong> · {slot.status}
            {slot.expiresAt && slot.status === "active" ? ` · expires ${new Date(slot.expiresAt).toLocaleDateString()}` : ""}
            {slot.status !== "active" ? " · still forwards, stop sharing" : ""}
          </p>
          {slot.shieldAddresses[chain]
            ? <><p className="addr evm" style={{ wordBreak: "break-all" }}>{slot.shieldAddresses[chain]}</p>
              <ShareCopy value={slot.shieldAddresses[chain]} toast={say} label={`Copy ${slot.label} shield address`} /></>
            : <p className="tiny">Not available on this chain.</p>}
          {slot.status === "active" ? (
            <button className="btn ghost" type="button" disabled={busy}
              onClick={() => run({ action: "expire", slotId: slot.id }, "Address expired. It still forwards")}>
              Expire this address
            </button>
          ) : null}
        </div>
      ))}
      <button className="btn ghost" type="button" disabled={busy} style={{ marginTop: 8 }}
        onClick={() => run({ action: "rotate-standing" }, "Standing address rotated. Old one still forwards")}>
        Rotate standing address
      </button>
    </details>
  );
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
      {amountLabel ? <p className="tiny" aria-live="polite">{amountLabel}{stage === "private" ? " is now private." : stage === "error" ? " didn't finish moving." : stage === "paused" ? " is paused, still public." : ". Safe. If you switch tabs or close Batin, this resumes when you return."}</p> : null}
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

export function DepositCard({ chain, say, compact, minimal }: {
  chain: DepositChain; say: (m: string) => void; compact?: boolean;
  /** just the address and live status; rotation and the backup address live in Settings */
  minimal?: boolean;
}) {
  const w = useWallet();
  const a = useAuto();
  const d = a.chains[chain];
  const address = d.address ?? (chain !== "stellar" ? w.entry?.address ?? null : null);
  const name = NAME[chain];
  const shieldHook = useShieldAddress(chain);
  const { shield, error: shieldError, retry: retryShield } = shieldHook;
  const hasShield = true;
  const native = d.publicNative === null ? null
    : chain === "stellar" ? fmtStellar(d.publicNative)
    : (Number(d.publicNative) / 1e18).toFixed(6).replace(/0+$/, "").replace(/\.$/, ".0");
  return (
    <section className="fund" aria-label={hasShield ? `Shield address on ${name}` : `Deposit address on ${name}`}>
      <div className="h-sec">
        <h3>{compact ? `${name}` : `Your shield address on ${name}`}</h3>
        {d.publicUsdc !== null && d.publicUsdc > 0n
          ? <span className="tiny">{fmt(d.publicUsdc, 2, 2)} {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"} on your backup address{minimal ? ". See Settings" : ""}</span>
          : null}
      </div>
      {hasShield ? (
        <>
          <p className="muted" style={{ margin: 0 }}>
            Send {TOKEN[chain]} on {name} testnet from any exchange or wallet. It turns private by itself, even with Batin closed.
            {compact ? null : <> From 0.5 {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"} up. Another network or token won&apos;t arrive.</>}
          </p>
          {shield
            ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{shield}</p>
            : shieldError
              ? <><p className="field err" role="alert">{shieldError}</p><button className="btn ghost" type="button" onClick={retryShield}>Retry</button></>
              : <p className="tiny">Loading your shield address…</p>}
          {shield ? <ShareCopy value={shield} toast={say} label={`Copy ${name} address`} /> : null}
          {minimal ? null : <ShieldRotation chain={chain} say={say} hook={shieldHook} />}
          {minimal ? null : <details>
            <summary className="tiny">How it works, and a backup address</summary>
            <p className="tiny">The chain sees the arrival: who sent it, the amount and the time. After it moves into the pool, what you do with it is private. Anyone can sweep it in for a small capped fee. On testnet Batin&apos;s watcher does it free. The address comes from your keys on this device, so it works even if our servers are down.</p>
            <p className="tiny"><strong>Backup address.</strong> Use it only if the shield address fails. Batin must be open to move money from it.</p>
            {address
              ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{address}</p>
              : <p className="tiny">Unlock the wallet to see your deposit address.</p>}
            {address ? <ShareCopy value={address} toast={say} label={`Copy ${name} backup address`} /> : null}
            <p className="tiny">{chain === "stellar"
              ? "Your own Stellar account with its USDC trustline. Money here stays public until Batin moves it with the app open."
              : "Same address as Sei on another network, so check the network first. Money here stays public until Batin moves it. If you switch tabs midway, it picks up when you return."}</p>
          </details>}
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
      {d.publicUsdc !== null && (!minimal || d.publicUsdc > 0n) ? (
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
          detail={d.status === "gas" ? `No ${d.nativeSym} for gas. Batin asked the testnet gas sponsor`
            : d.status === "detected" ? "Shielding starts in a moment"
            : d.status === "shielding" ? (d.detail ?? "Shielding into your private balance")
            : d.status === "approval" ? (d.detail ?? "In the pool, waiting for approval. Safe")
            : d.status === "paused" ? "Auto-shield paused so it doesn't loop back in"
            : undefined}
          progress={w.prove} />
      ) : null}
      {d.status === "private" ? (
        <div className="notice ok" role="status"><p><strong>{fmt(d.amount ?? 0n, 2, 2)} {chain === "elysium" || chain === "bnb" ? "MockUSDC" : "USDC"} is now private on {name}.</strong> The deposit itself was public; what you do with it from here isn&apos;t.</p></div>
      ) : null}
      {d.status === "small" ? <p className="tiny">Batin shields automatically from 0.5 USDC up, so the gas is worth it. This stays public on the address until then. It is not lost.</p> : null}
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
      {chain === "stellar" ? <p className="tiny">XLM on this address stays public and is never auto-shielded. The account needs its reserve. Shield XLM manually in Add if you want it private.</p> : null}
    </section>
  );
}
