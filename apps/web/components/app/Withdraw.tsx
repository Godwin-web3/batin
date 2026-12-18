"use client";
// One withdraw form for every EVM pool (Base, Elysium, BNB, Celo), so the
// flow Godwin taps is identical on each chain: balance, amount, destination
// with paste/scan, review summary, tracker, result. Sei keeps its own form
// in Screens.tsx (SEI asset + relayer fee); Stellar reuses its send form in
// withdraw mode. Sponsored fee-0 submission via the solver relay per chain.
import { useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AmountField, AddressField, BalanceStrip, Summary, Success, short, useToast } from "./ui";
import {
  fmt, parseAmount, maxSpendable, noteCount, hiddenBalance, explain,
  withdrawBase, withdrawElysium, withdrawBnb, withdrawCelo,
  combineBase, combineElysium, combineBnb, combineCelo,
} from "@/lib/wallet/engine";
import { evmAddressProblem } from "@/lib/wallet/address";
import { checkWithdrawAmount, maxWithdrawable } from "@/lib/wallet/withdraw";
import { baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl } from "@/lib/config";

export type EvmWithdrawChain = "base" | "elysium" | "bnb" | "celo";

const META: Record<EvmWithdrawChain, { name: string; network: string; symbol: string; explorer: string; txUrl: (h: string) => string }> = {
  base: { name: "Base", network: "Base Sepolia", symbol: "USDC", explorer: "Basescan", txUrl: baseTxUrl },
  elysium: { name: "Elysium", network: "Elysium testnet", symbol: "MockUSDC", explorer: "Elysium explorer", txUrl: elysiumTxUrl },
  bnb: { name: "BNB", network: "BNB Smart Chain testnet", symbol: "MockUSDC", explorer: "BNB explorer", txUrl: bnbTxUrl },
  celo: { name: "Celo", network: "Celo Sepolia", symbol: "USDC", explorer: "Celo explorer", txUrl: celoTxUrl },
};

export function WithdrawEvm({ chain, back, seg }: { chain: EvmWithdrawChain; back: () => void; seg?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [review, setReview] = useState<bigint | null>(null);
  const [result, setResult] = useState<{ hash: string; amount: bigint; to: string } | null>(null);
  const m = META[chain];

  const state = chain === "base" ? w.baseState : chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : w.celoState;
  const syncError = chain === "base" ? w.baseSyncError : chain === "elysium" ? w.elysiumSyncError : chain === "bnb" ? w.bnbSyncError : w.celoSyncError;
  const sync = chain === "base" ? w.syncBase : chain === "elysium" ? w.syncElysium : chain === "bnb" ? w.syncBnb : w.syncCelo;
  const refresh = chain === "base" ? w.refreshBase : chain === "elysium" ? w.refreshElysium : chain === "bnb" ? w.refreshBnb : w.refreshCelo;
  const wallet = chain === "base" ? w.baseWallet : chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : w.celoWallet;
  const doWithdraw = chain === "base" ? withdrawBase : chain === "elysium" ? withdrawElysium : chain === "bnb" ? withdrawBnb : withdrawCelo;
  const doCombineFn = chain === "base" ? combineBase : chain === "elysium" ? combineElysium : chain === "bnb" ? combineBnb : combineCelo;

  const bal = hiddenBalance(state ?? undefined, 2);
  const max = maxWithdrawable(maxSpendable(state ?? undefined, 2), 0n);
  const notes = noteCount(state ?? undefined, 2);
  const pending = (state?.deposits ?? []).filter((d) => d.mine && d.state === "pending").reduce((s, d) => s + d.amount, 0n);
  const addrProblem = to.trim() ? evmAddressProblem(to, chain) : null;
  const isFunding = !!w.entry && to.trim().toLowerCase() === w.entry.address.toLowerCase();

  let typed: bigint | null = null;
  try { typed = amount.trim() ? parseAmount(amount, 2) : null; } catch { typed = null; }
  const check = typed !== null && state
    ? checkWithdrawAmount({ amount: typed, fee: 0n, balance: bal, maxSpendable: max, notes, symbol: m.symbol, chainName: m.name, fmt: (v) => fmt(v, 2) })
    : null;
  const split = check && !check.ok && check.kind === "split";

  const combine = async () => {
    if (!wallet) return setErr("Wallet is locked.");
    setErr(null);
    const r = await op.run(
      [{ id: "sync", label: `Read the ${m.name} pool` }, { id: "prove", label: "Combine two notes on this device" }, { id: "submit", label: `Submit (Batin pays the ${m.name} gas, testnet)` }, { id: "final", label: `Update your ${m.name} balance` }],
      (rep) => doCombineFn(wallet, rep),
    );
    if (r) { await w.log({ kind: "combine", asset: 2, hash: r.hash, chain }); refresh(); op.reset(); say("Notes combined. You can withdraw the larger amount now."); }
  };

  const toReview = () => {
    setErr(null);
    const problem = evmAddressProblem(to, chain);
    if (problem) return setErr(problem);
    let v: bigint;
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    if (!state) return setErr(`Still reading your private ${m.name} balance. Wait for it to sync, then try again.`);
    const c = checkWithdrawAmount({ amount: v, fee: 0n, balance: bal, maxSpendable: max, notes, symbol: m.symbol, chainName: m.name, fmt: (x) => fmt(x, 2) });
    if (!c.ok) return setErr(c.message);
    setReview(v);
  };

  const confirm = async () => {
    if (review === null) return;
    if (!wallet) return setErr("Wallet is locked.");
    setErr(null);
    const v = review;
    const dest = to.trim();
    const r = await op.run(
      [{ id: "sync", label: `Read the ${m.name} pool` }, { id: "prove", label: "Prove the withdrawal on this device" }, { id: "submit", label: `Submit (Batin pays the ${m.name} gas, testnet)` }, { id: "final", label: `Update your ${m.name} balance` }],
      (rep) => doWithdraw(wallet, v, dest as Hex, rep),
    );
    if (r) {
      await w.log({ kind: "withdraw", asset: 2, amount: v.toString(), hash: r.hash, to: short(dest, 4), chain });
      refresh();
      setResult({ hash: r.hash, amount: v, to: dest });
      setReview(null);
    }
  };

  if (op.steps) return (
    <>
      <Top title="Withdraw" onBack={op.running ? undefined : () => { op.reset(); setResult(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result ? "Withdrawn" : op.error ? "Withdrawal stopped" : `Withdrawing from ${m.name}`}</h2>
        {op.view}
        {result ? (
          <div className="result">
            <Success />
            <p className="big">{fmt(result.amount, 2)} {m.symbol} sent to {short(result.to)} on {m.network}.</p>
            <p className="muted">This withdrawal is public: recipient and amount. Which notes paid for it isn&apos;t. <a href={m.txUrl(result.hash)} target="_blank" rel="noreferrer">View it on {m.explorer}</a>.</p>
            <button className="btn block" onClick={back}>Done</button>
            <button className="btn ghost block" onClick={() => { op.reset(); setResult(null); setAmount(""); }}>Withdraw more</button>
          </div>
        ) : op.error && !op.running ? (
          <>
            <p className="help">Nothing was taken from your private {m.name} balance unless the transaction landed — check Activity before retrying the same amount.</p>
            <button className="btn block" onClick={() => { op.reset(); }}>Back to the form</button>
          </>
        ) : null}
      </div></div>
      {toast}
    </>
  );

  if (review !== null) return (
    <>
      <Top title="Withdraw" onBack={() => setReview(null)} />
      <div className="app-col"><div className="screen">
        {seg}
        <h2>Check before you withdraw</h2>
        <Summary rows={[
          [`From your private ${m.name} balance`, `${fmt(review, 2)} ${m.symbol}`],
          ["Fee", `None — Batin sponsors the ${m.name} gas on testnet`],
          ["Lands at", <span className="mono" key="to">{short(to.trim(), 8)}</span>],
          ["Network", m.network],
          ["What the world sees", "Recipient and amount. Not which notes paid, not your balance."],
        ]} />
        <p className="help">A withdrawal to the wrong address or network cannot be pulled back. Check the address against the wallet or exchange account that should receive it{m.symbol === "MockUSDC" ? ". MockUSDC is test money with no value" : ""}.</p>
        {isFunding ? <p className="help" style={{ color: "var(--amber)" }}>This is your funding account — it made your deposits, so withdrawing to it links them publicly. A fresh address keeps them apart.</p> : null}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" onClick={confirm}>Confirm withdrawal</button>
        <button className="btn ghost block" onClick={() => setReview(null)}>Back</button>
      </div></div>
      {toast}
    </>
  );

  return (
    <>
      <Top title="Withdraw" onBack={back} />
      <div className="app-col"><div className="screen">
        {seg}
        <p className="intro">Move {m.symbol} out of your private {m.name} balance to any {m.name} address — an exchange, a public wallet, anywhere. The withdrawal is public: recipient and amount. Use a fresh address and a round amount, and leave time after your deposit.</p>
        <BalanceStrip chain={chain} label={`Private ${m.name} balance`}
          amount={w.conceal ? "•••" : state ? fmt(bal, 2) : "…"} sym={m.symbol}
          note={syncError ? "Couldn't sync — money is safe" : state ? (notes > 1 ? `${notes} notes · up to ${fmt(max, 2)} at once` : m.network) : `Reading the ${m.name} pool…`} />
        {syncError ? <p className="field err" role="alert">Couldn&apos;t read the {m.name} pool just now. Your money is safe. <button className="textbtn" type="button" onClick={() => sync()}>Sync again</button></p> : null}
        {pending > 0n ? <p className="help" role="status"><strong>{fmt(pending, 2)} {m.symbol} arriving</strong> — waiting for approval, not withdrawable yet. Manage it in Activity.</p> : null}
        <AmountField asset={2} value={amount} onChange={(v) => { setAmount(v); setErr(null); }} max={max}
          help={<>No fee: Batin sponsors the {m.name} gas on testnet, so the full amount lands.{notes > 2 ? ` Your ${m.symbol} is split across ${notes} notes; one withdrawal can spend two.` : ""}</>} />
        <AddressField id={`wto-${chain}`} label={`To (${m.name} address)`} value={to} placeholder="0x…"
          onChange={(v) => { setTo(v); setErr(null); }} say={say}
          help={addrProblem ? undefined : `A public ${m.name} address on ${m.network}. Not a batin1 address, and not another network's deposit address.`} />
        {addrProblem ? <p className="field err" role="alert">{addrProblem}</p> : null}
        {isFunding && !addrProblem ? <p className="help" style={{ color: "var(--amber)" }}>Your funding account made your deposits, so withdrawing to it links them publicly.</p> : null}
        {split ? <p className="field err" role="alert">{check && !check.ok ? check.message : null}</p>
          : err ? <p className="field err" role="alert">{err}</p>
          : check && !check.ok && typed !== null ? <p className="field err" role="alert">{check.message}</p> : null}
        {split
          ? <button className="btn block" onClick={combine}>Combine notes first</button>
          : <button className="btn block" onClick={toReview} disabled={!state || !amount.trim() || !to.trim()}>Review withdrawal</button>}
        {state && bal === 0n ? <p className="tiny">Nothing to withdraw on {m.name} yet. Add {m.symbol} to your shield address, or claim a link privately on {m.name}, and it will show here.</p> : null}
      </div></div>
      {toast}
    </>
  );
}
