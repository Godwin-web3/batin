"use client";
// Shared deposit-address card (Phase 2): every chain shows its seed-derived
// deposit address, the PUBLIC balance sitting on it, and what auto-shield
// is doing. Public money is never presented as private; it is always
// findable here until it shields.
import { useWallet } from "./WalletProvider";
import { useAuto, type DepositChain } from "./AutoShield";
import { ShareCopy } from "./ui";
import { fmt } from "@/lib/wallet/engine";
import { fmtStellar } from "@/lib/wallet/stellar-adapter";

const NAME: Record<DepositChain, string> = { base: "Base", elysium: "Elysium", stellar: "Stellar" };
const TOKEN: Record<DepositChain, string> = { base: "USDC", elysium: "MockUSDC (test, no value)", stellar: "USDC" };

export function DepositCard({ chain, say, compact }: {
  chain: DepositChain; say: (m: string) => void; compact?: boolean;
}) {
  const w = useWallet();
  const a = useAuto();
  const d = a.chains[chain];
  const address = d.address ?? (chain !== "stellar" ? w.entry?.address ?? null : null);
  const name = NAME[chain];
  const native = d.publicNative === null ? null
    : chain === "stellar" ? fmtStellar(d.publicNative)
    : (Number(d.publicNative) / 1e18).toFixed(6).replace(/0+$/, "").replace(/\.$/, ".0");
  return (
    <section className="fund" aria-label={`Deposit address on ${name}`}>
      <div className="h-sec">
        <h3>{compact ? `Your ${name} deposit address` : `Add money · ${name}`}</h3>
        {d.publicUsdc !== null && d.publicUsdc > 0n
          ? <span className="tiny">public on it: {fmt(d.publicUsdc, 2, 2)} {chain === "elysium" ? "MockUSDC" : "USDC"}</span>
          : null}
      </div>
      {!compact ? (
        <p className="muted" style={{ margin: 0 }}>
          Send {TOKEN[chain]} on {name} testnet to this address
          {a.enabled ? ". It moves into your private balance by itself." : ", then shield it below."}
          {" "}Until it shields it is public — anyone can see it arrived.
          {chain !== "stellar" ? " Same address as Sei, different network — check the network before sending." : ""}
        </p>
      ) : null}
      {address
        ? <p className="addr evm" style={{ wordBreak: "break-all" }}>{address}</p>
        : <p className="tiny">{chain === "stellar" ? "Setting up your Stellar deposit account…" : "Unlock the wallet to see your deposit address."}</p>}
      {address ? <ShareCopy value={address} toast={say} label={`Copy ${name} deposit address`} /> : null}
      {d.publicUsdc !== null ? (
        <p className="tiny">
          Public balance: {fmt(d.publicUsdc, 2, 2)} {chain === "elysium" ? "MockUSDC" : "USDC"}
          {native !== null ? <> · {native} {d.nativeSym}</> : null}
          {chain === "stellar" && d.ready ? " · account + USDC trustline ready" : ""}
          . Public means not private yet.
        </p>
      ) : null}
      {d.status === "detected" ? <p className="tiny" role="status">{fmt(d.amount ?? 0n, 2, 2)} {chain === "elysium" ? "MockUSDC" : "USDC"} detected. Shielding starts in a moment — keep Batin open.</p> : null}
      {d.status === "gas" ? <p className="tiny" role="status">{fmt(d.amount ?? 0n, 2, 2)} USDC arrived. The address has no {d.nativeSym} for gas, so Batin asked the testnet gas sponsor.</p> : null}
      {d.status === "shielding" ? <p className="tiny" role="status">Shielding {fmt(d.amount ?? 0n, 2, 2)} {chain === "elysium" ? "MockUSDC" : "USDC"} into your private {name} balance… keep Batin open.</p> : null}
      {d.status === "private" ? (
        <div className="notice ok" role="status"><p><strong>{fmt(d.amount ?? 0n, 2, 2)} {chain === "elysium" ? "MockUSDC" : "USDC"} is now private on {name}.</strong> The deposit itself was public; what you do with it from here isn&apos;t.</p></div>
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
          <p><strong>{fmt(d.amount ?? 0n, 2, 2)} {chain === "elysium" ? "MockUSDC" : "USDC"} refunded here. Auto-shield is paused for this amount</strong> so it doesn&apos;t loop back in.</p>
          <div className="row"><button className="btn ghost" onClick={() => a.retryChain(chain)}>Shield it now</button></div>
        </div>
      ) : null}
      {d.status === "off" ? <p className="tiny">Automatic deposits are off (Settings). Shield manually below.</p> : null}
      {d.status === "unavailable" ? <p className="tiny">{name} deposits aren&apos;t available in this build right now. Nothing sent here is private until it shields.</p> : null}
      {chain === "stellar" ? <p className="tiny">XLM on this address stays public and is never auto-shielded — the account needs its reserve. Shield XLM manually in Add if you want it private.</p> : null}
    </section>
  );
}
