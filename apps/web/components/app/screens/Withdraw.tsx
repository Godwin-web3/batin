"use client";
import { useState } from "react";
import { evmAddressProblem } from "@/lib/wallet/address";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, AssetSeg, AmountField, short, Success } from "../ui";
import { fmt, parseAmount, maxSpendable, noteCount, splitBlocks, hiddenBalance, deposit, withdraw, combine, explain } from "@/lib/wallet/engine";
import { ASSETS, txUrl, type AssetId } from "@/lib/config";
import { StellarSendForm } from "../Stellar";
import { ElysiumBalanceCard } from "../Elysium";
import { BNBBalanceCard } from "../Bnb";
import { ChainSeg, chainAvailable } from "./shared";
import type { View, ChainChoice, GoChain } from "./shared";
import { BaseBalanceCard } from "./Home";

// ------------------------------------------------------------------ withdraw
export function Withdraw({ back, initialChain = "sei", goChain }: { back: () => void; initialChain?: ChainChoice; goChain?: GoChain }) {
  const [chain, setChain] = useState<ChainChoice>(chainAvailable(initialChain) ? initialChain : "sei");
  const seg = <ChainSeg value={chain} onChange={setChain} label="Withdraw from" chains={["sei", "base", "stellar", "elysium", "bnb"]} />;
  if (chain === "base") return (<><Top title="Withdraw" onBack={back} /><div className="app-col"><div className="screen">{seg}<p className="intro">Move USDC out of your private Base balance to any Base address. The withdrawal is public: recipient and amount.</p><BaseBalanceCard goChain={goChain ?? (() => {})} /></div></div></>);
  if (chain === "elysium") return (<><Top title="Withdraw" onBack={back} /><div className="app-col"><div className="screen">{seg}<p className="intro">Move MockUSDC out of your private Elysium balance to any Elysium address. Test money, no value. The withdrawal is public.</p><ElysiumBalanceCard goChain={goChain ?? (() => {})} /></div></div></>);
  if (chain === "bnb") return (<><Top title="Withdraw" onBack={back} /><div className="app-col"><div className="screen">{seg}<p className="intro">Move MockUSDC out of your private BNB balance to any BNB address. Test money, no value. The withdrawal is public.</p><BNBBalanceCard goChain={goChain ?? (() => {})} /></div></div></>);
  if (chain === "stellar") return <StellarSendForm back={back} header={<>{seg}<p className="intro">Withdraw from Stellar: choose a public Stellar address as the destination below. The withdrawal is public: recipient and amount.</p></>} />;
  return <WithdrawSei back={back} seg={seg} />;
}


export function WithdrawSei({ back, seg }: { back: () => void; seg?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [asset, setAsset] = useState<AssetId>(2);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ hash: string } | null>(null);
  const fee = ASSETS[asset].minUnshieldFee;
  const max = maxSpendable(w.state ?? undefined, asset);
  const maxOut = max > fee ? max - fee : 0n;
  let typed: bigint | null = null;
  try { typed = amount.trim() ? parseAmount(amount, asset) : null; } catch { typed = null; }
  const notes = noteCount(w.state ?? undefined, asset);
  const blocked = typed !== null && splitBlocks(w.state ?? undefined, asset, typed + fee);

  const doCombine = async () => {
    setErr(null);
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const r = await op.run(
      [{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Combine two notes on this device" }, { id: "submit", label: "Submit through the testnet sponsor" }, { id: "final", label: "Update your balance" }],
      (rep) => combine(w.wallet!, relayer, asset, rep),
    );
    if (r) { await w.log({ kind: "combine", asset, hash: r.hash }); w.refresh(); op.reset(); }
  };

  const start = async () => {
    setErr(null);
    const problem = evmAddressProblem(to, "sei");
    if (problem) return setErr(problem);
    let v: bigint;
    try { v = parseAmount(amount, asset); } catch (e) { return setErr(explain(e).message); }
    if (v > maxOut) {
      if (splitBlocks(w.state ?? undefined, asset, v + fee)) return setErr(`This amount is split across ${noteCount(w.state ?? undefined, asset)} notes. One withdrawal can spend two.`);
      return setErr(maxOut === 0n ? `Not enough ${ASSETS[asset].symbol} to cover the relayer fee.` : `You can withdraw up to ${fmt(maxOut, asset)} ${ASSETS[asset].symbol} at once (after the fee).`);
    }
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; } catch (e) { return setErr(explain(e).message); }
    const r = await op.run(
      [{ id: "sync", label: "Read the pool" }, { id: "prove", label: "Prove the withdrawal on this device" }, { id: "submit", label: "Submit through the testnet relayer" }, { id: "final", label: "Update your balance" }],
      (rep) => withdraw(w.wallet!, relayer, asset, v, to.trim() as Hex, rep),
    );
    if (r) { await w.log({ kind: "withdraw", asset, amount: v.toString(), hash: r.hash, to: short(to.trim(), 4) }); w.refresh(); setResult({ hash: r.hash }); }
  };
  if (op.steps) return (
    <>
      <Top title="Withdraw" onBack={op.running ? undefined : () => { op.reset(); setResult(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result ? "Withdrawn" : op.error ? "Withdrawal stopped" : "Withdrawing"}</h2>
        {op.view}
        {result ? (
          <div className="result">
            <Success />
            <p className="big">{amount} {ASSETS[asset].symbol} sent to {short(to.trim())}.</p>
            <p className="muted">This is public. Which notes paid for it isn&apos;t. <a href={txUrl(result.hash)}>View the transaction</a>.</p>
            <button className="btn block" onClick={back}>Done</button>
          </div>
        ) : op.error && !op.running ? (
          <>
            {/two notes/i.test(op.error.message) && blocked ? <button className="btn block" onClick={doCombine}>Combine notes</button> : null}
            <button className="btn ghost block" onClick={() => op.reset()}>Back to the form</button>
          </>
        ) : null}
      </div></div>
    </>
  );
  return (
    <>
      <Top title="Withdraw" onBack={back} />
      <div className="app-col"><div className="screen">
        {seg}<p className="intro">Move money out of the pool to any Sei address. The withdrawal is public: recipient, asset and amount. Use a fresh address and a round amount, and leave time after your deposit.</p>
        <AssetSeg value={asset} onChange={(a) => { setAsset(a); setAmount(""); }} />
        <AmountField asset={asset} value={amount} onChange={setAmount} max={notes > 2 ? (hiddenBalance(w.state ?? undefined, asset) > fee ? hiddenBalance(w.state ?? undefined, asset) - fee : 0n) : maxOut} help={<>Relayer fee: {fmt(fee, asset)} {ASSETS[asset].symbol}, taken from your private Sei balance. A private payment has no fee. This one is only for leaving the pool.</>} />
        <div className="field">
          <label htmlFor="wto">To (Sei EVM address)</label>
          <input id="wto" className="input mono" style={{ fontFamily: "var(--mono)", fontSize: "0.9375rem" }} placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <div className="chips">
            <button className="chip" type="button" onClick={async () => { try { setTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            {w.entry ? <button className="chip" type="button" onClick={() => setTo(w.entry!.address)}>My funding account</button> : null}
          </div>
          {to.trim() && evmAddressProblem(to, "sei") ? <p className="field err" role="alert">{evmAddressProblem(to, "sei")}</p> : null}
          {w.entry && to.trim().toLowerCase() === w.entry.address.toLowerCase() ? <p className="help" style={{ color: "var(--amber)" }}>Your funding account made your deposits, so withdrawing to it links them publicly.</p> : null}
        </div>
        {notes > 2 && !blocked ? <p className="tiny">Your {ASSETS[asset].symbol} is split across {notes} notes. One withdrawal can use two, after the fee.</p> : null}
        {blocked ? <p className="field err" role="alert">This amount is split across {notes} notes. One withdrawal can spend two. Combine the largest two, then withdraw again.</p> : err ? <p className="field err" role="alert">{err}</p> : null}
        {blocked
          ? <button className="btn block" onClick={doCombine}>Combine notes</button>
          : <button className="btn block" onClick={start} disabled={!w.state}>Withdraw</button>}
      </div></div>
    </>
  );
}
