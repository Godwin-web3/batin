"use client";
// Private Robinhood balance UI (Robinhood Chain testnet, MockUSDG).
// Instant shield, no ASP. MockUSDG is test money, never in totals.
import { useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AmountField, AssetSeg, short, Success } from "./ui";
import { fmt, parseAmount, explain, depositRobinhood, connectInjectedRobinhood, publicRobinhoodBalances } from "@/lib/wallet/engine";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import { robinhoodTxUrl, chainAssets, chainAsset, type AssetId } from "@/lib/config";
import { DepositCard } from "./Deposit";

export function RobinhoodAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [asset, setAsset] = useState<AssetId>(3);
  const reg = chainAsset("robinhood", asset) ?? chainAssets("robinhood")[0];
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ eth: bigint; mockUsdg: bigint; byAsset: Record<number, bigint> } | null>(null);
  const [done, setDone] = useState<{ id: bigint; hash: string; from: Hex } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;

  const connect = async () => {
    setErr(null);
    try {
      const f = await connectInjectedRobinhood();
      if (f.kind !== "injected") return;
      setConnected(f.address);
      if (w.robinhoodWallet) setPub(await publicRobinhoodBalances(w.robinhoodWallet.client, f.address).catch(() => null));
    } catch (e) { setErr(explain(e).message); }
  };

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, reg.asset); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(reg.asset, v);
    if (over) return setErr(over);
    if (!w.robinhoodWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your Robinhood wallet" }, { id: "sync", label: "Read the Robinhood pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: "Allow the pool to take MockUSDG" }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Instant shield — no approval wait" }, { id: "final", label: "Update your Robinhood balance" },
    ];
    const r = await op.run(defs, (rep) => depositRobinhood(w.robinhoodWallet!, v, rep, undefined, reg.asset));
    if (r) {
      await w.log({ kind: "deposit", asset: reg.asset, amount: v.toString(), hash: r.hash, note: "private Robinhood balance", chain: "robinhood" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: reg.asset, amount: v.toString(), hash: r.approvedHash, note: "private Robinhood balance", chain: "robinhood" });
      w.refreshRobinhood();
      setDone({ id: r.id, hash: r.hash, from: r.from });
      if (w.robinhoodWallet) setPub(await publicRobinhoodBalances(w.robinhoodWallet.client, r.from).catch(() => null));
    }
  };

  if (op.steps) return (
    <>
    <Top title="Add funds" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
    <div className="app-col"><div className="screen">
      <h2>{done ? "In your private Robinhood balance" : op.error ? "Deposit stopped" : "Shielding on Robinhood"}</h2>
      {op.view}
      {done ? (
        <div className="result">
          <Success />
          <p className="big">{amount} {reg.symbol} is now private on Robinhood.</p>
          <p className="muted">The deposit itself is public: anyone can see that {short(done.from)} put {amount} MockUSDG into the Robinhood pool. What you do with it from here is not, though the pool is small for now. <a href={robinhoodTxUrl(done.hash)}>View the deposit</a>.</p>
          <button className="btn block" onClick={back}>Done</button>
        </div>
      ) : op.error && !op.running ? <button className="btn block" onClick={() => op.reset()}>Back to the form</button> : null}
    </div></div>
    </>
  );

  return (
    <>
    <Top title="Add funds" onBack={back} />
    <div className="app-col"><div className="screen">
      {header}
      <DepositCard chain="robinhood" say={() => {}} />
      <p className="intro">Shield MockUSDG on Robinhood Chain testnet into your private Robinhood balance. MockUSDG is test money with no value. The deposit itself is public on Robinhood. Everything you do with it afterwards is private, in a pool that is still small.</p>
      <div className="field">
        <span className="lab">Or from a wallet app (optional)</span>
        {connected ? <p className="help">Connected: <span className="mono">{short(connected)}</span> on Robinhood Chain testnet. Refunds, if ever needed, go back to this account.</p> : (
          <>
            <p className="help">{hasInjected
              ? "Uses the wallet built into this browser (for example MetaMask). It switches to Robinhood Chain testnet; you approve the deposit there and pay the testnet ETH gas yourself. The sponsor only pays for private sends and claims."
              : "No wallet app on this page. You don't need one. Send MockUSDG to your deposit address above and it shields by itself."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available ETH (gas)</dt><dd>{fmt(pub.eth, 1, 6)}</dd>{chainAssets("robinhood").filter((a) => a.token).map((a) => <span key={a.asset} style={{ display: "contents" }}><dt>Available {a.symbol}</dt><dd>{fmt(pub.byAsset[a.asset] ?? 0n, a.asset)}</dd></span>)}</dl> : null}
      <AssetSeg value={reg.asset} assets={chainAssets("robinhood")} onChange={(a) => { setAsset(a); setAmount(""); setErr(null); }} />
      <AmountField asset={reg.asset} value={amount} onChange={setAmount} max={pub?.byAsset[reg.asset]}
        help={<>MockUSDG on Robinhood Chain testnet only. Not USDC, not real USDG. {CAP_TEXT[reg.asset] ? <>Testnet limit: {CAP_TEXT[reg.asset]!.deposit} per deposit. </> : null} You need a little Robinhood testnet ETH for gas from the Robinhood faucet; MockUSDG is minted free if your balance is short.</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} {reg.symbol} on Robinhood</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}
