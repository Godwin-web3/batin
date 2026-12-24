"use client";
// Shared deposit-address card (Phase 2): every chain shows its seed-derived
// deposit address, the PUBLIC balance sitting on it, and what auto-shield
// is doing. Public money is never presented as private; it is always
// findable here until it shields.
import { useEffect, useState } from "react";
import { useWallet } from "./WalletProvider";
import { useAuto, type DepositChain } from "./AutoShield";
import { ShareCopy, Steps } from "./ui";
import { RequestQr } from "./Merchant";
import type { Step } from "@/lib/wallet/engine";
import { fmt } from "@/lib/wallet/engine";
import { fmtStellar } from "@/lib/wallet/stellar-adapter";
import { decodeAddress, escrowShieldAddress, escrowShieldAddressV2 } from "@batin/sdk";
import { CONTRACTS, BASE_CONTRACTS, ELYSIUM_CONTRACTS, BNB_CONTRACTS, CELO_CONTRACTS, ROBINHOOD_CONTRACTS, chainAssets, chainAsset, chainAssetSymbol, type AssetId, type ChainKey } from "@/lib/config";
import { bindShieldAddress, checkPin, confirmPin } from "@/lib/wallet/redirection";

/** Old single-asset escrow factories (USDC only, paused — see
 *  OldEscrowWarning). Kept so the watcher keeps sweeping arrivals at old
 *  addresses; never published. The fixed generation is one factory per
 *  asset in the registry (ChainAsset.escrow): a receiver has one shield
 *  address per asset per chain, labelled, never reused across assets —
 *  a wrong-token send to an escrow is not rescuable. */
const ESCROW: Record<string, { factory: string; pool: string; usdc: string; poseidon5: string }> = {
  sei: { factory: "0x5fd3ef1d3ba08ead04c2b1b8ed330d0d4cc740fb", pool: "0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D", usdc: "0x4fCF1784B31630811181f670Aea7A7bEF803eaED", poseidon5: "0xd87c6a7530d172f84053fd8e78be031523c3749b" },
  base: { factory: "0x7831446973ee1b2cac98350aa84a0fd3f9e0d912", pool: "0x8C60C3469BBE0Ef30f8cD4bE892b41fD4aeecB27", usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", poseidon5: "0xd35e3ca3766cf55c67e1324868d4408d1ed706c0" },
  elysium: { factory: "0xac9307943e9a873cc76a963f3fea8c1185c73e5d", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x7a19d4b82bd07d778dccffbecdd2ebb7106f955b" },
  bnb: { factory: "0xd6fcd7ecd8b59039746d7c2c2e8168ba07577f0f", pool: "0x301e4ed96FA1a6c40e1D2e750c9687b0BFCF34Ca", usdc: "0x6A57A748771f2d499E4B499B51075feB382218A2", poseidon5: "0x2ef273470de68ca8642112b82c61e61dbf8eccf4" },
  celo: { factory: "0xfa9fb7bc847068e5edf177152a6c7c51c1c1ed5a", pool: "0x4451f9364AC7CF3f4a1791b6C613F471A969AB45", usdc: "0x01C5C0122039549AD1493B8220cABEdD739BC44E", poseidon5: "0xbca5205e087f3e7187a13e9c38ae8cf9faafa47f" },
};
const POOL_OF: Record<string, string> = {
  sei: CONTRACTS.pool, base: BASE_CONTRACTS.pool, elysium: ELYSIUM_CONTRACTS.pool,
  bnb: BNB_CONTRACTS.pool, celo: CELO_CONTRACTS.pool, robinhood: ROBINHOOD_CONTRACTS.pool,
};

/** Shield address for one (chain, asset): the per-asset factory from the
 *  registry when deployed, else the old USDC escrow (watcher only, paused
 *  for publishing). Null when neither exists — never invent an address. */
export function derivedEscrowAddress(chain: string, receiver: string | null, asset: AssetId = 2): string | null {
  if (!receiver) return null;
  const reg = chainAsset(chain as ChainKey, asset);
  try {
    const d = decodeAddress(receiver);
    if (reg?.escrow && reg.token && POOL_OF[chain]) {
      return escrowShieldAddressV2(
        { factory: reg.escrow.factory, pool: POOL_OF[chain], assetId: BigInt(asset), token: reg.token, maxFeeAbs: reg.escrow.maxFeeAbs, poseidon5: reg.escrow.poseidon5 },
        d.ownerPub, d.viewPub, 0n,
      );
    }
    if (asset !== 2) return null;
    const cfg = ESCROW[chain];
    if (!cfg) return null;
    return escrowShieldAddress(cfg, d.ownerPub, d.viewPub, 0n);
  } catch { return null; }
}

/** True when a fixed per-asset shield address may be published. */
export const shieldPublishable = (chain: string, asset: AssetId): boolean =>
  !!chainAsset(chain as ChainKey, asset)?.escrow;

const NAME: Record<DepositChain, string> = { base: "Base", elysium: "Elysium", stellar: "Stellar", bnb: "BNB", celo: "Celo", robinhood: "Robinhood" };
const tokenList = (chain: ChainKey): string => chainAssets(chain).filter((a) => a.token && !a.hidden).map((a) => a.mock ? `${a.symbol} (test, no value)` : a.symbol).join(" or ");


/** Shield address (all seven chains): plain-send USDC from any exchange or
 *  public wallet, it auto-shields into the private balance with the
 *  receiver offline. Registered with the solver watcher; cached so it
 *  shows instantly and survives reloads. */
const SHIELD_CACHE = "batin.v1.shield-addresses";
export type ShieldSlot = { id: string; label: string; mode: string; expiresAt: string | null; status: string; shieldAddresses: Record<string, string> };
export function useShieldAddress(chain: DepositChain | "sei", asset: AssetId = 2): { shield: string | null; slots: ShieldSlot[]; error: string | null; warning: string | null; acceptNew: () => void; retry: () => void; act: (body: Record<string, unknown>) => Promise<string | null> } {
  const slotKey = `${chain}:${asset}`;
  const w = useWallet();
  const [shield, setShield] = useState<string | null>(null);
  const [slots, setSlots] = useState<ShieldSlot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [pendingNew, setPendingNew] = useState<string | null>(null);
  const receiver = w.address;
  const [attempt, setAttempt] = useState(0);

  // Binding (audit Slice B): an EVM shield address is derived on this
  // device from the receiver; a solver-returned address that differs is
  // ignored and warned about, never shown. Stellar cannot be derived, so
  // it is pinned first-seen; a change keeps showing the old address until
  // the user explicitly accepts the new one.
  const bind = (solverReturned: string | null) => {
    if (!receiver) return;
    const derived = derivedEscrowAddress(chain, receiver, asset);
    const pin = solverReturned && !derived ? checkPin("shield", `${receiver}:${slotKey}`, solverReturned) : null;
    const bound = bindShieldAddress(derived, solverReturned, pin);
    if (bound.address) setShield(bound.address);
    setWarning(bound.warning);
    if (bound.trust === "changed" && solverReturned) setPendingNew(solverReturned);
    else {
      setPendingNew(null);
      if (solverReturned && !derived && bound.address === solverReturned) {
        confirmPin("shield", `${receiver}:${slotKey}`, solverReturned);
      }
    }
    if (bound.address) setError(null);
  };
  const acceptNew = () => {
    if (!receiver || !pendingNew) return;
    confirmPin("shield", `${receiver}:${slotKey}`, pendingNew);
    setShield(pendingNew);
    setPendingNew(null);
    setWarning(null);
  };

  // Poke the sweep watcher while a shield address is on screen: without
  // this, arrivals wait for an opportunistic tick or the daily cron and
  // look "not detected" for hours. Bounded server-side (15s throttle).
  useEffect(() => {
    if (!receiver) return;
    const poke = () => { fetch("/api/solver/shield-tick", { method: "POST" }).catch(() => {}); };
    poke();
    const t = setInterval(poke, 25_000);
    return () => clearInterval(t);
  }, [receiver, chain, asset]);

  useEffect(() => {
    if (!receiver) return;
    const derived = derivedEscrowAddress(chain, receiver, asset);
    if (derived) { setShield(derived); setError(null); }
    try {
      const c = JSON.parse(localStorage.getItem(SHIELD_CACHE) ?? "{}");
      const cached = c.vaults?.[slotKey] ?? (asset === 2 ? c.vaults?.[chain] : undefined);
      // Cache is untrusted storage: only ever show it through the binding.
      if (!derived && c.receiver === receiver && cached) bind(cached);
    } catch {}
    let live = true;
    let auth: unknown;
    try { auth = w.signShield("standing"); } catch { /* locked: derived escrow still shows */ }
    fetch("/api/solver/shield-address", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ receiver, auth, chain, assetId: asset }),
    }).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!live) return;
      const mine = j.shieldAddresses?.[slotKey] ?? (asset === 2 ? j.shieldAddresses?.[chain] : undefined);
      if (r.ok && mine) {
        bind(mine);
        setSlots(j.slots ?? []);
        try { localStorage.setItem(SHIELD_CACHE, JSON.stringify({ receiver, vaults: j.shieldAddresses })); } catch {}
      } else if (!shield && !derivedEscrowAddress(chain, receiver, asset)) {
        setError(`Shield address couldn't load${typeof j.error === "string" ? `: ${j.error}` : ""}. Tap Retry. The fallback address below still works.`);
      }
    }).catch(() => { if (live && !shield && !derivedEscrowAddress(chain, receiver, asset)) setError("Shield address couldn't load. Check connection and tap Retry. The fallback address below still works."); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receiver, chain, asset, attempt]);
  const act = async (body: Record<string, unknown>): Promise<string | null> => {
    try {
      const action = String(body.action ?? "standing");
      const auth = w.signShield(action, String(body.slotId ?? ""));
      const r = await fetch("/api/solver/shield-address", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ receiver, chain, assetId: asset, ...body, auth }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return j.error ?? "That didn't work. Try again.";
      const mine = j.shieldAddresses?.[slotKey] ?? (asset === 2 ? j.shieldAddresses?.[chain] : undefined);
      // A user-initiated fresh/rotate legitimately changes the Stellar
      // standing address: re-pin only for those actions, bind otherwise.
      if (mine && receiver && (action === "fresh" || action === "rotate-standing") && !derivedEscrowAddress(chain, receiver, asset)) {
        confirmPin("shield", `${receiver}:${slotKey}`, mine);
      }
      if (mine) bind(mine);
      setSlots(j.slots ?? []);
      try { localStorage.setItem(SHIELD_CACHE, JSON.stringify({ receiver, vaults: j.shieldAddresses })); } catch {}
      return null;
    } catch { return "Couldn't reach the shield service. Try again."; }
  };
  return { shield, slots, error, warning, acceptNew, retry: () => { setError(null); setAttempt((a) => a + 1); }, act };
}


/** Registers one (chain, asset) shield address with the watcher and
 *  renders nothing. One per registry token asset, so arrivals in any
 *  listed asset keep being swept even while publishing is paused. */
export function ShieldWatch({ chain, asset }: { chain: DepositChain | "sei"; asset: AssetId }) {
  useShieldAddress(chain, asset);
  return null;
}

/** Old EVM escrow shield addresses are vulnerable to the sweep/refund fee
 *  drain (docs/escrow-drain-audit-fix.md) and the fixed escrow is not
 *  deployed yet, so the app must not publish them: no standing, fresh, or
 *  rotated old address is shown, copied, or shared here. Rotating to
 *  another old slot does not help — it carries the same vulnerable code.
 *  The rotation that counts is sharing the new address once fixed
 *  factories are deployed. Stellar has no CREATE2 escrow (operator-swept
 *  account), so it is not paused. The shield hook still registers with
 *  the watcher, so money already sent to an old address keeps being
 *  swept as before; this only stops new payments being directed there. */
export function OldEscrowWarning({ chainName, short }: { chainName: string; short?: boolean }) {
  return (
    <div className="notice rubric" role="alert">
      <p><strong>Shield address paused on {chainName}.</strong> The old shield
      addresses have a flaw that can drain part of a payment before it becomes
      private, so Batin no longer shows or shares them. Do not send to an old
      shield address you saved or shared earlier, and tell anyone who has one
      to stop using it. A fresh or rotated address from the old system has the
      same flaw.{short ? null : <> Use the backup address here, a payment
      request, or your Batin address for now. When fixed shield addresses are
      deployed, share the new address instead — that is the rotation that
      counts.</>}</p>
    </div>
  );
}

/** Optional rotating shield addresses: standing address above is for
 *  long-term senders (payments to it are linkable to each other); a fresh
 *  address per sender/request breaks that link. Expired/rotated addresses
 *  keep forwarding, so money sent to an old one still shields.
 *  EVM chains: paused — every old slot is a vulnerable escrow, so no slot
 *  address is published and no fresh/rotated old address can be made here
 *  until fixed factories are deployed. Stellar is unaffected. */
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
  if (chain !== "stellar") {
    return (
      <details>
        <summary className="tiny">Rotating addresses paused on EVM chains</summary>
        <p className="tiny">
          Fresh and rotated addresses from the old system are old escrows with
          the same drain flaw, so they are not shown here and new ones cannot
          be made in the app. Rotating now would not make you safer. Once fixed
          shield addresses are deployed, rotate by sharing the new address and
          telling old payers to stop using the old one.
        </p>
      </details>
    );
  }
  return (
    <details>
      <summary className="tiny">Rotating addresses (optional, more private)</summary>
      <p className="tiny">
        Payments to one address can be linked. Give a new payer a <strong>fresh address</strong>. Old ones keep working.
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
      amountLabel={st.s === "stuck" ? undefined : `${fmt(st.amount, st.asset)} ${chainAssetSymbol("sei", st.asset)}`}
      stage={st.s === "stuck" ? "error" : st.s === "approval" ? "approval" : st.s === "gas" ? "received" : st.stage === "received" ? "received" : "moving"}
      detail={st.s === "stuck" ? st.message : st.s === "approval" ? "Waiting for the testnet approval service" : st.s === "gas" ? "Getting gas from the testnet sponsor" : st.detail} />);
  }
  (Object.keys(NAME) as DepositChain[]).forEach((chain) => {
    const d = a.chains[chain];
    if (!["detected", "gas", "shielding", "approval", "stuck"].includes(d.status)) return;
    items.push(<DepositTracker key={chain} chainName={NAME[chain]}
      amountLabel={`${fmt(d.amount ?? 0n, d.asset ?? 2, 2)} ${chainAssetSymbol(chain, d.asset ?? 2)}`}
      stage={d.status === "stuck" ? "error" : d.status === "approval" ? "approval" : d.status === "detected" || d.status === "gas" ? "received" : "moving"}
      detail={d.status === "stuck" ? d.message : d.status === "gas" ? "Getting gas from the testnet sponsor" : d.detail ?? "Shielding into your private balance"} />);
  });
  if (!items.length) return null;
  return <section className="notice" aria-label="Deposit in progress">{items}</section>;
}

/** One publishable per-asset shield address row. The address is bound to
 *  this asset on-chain: sending another token to it is not rescuable, and
 *  the label says so. */
function ShieldAssetRow({ chain, asset, say }: { chain: DepositChain; asset: AssetId; say: (m: string) => void }) {
  const { shield, error, warning, acceptNew, retry } = useShieldAddress(chain, asset);
  const sym = chainAssetSymbol(chain, asset);
  return (
    <div>
      <p className="tiny" style={{ margin: 0 }}><strong>{sym} shield address.</strong> Send only {sym} on {NAME[chain]} testnet to this address. Another token sent here can&apos;t be rescued.{asset === 4 ? " cNGN is naira, not dollars." : ""}</p>
      {shield
        ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{shield}</p>
        : error
          ? <><p className="field err" role="alert">{error}</p><button className="btn ghost" type="button" onClick={retry}>Retry</button></>
          : <p className="tiny">Loading your {sym} shield address…</p>}
      {warning ? <p className="field err" role="alert">{warning} <button type="button" className="textbtn" onClick={acceptNew}>I rotated it, use the new address</button></p> : null}
      {shield ? <div style={{ textAlign: "center" }}><RequestQr url={shield} alt={`QR code for your ${NAME[chain]} ${sym} shield address`} /></div> : null}
      {shield ? <ShareCopy value={shield} toast={say} label={`Copy ${NAME[chain]} ${sym} shield address`} /> : null}
    </div>
  );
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
  const shieldHook = useShieldAddress(chain, chainAssets(chain).find((x) => x.token)?.asset ?? 2);
  const { shield, error: shieldError, warning: shieldWarning, acceptNew: acceptShield, retry: retryShield } = shieldHook;
  // Per-asset shield addresses: publishable only where a fixed per-asset
  // factory is in the registry. Everywhere else the old escrow stays
  // paused and unpublished; the watcher still registers per asset.
  const tokenAssets = chainAssets(chain).filter((x) => x.token && !x.hidden);
  const publishable = chain === "stellar" ? [] : tokenAssets.filter((x) => shieldPublishable(chain, x.asset));
  const paused = chain !== "stellar" && publishable.length < tokenAssets.length;
  const oldEscrow = paused;
  const hasShield = true;
  const native = d.publicNative === null ? null
    : chain === "stellar" ? fmtStellar(d.publicNative)
    : (Number(d.publicNative) / 1e18).toFixed(6).replace(/0+$/, "").replace(/\.$/, ".0");
  const pubOf = (asset: AssetId) => d.publicByAsset?.[asset] ?? (asset === 2 ? d.publicUsdc : null);
  const pubLine = tokenAssets
    .map((x) => ({ x, v: pubOf(x.asset) }))
    .filter(({ v }) => v !== null && v > 0n)
    .map(({ x, v }) => `${fmt(v!, x.asset, 2)} ${x.symbol}`)
    .join(" · ");
  const actSym = chainAssetSymbol(chain, d.asset ?? 2);
  return (
    <section className="fund" aria-label={oldEscrow ? `Backup address on ${name}, shield address paused` : hasShield ? `Shield address on ${name}` : `Deposit address on ${name}`}>
      {tokenAssets.map((x) => <ShieldWatch key={x.asset} chain={chain} asset={x.asset} />)}
      <div className="h-sec">
        <h3>{compact ? `${name}` : oldEscrow ? `Your backup address on ${name}` : `Your shield address on ${name}`}</h3>
        {pubLine
          ? <span className="tiny">{pubLine} on your backup address{minimal ? ". See Settings" : ""}</span>
          : null}
      </div>
      {publishable.map((x) => <ShieldAssetRow key={x.asset} chain={chain} asset={x.asset} say={say} />)}
      {oldEscrow ? (
        <>
          <OldEscrowWarning chainName={name} short={compact} />
          <p className="muted" style={{ margin: 0 }}>
            For now, send {tokenList(chain)} on {name} testnet to your backup
            address below, with Batin open. It stays public until Batin moves
            it into your private balance.
            {compact ? null : <> Another network or token won&apos;t arrive. Same address as Sei on another network, so check the network first.</>}
          </p>
          {address
            ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{address}</p>
            : <p className="tiny">Unlock the wallet to see your backup address.</p>}
          {address ? <div style={{ textAlign: "center" }}><RequestQr url={address} alt={`QR code for your ${name} backup address`} /></div> : null}
          {address ? <ShareCopy value={address} toast={say} label={`Copy ${name} backup address`} /> : null}
          {minimal ? null : <ShieldRotation chain={chain} say={say} hook={shieldHook} />}
        </>
      ) : chain === "stellar" ? (
        <>
          <p className="muted" style={{ margin: 0 }}>
            Send {tokenList(chain)} on {name} testnet. It turns private by itself.
            {compact ? null : <> 0.5 USDC or more. Another network or token won&apos;t arrive.</>}
          </p>
          {shield
            ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{shield}</p>
            : shieldError
              ? <><p className="field err" role="alert">{shieldError}</p><button className="btn ghost" type="button" onClick={retryShield}>Retry</button></>
              : <p className="tiny">Loading your shield address…</p>}
          {shieldWarning ? <p className="field err" role="alert">{shieldWarning} <button type="button" className="textbtn" onClick={acceptShield}>I rotated it, use the new address</button></p> : null}
          {shield ? <div style={{ textAlign: "center" }}><RequestQr url={shield} alt={`QR code for your ${name} shield address`} /></div> : null}
          {shield ? <ShareCopy value={shield} toast={say} label={`Copy ${name} address`} /> : null}
          {minimal ? null : <ShieldRotation chain={chain} say={say} hook={shieldHook} />}
          {minimal ? null : <details>
            <summary className="tiny">How it works, and a backup address</summary>
            <p className="tiny"><strong>Backup address.</strong> Only if the main one fails. Batin must be open.</p>
            {address
              ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{address}</p>
              : <p className="tiny">Unlock the wallet to see your deposit address.</p>}
            {address ? <ShareCopy value={address} toast={say} label={`Copy ${name} backup address`} /> : null}
            <p className="tiny">Your own Stellar account with its USDC trustline. Money here stays public until Batin moves it with the app open.</p>
          </details>}
        </>
      ) : null}
      {d.publicUsdc !== null && (!minimal || pubLine) ? (
        <p className="tiny">
          Public balance: {tokenAssets.map((x) => `${fmt(pubOf(x.asset) ?? 0n, x.asset, 2)} ${x.symbol}`).join(" · ")}
          {native !== null ? <> · {native} {d.nativeSym}</> : null}
          {chain === "stellar" && d.ready ? " · account + USDC trustline ready" : ""}
          . Public means not private yet.
        </p>
      ) : null}
      {["detected", "gas", "shielding", "approval", "private", "stuck", "paused"].includes(d.status) ? (
        <DepositTracker chainName={name}
          amountLabel={`${fmt(d.amount ?? 0n, d.asset ?? 2, 2)} ${actSym}`}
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
        <div className="notice ok" role="status"><p><strong>{fmt(d.amount ?? 0n, d.asset ?? 2, 2)} {actSym} is now private on {name}.</strong></p></div>
      ) : null}
      {d.status === "small" ? <p className="tiny">It moves in once there is enough {actSym}. It isn&apos;t lost.</p> : null}
      {d.status === "stuck" ? (
        <div className="notice rubric" role="alert">
          <p><strong>{d.message ?? "Auto-shield didn't finish."}</strong></p>
          <div className="row"><button className="btn ghost" onClick={() => a.retryChain(chain)}>Try again</button></div>
        </div>
      ) : null}
      {d.status === "paused" ? (
        <div className="notice" role="status">
          <p><strong>{fmt(d.amount ?? 0n, d.asset ?? 2, 2)} {actSym} refunded here.</strong></p>
          <div className="row"><button className="btn ghost" onClick={() => a.retryChain(chain)}>Shield it now</button></div>
        </div>
      ) : null}
      {d.status === "off" ? <p className="tiny">Automatic deposits are off (Settings). Shield manually below.</p> : null}
      {d.status === "unavailable" ? <p className="tiny">{name} deposits aren&apos;t available right now.</p> : null}
      {chain === "stellar" ? <p className="tiny">XLM is gas only here and stays public.</p> : null}
    </section>
  );
}
