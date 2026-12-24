"use client";
import { useEffect, useState } from "react";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, AssetSeg, AmountField, useToast, short, Success } from "../ui";
import { FundingCard } from "../Funding";
import { useAuto } from "../AutoShield";
import { DepositCard } from "../Deposit";
import { fmt, parseAmount, deposit, refund, connectInjected, publicBalances, explain, depositBase, connectInjectedBase, publicBaseBalances, type Funder } from "@/lib/wallet/engine";
import { ASSETS, txUrl, baseTxUrl, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, chainAssets, chainAsset, type AssetId } from "@/lib/config";
import { StellarAddForm } from "../Stellar";
import { ElysiumAddForm } from "../Elysium";
import { BNBAddForm } from "../Bnb";
import { CeloAddForm } from "../Celo";
import { RobinhoodAddForm } from "../Robinhood";
import { ChainSeg } from "./shared";
import type { View, ChainChoice } from "./shared";
import { Send } from "./Send";

// ------------------------------------------------------------------ add funds (deposit)
/** Shield public Base Sepolia USDC into the private Base balance, from a browser wallet. */
export function BaseAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [asset, setAsset] = useState<AssetId>(2);
  const reg = chainAsset("base", asset) ?? chainAssets("base")[0];
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ eth: bigint; usdc: bigint; byAsset: Record<number, bigint> } | null>(null);
  const [done, setDone] = useState<{ id: bigint; hash: string; from: Hex } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;

  const connect = async () => {
    setErr(null);
    try {
      const f = await connectInjectedBase();
      if (f.kind !== "injected") return;
      setConnected(f.address);
      if (w.baseWallet) setPub(await publicBaseBalances(w.baseWallet.client, f.address).catch(() => null));
    } catch (e) { setErr(explain(e).message); }
  };

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, reg.asset); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(reg.asset, v);
    if (over) return setErr(over);
    if (!w.baseWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your Base wallet" }, { id: "sync", label: "Read the Base pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: `Allow the pool to take ${reg.symbol}` }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your Base balance" },
    ];
    const r = await op.run(defs, (rep) => depositBase(w.baseWallet!, v, rep, undefined, reg.asset));
    if (r) {
      await w.log({ kind: "deposit", asset: reg.asset, amount: v.toString(), hash: r.hash, note: "private Base balance", chain: "base" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: reg.asset, amount: v.toString(), hash: r.approvedHash, note: "private Base balance", chain: "base" });
      w.refreshBase();
      setDone({ id: r.id, hash: r.hash, from: r.from });
      if (w.baseWallet) setPub(await publicBaseBalances(w.baseWallet.client, r.from).catch(() => null));
    }
  };

  if (op.steps) return (
    <>
    <Top title="Add funds" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
    <div className="app-col"><div className="screen">
      <h2>{done ? "In your private Base balance" : op.error ? "Deposit stopped" : "Shielding on Base"}</h2>
      {op.view}
      {done ? (
        <div className="result">
          <Success />
          <p className="big">{amount} {reg.symbol} is now private on Base.</p>
          <p className="muted">The deposit is public. What you do next is private. <a href={baseTxUrl(done.hash)}>View on Basescan</a></p>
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
      <p className="intro">Move {reg.symbol} from a Base wallet into your private balance.</p>
      <DepositCard chain="base" say={() => {}} />
      <div className="field">
        <span className="lab">Or from a wallet app (optional)</span>
        {connected ? <p className="help">Connected: <span className="mono">{short(connected)}</span> on Base Sepolia.</p> : (
          <>
            <p className="help">{hasInjected
              ? "Uses your browser's wallet, like MetaMask. You pay the Base gas."
              : "No wallet app here. Send USDC to your address above instead."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available ETH (gas)</dt><dd>{fmt(pub.eth, 1, 6)}</dd>{chainAssets("base").filter((a) => a.token && (!a.hidden || (pub.byAsset[a.asset] ?? 0n) > 0n)).map((a) => <span key={a.asset} style={{ display: "contents" }}><dt>Available {a.symbol}</dt><dd>{fmt(pub.byAsset[a.asset] ?? 0n, a.asset)}</dd></span>)}</dl> : null}
      <AssetSeg value={reg.asset} assets={chainAssets("base")} onChange={(a) => { setAsset(a); setAmount(""); setErr(null); }} />
      <AmountField asset={reg.asset} value={amount} onChange={setAmount} max={pub?.byAsset[reg.asset]}
        help={<>{reg.symbol} on Base Sepolia only. Not Sei {reg.symbol}.{CAP_TEXT[reg.asset] ? <> Testnet limit: {CAP_TEXT[reg.asset]!.deposit} per deposit.</> : null} You need a little Base Sepolia ETH for gas{reg.asset === 2 ? "; testnet USDC comes from Circle's faucet (Base Sepolia)" : ""}.{reg.asset === 4 ? " cNGN is naira, not dollars." : ""}</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} {reg.symbol} on Base</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}


export function Add({ back, initialChain = "sei", goReceive }: { back: () => void; initialChain?: ChainChoice; goReceive?: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [chain, setChain] = useState<ChainChoice>(
    (initialChain === "base" && !SOLVER_URL) || (initialChain === "stellar" && !STELLAR_ENABLED) || (initialChain === "elysium" && !ELYSIUM_ENABLED) || (initialChain === "bnb" && !BNB_ENABLED) || (initialChain === "celo" && !CELO_ENABLED) || (initialChain === "robinhood" && !ROBINHOOD_ENABLED) ? "sei" : initialChain,
  );
  const [asset, setAsset] = useState<AssetId>(2);
  const reg = chainAsset("sei", asset) ?? chainAssets("sei")[0];
  const [amount, setAmount] = useState("");
  const [src, setSrc] = useState<"entry" | "injected">("entry");
  const [injected, setInjected] = useState<Funder | null>(null);
  const auto = useAuto();
  const [manual, setManual] = useState(false);
  const showForm = src === "injected" ? injected?.kind === "injected" : (!auto.enabled || manual);
  useEffect(() => { if (!(src === "entry" && manual)) return; auto.hold(true); return () => auto.hold(false); /* eslint-disable-next-line */ }, [src, manual]);
  const [pub, setPub] = useState<{ sei: bigint; usdc: bigint; byAsset: Record<number, bigint> } | null>(null);
  const [hold, setHold] = useState(false);
  const [done, setDone] = useState<{ id: bigint; hash: string; held: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hasInjected = typeof window !== "undefined" && !!(window as any).ethereum;
  const from = src === "entry" ? (w.entry?.address as Hex | undefined) : injected?.kind === "injected" ? injected.address : undefined;
  const refresh = async () => { if (from) try { setPub(await publicBalances(w.client, from)); } catch {} };
  useEffect(() => { setPub(null); refresh(); /* eslint-disable-next-line */ }, [from]);

  const start = async () => {
    setErr(null);
    let v: bigint;
    try { v = parseAmount(amount, reg.asset); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(reg.asset, v);
    if (over) return setErr(over);
    auto.clearSuppress("sei", reg.asset); // explicit manual shield overrides refund pause
    const f: Funder | null = src === "entry" ? (w.entry ? { kind: "entry", account: w.entry } : null) : injected;
    if (!f) return setErr(src === "injected" ? "Connect your browser wallet first." : "Unlock the wallet first.");
    const defs = [
      { id: "check", label: "Check the funding account" }, { id: "sync", label: "Read the pool" }, { id: "prove", label: "Prove the deposit on this device" },
      ...(reg.token ? [{ id: "allow", label: `Allow the pool to take ${reg.symbol}` }] : []),
      { id: "submit", label: "Submit the deposit" }, { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your balance" },
    ];
    const r = await op.run(defs, (rep) => deposit(w.wallet!, f, reg.asset, v, rep, { holdForRefundTest: hold }));
    if (r) {
      await w.log({ kind: "deposit", asset: reg.asset, amount: v.toString(), hash: r.hash, note: hold ? "held for refund test" : undefined });
      if (r.approvedHash) await w.log({ kind: "approval", asset: reg.asset, amount: v.toString(), hash: r.approvedHash });
      w.refresh(); refresh();
      setDone({ id: r.id, hash: r.hash, held: hold });
    }
  };

  if (chain === "base") return (
    <>
      <BaseAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />} />
      {toast}
    </>
  );

  if (chain === "elysium") return (
    <>
      <ElysiumAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />} />
      {toast}
    </>
  );
  if (chain === "bnb") return (
    <>
      <BNBAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />} />
      {toast}
    </>
  );

  if (chain === "celo") return (
    <>
      <CeloAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />} />
      {toast}
    </>
  );

  if (chain === "robinhood") return (
    <>
      <RobinhoodAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />} />
      {toast}
    </>
  );

  if (chain === "stellar") return (
    <>
      <StellarAddForm back={back} header={<ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />} />
      {toast}
    </>
  );

  if (op.steps) return (
    <>
      <Top title="Add funds" onBack={op.running ? undefined : () => { op.reset(); setDone(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{done ? (done.held ? "Deposit pending" : "In your private Sei balance") : op.error ? "Deposit stopped" : "Depositing"}</h2>
        {op.view}
        {done ? (
          <div className="result">
            <Success tone={done.held ? "wait" : "ok"} />
            <p className="big">{amount} {reg.symbol} {done.held ? "is pending, held for your refund test." : "is now private."}</p>
            <p className="muted">The deposit is public. What you do next is private. <a href={txUrl(done.hash)}>View the deposit</a></p>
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
        <ChainSeg value={chain} onChange={setChain} label="Add to" chains={["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"]} />
        <p className="intro">Move money from a Sei wallet into your private balance.</p>
        <div className="field">
          <span className="lab">From</span>
          <div className="seg" role="group" aria-label="Funding source">
            <button type="button" aria-pressed={src === "entry"} onClick={() => setSrc("entry")}>Your Sei address</button>
            <button type="button" aria-pressed={src === "injected"} onClick={() => setSrc("injected")}>A wallet app</button>
          </div>
        </div>
        {src === "entry" ? (
          <>
            <FundingCard say={say} />
            {auto.enabled && manual ? <p className="help">Automatic deposits are paused while this screen is open.</p> : null}
            {auto.enabled && !manual ? (
              <button className="chip" style={{ justifySelf: "start" }} type="button" onClick={() => setManual(true)}>Deposit a set amount by hand</button>
            ) : null}
          </>
        ) : (
          <div className="field">
            {injected?.kind === "injected" ? <p className="help">Connected: <span className="mono">{short(injected.address)}</span>.</p> : (
              <>
                <p className="help">{hasInjected ? "Uses your browser's wallet, like MetaMask or Compass." : "No wallet app here. Send to your Sei address instead."}</p>
                <button className="btn ghost block" disabled={!hasInjected} onClick={async () => { try { setInjected(await connectInjected()); } catch (e) { setErr(explain(e).message); } }}>Connect wallet app</button>
              </>
            )}
          </div>
        )}
        {showForm ? (<>
        {pub ? <dl className="kv"><dt>Available SEI (gas)</dt><dd>{fmt(pub.sei, 1)}</dd>{chainAssets("sei").filter((a) => a.token).map((a) => <span key={a.asset} style={{ display: "contents" }}><dt>Available {a.symbol}</dt><dd>{fmt(pub.byAsset[a.asset] ?? 0n, a.asset)}</dd></span>)}</dl> : null}
        <AssetSeg value={reg.asset} assets={chainAssets("sei")} onChange={(a) => { setAsset(a); setAmount(""); setErr(null); }} />
        <AmountField asset={reg.asset} value={amount} onChange={setAmount}
          help={<>Round amounts are harder to trace.{CAP_TEXT[reg.asset] ? <> Testnet limits: {CAP_TEXT[reg.asset]!.deposit} per deposit, {CAP_TEXT[reg.asset]!.pool} in the whole pool.</> : null} Gas is about 0.05 SEI{reg.token ? ` plus a one-time ${reg.symbol} approval` : ""}.{reg.asset === 4 ? " cNGN is naira, not dollars." : ""}</>} />
        <details className="more">
          <summary>Testnet options</summary>
          <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={hold} onChange={(e) => setHold(e.target.checked)} /> Don&apos;t ask for approval yet. The deposit stays pending so you can try a refund. (A daily sweep approves leftovers.)</label>
        </details>
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" onClick={start}>Deposit {amount || ""} {reg.symbol}</button>
        </>) : null}
      </div></div>
      {toast}
    </>
  );
}
