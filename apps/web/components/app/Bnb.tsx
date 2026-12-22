"use client";
// Private BNB balance UI (testnet, MockUSDC). Mirrors the Base card/add
// form: same seed, separate pool. MockUSDC has no value — there is no
// canonical USDC on BNB testnet and Bnb is not a CCTP domain.
import { useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AmountField, AssetSeg, short, haptic, Success } from "./ui";
import {
  fmt, parseAmount, explain,
  depositBnb, connectInjectedBnb, publicBnbBalances,
} from "@/lib/wallet/engine";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import { bnbTxUrl } from "@/lib/config";
import { chainAssets, chainAsset, type AssetId } from "@/lib/config";
import { extraBalances, unlistedSymbol, unlistedNote } from "@/lib/wallet/asset-rows";
import type { GoChain } from "./Screens";
import { DepositCard } from "./Deposit";

export function BNBBalanceCard({ goChain }: { goChain: GoChain }) {
  const w = useWallet();
  const bal = w.bnbState?.balances["2"] ?? 0n;
  return (
    <section className="balance" aria-label="Private BNB balance" style={{ display: "grid", gap: 8 }}>
      <div className="vault-head">
        <p className="label">Private BNB balance</p>
        <button type="button" className="textbtn" onClick={() => w.syncBnb()} disabled={w.bnbSyncing}>
          {w.bnbSyncing ? "Syncing…" : "Sync"}
        </button>
      </div>
      <div className="row">
        <span className="amt">{w.conceal ? <span className="concealed" aria-label="hidden" /> : w.bnbState ? fmt(bal, 2) : "…"}</span>
        <span className="sym">MockUSDC</span>
      </div>
      {chainAssets("bnb").filter((a) => a.asset !== 2).map((a) => (w.bnbState?.balances[String(a.asset)] ?? 0n) > 0n
        ? <p className="tiny" key={a.asset}>Plus {w.conceal ? "•••" : fmt(w.bnbState!.balances[String(a.asset)] ?? 0n, a.asset)} {a.symbol} private{a.asset === 4 ? " · naira, not in your dollar total" : ""}. </p> : null)}
      {extraBalances(w.bnbState?.balances, chainAssets("bnb").map((a) => a.asset)).map((x) => (
        <p className="tiny" key={x.asset}>Plus {w.conceal ? "•••" : x.asset >= 1 && x.asset <= 4 ? fmt(x.amount, x.asset as AssetId) : x.amount.toString()} {unlistedSymbol(x.asset)} private · {unlistedNote(x.asset).toLowerCase()}. </p>
      ))}
      <p className="tiny">
        {w.bnbSyncError
          ? "Couldn't read the BNB pool just now. Your money is safe. Tap Sync to retry."
          : "On BNB Smart Chain testnet, same wallet. MockUSDC is test money with no value. Links claimed privately on BNB land here; you can also send from here or shield MockUSDC in. The pool is small, so this hides you among few people for now."}
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "bnb"); }}>Send</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "bnb"); }}>Add MockUSDC</button>
        <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("withdraw", "bnb"); }}>Withdraw</button>
      </div>
    </section>
  );
}

export function BNBAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [asset, setAsset] = useState<AssetId>(2);
  const reg = chainAsset("bnb", asset) ?? chainAssets("bnb")[0];
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ bnb: bigint; usdc: bigint; byAsset: Record<number, bigint> } | null>(null);
  const [done, setDone] = useState<{ id: bigint; hash: string; from: Hex } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;

  const connect = async () => {
    setErr(null);
    try {
      const f = await connectInjectedBnb();
      if (f.kind !== "injected") return;
      setConnected(f.address);
      if (w.bnbWallet) setPub(await publicBnbBalances(w.bnbWallet.client, f.address).catch(() => null));
    } catch (e) { setErr(explain(e).message); }
  };

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, reg.asset); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(reg.asset, v);
    if (over) return setErr(over);
    if (!w.bnbWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your BNB wallet" }, { id: "sync", label: "Read the BNB pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: "Mint/allow MockUSDC (free testnet mint)" }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your BNB balance" },
    ];
    const r = await op.run(defs, (rep) => depositBnb(w.bnbWallet!, v, rep, undefined, reg.asset));
    if (r) {
      await w.log({ kind: "deposit", asset: reg.asset, amount: v.toString(), hash: r.hash, note: "private BNB balance", chain: "bnb" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: reg.asset, amount: v.toString(), hash: r.approvedHash, note: "private BNB balance", chain: "bnb" });
      w.refreshBnb();
      setDone({ id: r.id, hash: r.hash, from: r.from });
      if (w.bnbWallet) setPub(await publicBnbBalances(w.bnbWallet.client, r.from).catch(() => null));
    }
  };

  if (op.steps) return (
    <>
    <Top title="Add funds" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
    <div className="app-col"><div className="screen">
      <h2>{done ? "In your private BNB balance" : op.error ? "Deposit stopped" : "Shielding on BNB"}</h2>
      {op.view}
      {done ? (
        <div className="result">
          <Success />
          <p className="big">{amount} {reg.symbol} is now private on BNB.</p>
          <p className="muted">MockUSDC has no value. This is testnet practice money. The deposit itself is public: anyone can see that {short(done.from)} put {amount} MockUSDC into the BNB pool. What you do with it from here is not, though the pool is small for now. <a href={bnbTxUrl(done.hash)}>View the deposit</a>.</p>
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
      <DepositCard chain="bnb" say={() => {}} />
      <p className="intro">Shield MockUSDC on BNB testnet into your private BNB balance. MockUSDC is a free public mint with no value. There is no real USDC on BNB testnet yet. The deposit itself is public on BNB; everything afterwards is private, in a pool that is still small.</p>
      <div className="field">
        <span className="lab">Or from a wallet app (optional)</span>
        {connected ? <p className="help">Connected: <span className="mono">{short(connected)}</span> on BNB testnet. Refunds, if ever needed, go back to this account.</p> : (
          <>
            <p className="help">{hasInjected
              ? "Uses the wallet built into this browser (for example MetaMask). It switches to BNB testnet; you approve the deposit there and pay the tBNB gas yourself. The sponsor only pays for private sends and claims. Short on MockUSDC? It mints the difference free."
              : "No wallet app on this page. You don't need one. Send MockUSDC to your deposit address above and it shields by itself."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available tBNB (gas)</dt><dd>{fmt(pub.bnb, 1, 6)}</dd>{chainAssets("bnb").filter((a) => a.token).map((a) => <span key={a.asset} style={{ display: "contents" }}><dt>Available {a.symbol}</dt><dd>{fmt(pub.byAsset[a.asset] ?? 0n, a.asset)}</dd></span>)}</dl> : null}
      <AssetSeg value={reg.asset} assets={chainAssets("bnb")} onChange={(a) => { setAsset(a); setAmount(""); setErr(null); }} />
      <AmountField asset={reg.asset} value={amount} onChange={setAmount} max={pub?.byAsset[reg.asset]}
        help={<>MockUSDC on BNB testnet only. Not Sei or Base USDC, and it has no value. {CAP_TEXT[reg.asset] ? <>Testnet limit: {CAP_TEXT[reg.asset]!.deposit} per deposit. </> : null} You need a little BNB testnet tBNB for gas.</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} {reg.symbol} on BNB</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}
