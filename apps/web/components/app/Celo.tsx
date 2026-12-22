"use client";
// Private Celo balance UI (Celo Sepolia, real testnet USDC). Mirrors the
// Base card/add form: same seed, separate pool, counted in the unified
// total like Base. Deposit shields public USDC in — no mint.
import { useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AmountField, AssetSeg, short, haptic, Success } from "./ui";
import {
  fmt, parseAmount, explain,
  depositCelo, connectInjectedCelo, publicCeloBalances,
} from "@/lib/wallet/engine";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import { celoTxUrl } from "@/lib/config";
import { chainAssets, chainAsset, type AssetId } from "@/lib/config";
import { extraBalances, unlistedSymbol, unlistedNote } from "@/lib/wallet/asset-rows";
import type { GoChain } from "./Screens";
import { DepositCard } from "./Deposit";

export function CeloBalanceCard({ goChain }: { goChain: GoChain }) {
  const w = useWallet();
  const bal = w.celoState?.balances["2"] ?? 0n;
  return (
    <section className="balance" aria-label="Private Celo balance" style={{ display: "grid", gap: 8 }}>
      <div className="vault-head">
        <p className="label">Private Celo balance</p>
        <button type="button" className="textbtn" onClick={() => w.syncCelo()} disabled={w.celoSyncing}>
          {w.celoSyncing ? "Syncing…" : "Sync"}
        </button>
      </div>
      <div className="row">
        <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : w.celoState ? fmt(bal, 2) : "…"}</span>
        <span className="sym">USDC</span>
      </div>
      {chainAssets("celo").filter((a) => a.asset !== 2).map((a) => (w.celoState?.balances[String(a.asset)] ?? 0n) > 0n
        ? <p className="tiny" key={a.asset}>Plus {w.conceal ? "•••" : fmt(w.celoState!.balances[String(a.asset)] ?? 0n, a.asset)} {a.symbol} private{a.asset === 4 ? " · naira, not in your dollar total" : ""}. </p> : null)}
      {extraBalances(w.celoState?.balances, chainAssets("celo").map((a) => a.asset)).map((x) => (
        <p className="tiny" key={x.asset}>Plus {w.conceal ? "•••" : x.asset >= 1 && x.asset <= 4 ? fmt(x.amount, x.asset as AssetId) : x.amount.toString()} {unlistedSymbol(x.asset)} private · {unlistedNote(x.asset).toLowerCase()}. </p>
      ))}
      <p className="tiny">
        {w.celoSyncError
          ? "Couldn't read the Celo pool just now. Your money is safe. Tap Sync to retry."
          : "On Celo Sepolia, same wallet. Links claimed privately on Celo land here; you can also send from here or shield USDC in. The pool is small, so this hides you among few people for now."}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "celo"); }}>Send</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "celo"); }}>Add USDC</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("withdraw", "celo"); }}>Withdraw</button>
      </div>
    </section>
  );
}

export function CeloAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [asset, setAsset] = useState<AssetId>(2);
  const reg = chainAsset("celo", asset) ?? chainAssets("celo")[0];
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ celo: bigint; usdc: bigint; byAsset: Record<number, bigint> } | null>(null);
  const [done, setDone] = useState<{ id: bigint; hash: string; from: Hex } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;

  const connect = async () => {
    setErr(null);
    try {
      const f = await connectInjectedCelo();
      if (f.kind !== "injected") return;
      setConnected(f.address);
      if (w.celoWallet) setPub(await publicCeloBalances(w.celoWallet.client, f.address).catch(() => null));
    } catch (e) { setErr(explain(e).message); }
  };

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, reg.asset); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(reg.asset, v);
    if (over) return setErr(over);
    if (!w.celoWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your Celo wallet" }, { id: "sync", label: "Read the Celo pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: "Allow the pool to take USDC" }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your Celo balance" },
    ];
    const r = await op.run(defs, (rep) => depositCelo(w.celoWallet!, v, rep, undefined, reg.asset));
    if (r) {
      await w.log({ kind: "deposit", asset: reg.asset, amount: v.toString(), hash: r.hash, note: "private Celo balance", chain: "celo" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: reg.asset, amount: v.toString(), hash: r.approvedHash, note: "private Celo balance", chain: "celo" });
      w.refreshCelo();
      setDone({ id: r.id, hash: r.hash, from: r.from });
      if (w.celoWallet) setPub(await publicCeloBalances(w.celoWallet.client, r.from).catch(() => null));
    }
  };

  if (op.steps) return (
    <>
    <Top title="Add funds" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
    <div className="app-col"><div className="screen">
      <h2>{done ? "In your private Celo balance" : op.error ? "Deposit stopped" : "Shielding on Celo"}</h2>
      {op.view}
      {done ? (
        <div className="result">
          <Success />
          <p className="big">{amount} {reg.symbol} is now private on Celo.</p>
          <p className="muted">The deposit itself is public: anyone can see that {short(done.from)} put {amount} USDC into the Celo pool. What you do with it from here is not, though the pool is small for now. <a href={celoTxUrl(done.hash)}>View the deposit</a>.</p>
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
      <DepositCard chain="celo" say={() => {}} />
      <p className="intro">Shield public USDC on Celo Sepolia into your private Celo balance. The deposit itself is public on Celo. Everything you do with it afterwards is private, in a pool that is still small.</p>
      <div className="field">
        <span className="lab">Or from a wallet app (optional)</span>
        {connected ? <p className="help">Connected: <span className="mono">{short(connected)}</span> on Celo Sepolia. Refunds, if ever needed, go back to this account.</p> : (
          <>
            <p className="help">{hasInjected
              ? "Uses the wallet built into this browser (for example MetaMask). It switches to Celo Sepolia; you approve the deposit there and pay the CELO gas yourself. The sponsor only pays for private sends and claims."
              : "No wallet app on this page. You don't need one. Send USDC to your deposit address above and it shields by itself."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available CELO (gas)</dt><dd>{fmt(pub.celo, 1, 6)}</dd>{chainAssets("celo").filter((a) => a.token).map((a) => <span key={a.asset} style={{ display: "contents" }}><dt>Available {a.symbol}</dt><dd>{fmt(pub.byAsset[a.asset] ?? 0n, a.asset)}</dd></span>)}</dl> : null}
      <AssetSeg value={reg.asset} assets={chainAssets("celo")} onChange={(a) => { setAsset(a); setAmount(""); setErr(null); }} />
      <AmountField asset={reg.asset} value={amount} onChange={setAmount} max={pub?.byAsset[reg.asset]}
        help={<>USDC on Celo Sepolia only. Not Sei or Base USDC. {CAP_TEXT[reg.asset] ? <>Testnet limit: {CAP_TEXT[reg.asset]!.deposit} per deposit. </> : null} You need a little Celo Sepolia CELO for gas; testnet USDC comes from Circle&apos;s faucet (Celo Sepolia).</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} {reg.symbol} on Celo</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}
