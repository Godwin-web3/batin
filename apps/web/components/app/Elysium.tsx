"use client";
// Private Elysium balance UI (testnet, MockUSDC). Mirrors the Base card/add
// form: same seed, separate pool. MockUSDC has no value — there is no
// canonical USDC on Elysium testnet and Elysium is not a CCTP domain.
import { useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AmountField, short, haptic, Success } from "./ui";
import {
  fmt, parseAmount, maxSpendable, explain, withdrawElysium,
  depositElysium, connectInjectedElysium, publicElysiumBalances,
} from "@/lib/wallet/engine";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import { elysiumTxUrl } from "@/lib/config";
import type { GoChain } from "./Screens";
import { DepositCard } from "./Deposit";

export function ElysiumBalanceCard({ goChain }: { goChain: GoChain }) {
  const w = useWallet();
  const bal = w.elysiumState?.balances["2"] ?? 0n;
  return (
    <section className="balance" aria-label="Private Elysium balance" style={{ display: "grid", gap: 8 }}>
      <div className="vault-head">
        <p className="label">Private Elysium balance</p>
        <button type="button" className="textbtn" onClick={() => w.syncElysium()} disabled={w.elysiumSyncing}>
          {w.elysiumSyncing ? "Syncing…" : "Sync"}
        </button>
      </div>
      <div className="row">
        <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : w.elysiumState ? fmt(bal, 2) : "…"}</span>
        <span className="sym">MockUSDC</span>
      </div>
      <p className="tiny">
        {w.elysiumSyncError
          ? "Couldn't read the Elysium pool just now. Your money is safe — tap Sync to retry."
          : "On Elysium testnet, same wallet. MockUSDC only — test money with no value. The pool is small, so this hides you among few people for now."}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "elysium"); }}>Add</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "elysium"); }}>Send</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("withdraw", "elysium"); }}>Withdraw</button>
      </div>
    </section>
  );
}

/** Shield MockUSDC into the private Elysium balance, from a browser wallet. */
export function ElysiumAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ hype: bigint; usdc: bigint } | null>(null);
  const [done, setDone] = useState<{ id: bigint; hash: string; from: Hex } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;

  const connect = async () => {
    setErr(null);
    try {
      const f = await connectInjectedElysium();
      if (f.kind !== "injected") return;
      setConnected(f.address);
      if (w.elysiumWallet) setPub(await publicElysiumBalances(w.elysiumWallet.client, f.address).catch(() => null));
    } catch (e) { setErr(explain(e).message); }
  };

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(2, v);
    if (over) return setErr(over);
    if (!w.elysiumWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your Elysium wallet" }, { id: "sync", label: "Read the Elysium pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: "Mint/allow MockUSDC (free testnet mint)" }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your Elysium balance" },
    ];
    const r = await op.run(defs, (rep) => depositElysium(w.elysiumWallet!, v, rep));
    if (r) {
      await w.log({ kind: "deposit", asset: 2, amount: v.toString(), hash: r.hash, note: "private Elysium balance", chain: "elysium" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: 2, amount: v.toString(), hash: r.approvedHash, note: "private Elysium balance", chain: "elysium" });
      w.refreshElysium();
      setDone({ id: r.id, hash: r.hash, from: r.from });
      if (w.elysiumWallet) setPub(await publicElysiumBalances(w.elysiumWallet.client, r.from).catch(() => null));
    }
  };

  if (op.steps) return (
    <>
    <Top title="Add money" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
    <div className="app-col"><div className="screen">
      <h2>{done ? "In your private Elysium balance" : op.error ? "Deposit stopped" : "Shielding on Elysium"}</h2>
      {op.view}
      {done ? (
        <div className="result">
          <Success />
          <p className="big">{amount} MockUSDC is now private on Elysium.</p>
          <p className="muted">MockUSDC has no value — this is testnet practice money. The deposit itself is public: anyone can see that {short(done.from)} put {amount} MockUSDC into the Elysium pool. What you do with it from here is not, though the pool is small for now. <a href={elysiumTxUrl(done.hash)}>View the deposit</a>.</p>
          <button className="btn block" onClick={back}>Done</button>
        </div>
      ) : op.error && !op.running ? <button className="btn block" onClick={() => op.reset()}>Back to the form</button> : null}
    </div></div>
    </>
  );

  return (
    <>
    <Top title="Add money" onBack={back} />
    <div className="app-col"><div className="screen">
      {header}
      <div className="flow-head"><h2>Add money on Elysium</h2><p className="intro">Send MockUSDC to your own Elysium address and it shields itself. MockUSDC is test money with no value; the arrival is public, everything after shielding is private.</p></div>
      <div className="field"><span className="step-label"><span className="step-n" aria-hidden="true">1</span>Send to your Elysium deposit address</span></div>
      <DepositCard chain="elysium" say={() => {}} />
      <p className="intro">Shield MockUSDC on Elysium testnet into your private Elysium balance. MockUSDC is a free public mint with no value — there is no real USDC on Elysium testnet yet. The deposit itself is public on Elysium; everything afterwards is private, in a pool that is still small.</p>
      <div className="field">
        <span className="lab">Or from a wallet app (optional)</span>
        {connected ? <p className="help">Connected: <span className="mono">{short(connected)}</span> on Elysium testnet. Refunds, if ever needed, go back to this account.</p> : (
          <>
            <p className="help">{hasInjected
              ? "Uses the wallet built into this browser (for example MetaMask). It switches to Elysium testnet; you approve the deposit there and pay the HYPE gas yourself — the sponsor only pays for private sends and claims. Short on MockUSDC? It mints the difference free."
              : "No wallet app on this page — you don't need one. Send MockUSDC to your deposit address above and it shields by itself."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available HYPE (gas)</dt><dd>{fmt(pub.hype, 1, 6)}</dd><dt>Available MockUSDC</dt><dd>{fmt(pub.usdc, 2)}</dd></dl> : null}
      <AmountField asset={2} value={amount} onChange={setAmount}
        help={<>MockUSDC on Elysium testnet only — not Sei or Base USDC, and it has no value. Testnet limit: {CAP_TEXT[2].deposit} per deposit. You need a little Elysium testnet HYPE for gas.</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} MockUSDC on Elysium</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}
