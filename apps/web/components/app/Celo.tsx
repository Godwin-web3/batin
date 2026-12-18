"use client";
// Private Celo balance UI (Celo Sepolia, real testnet USDC). Mirrors the
// Base card/add form: same seed, separate pool, counted in the unified
// total like Base. Deposit shields public USDC in — no mint.
import { useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AmountField, short, haptic, Success } from "./ui";
import {
  fmt, parseAmount, maxSpendable, explain, withdrawCelo,
  depositCelo, connectInjectedCelo, publicCeloBalances,
} from "@/lib/wallet/engine";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import { celoTxUrl } from "@/lib/config";
import type { GoChain } from "./Screens";
import { DepositCard } from "./Deposit";
import { evmAddressProblem } from "@/lib/wallet/address";

export function CeloBalanceCard({ goChain }: { goChain: GoChain }) {
  const w = useWallet();
  const op = useOp();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const bal = w.celoState?.balances["2"] ?? 0n;
  const max = maxSpendable(w.celoState ?? undefined, 2);
  const start = async () => {
    setErr(null); setDone(null);
    let v: bigint;
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    const problem = evmAddressProblem(to, "celo");
    if (problem) return setErr(problem);
    if (v > max) return setErr(max === 0n ? "No private Celo USDC to withdraw yet." : `You can withdraw up to ${fmt(max, 2)} USDC at once.`);
    if (!w.celoWallet) return setErr("Wallet is locked.");
    const r = await op.run(
      [{ id: "sync", label: "Read the Celo pool" }, { id: "prove", label: "Prove the withdrawal on this device" }, { id: "submit", label: "Submit (Batin pays the Celo gas, testnet)" }, { id: "final", label: "Update your Celo balance" }],
      (rep) => withdrawCelo(w.celoWallet!, v, to.trim() as Hex, rep),
    );
    if (r) {
      await w.log({ kind: "withdraw", asset: 2, amount: v.toString(), hash: r.hash, to: short(to.trim(), 4), note: "private Celo balance", chain: "celo" });
      w.refreshCelo(); setDone(r.hash); setAmount("");
    }
  };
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
      <p className="tiny">
        {w.celoSyncError
          ? "Couldn't read the Celo pool just now. Your money is safe — tap Sync to retry."
          : "On Celo Sepolia, same wallet. Links claimed privately on Celo land here; you can also send from here or shield USDC in. The pool is small, so this hides you among few people for now."}
      </p>
      {done ? <p className="help">Withdrawn. <a href={celoTxUrl(done)} target="_blank" rel="noreferrer">View the Celo transaction</a></p> : null}
      {op.view}
      {!open ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "celo"); }}>Send</button>
          <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "celo"); }}>Add USDC</button>
          {bal > 0n ? <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => setOpen(true)}>Withdraw</button> : null}
        </div>
      ) : null}
      {open ? (
        <div style={{ display: "grid", gap: 10 }}>
          <AmountField asset={2} value={amount} onChange={setAmount} max={max}
            help={<>No fee: Batin sponsors the Celo gas on testnet. The withdrawal itself is public — recipient and amount — so use a fresh address.</>} />
          <div className="field">
            <label htmlFor="celo-to">To (Celo address)</label>
            <input id="celo-to" className="input mono" placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
            {to.trim() && evmAddressProblem(to, "celo") ? <p className="field err" role="alert">{evmAddressProblem(to, "celo")}</p> : null}
          </div>
          {err ? <p className="field err" role="alert">{err}</p> : null}
          <button className="btn block" onClick={start} disabled={op.running || !amount.trim() || !to.trim()}>Withdraw from Celo</button>
          <button className="btn ghost block" onClick={() => setOpen(false)} disabled={op.running}>Cancel</button>
        </div>
      ) : null}
    </section>
  );
}

/** Shield public Celo Sepolia USDC into the private Celo balance, from a browser wallet. */
export function CeloAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ celo: bigint; usdc: bigint } | null>(null);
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
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(2, v);
    if (over) return setErr(over);
    if (!w.celoWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your Celo wallet" }, { id: "sync", label: "Read the Celo pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: "Allow the pool to take USDC" }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your Celo balance" },
    ];
    const r = await op.run(defs, (rep) => depositCelo(w.celoWallet!, v, rep));
    if (r) {
      await w.log({ kind: "deposit", asset: 2, amount: v.toString(), hash: r.hash, note: "private Celo balance", chain: "celo" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: 2, amount: v.toString(), hash: r.approvedHash, note: "private Celo balance", chain: "celo" });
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
          <p className="big">{amount} USDC is now private on Celo.</p>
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
              ? "Uses the wallet built into this browser (for example MetaMask). It switches to Celo Sepolia; you approve the deposit there and pay the CELO gas yourself — the sponsor only pays for private sends and claims."
              : "No wallet app on this page — you don't need one. Send USDC to your deposit address above and it shields by itself."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available CELO (gas)</dt><dd>{fmt(pub.celo, 1, 6)}</dd><dt>Available USDC</dt><dd>{fmt(pub.usdc, 2)}</dd></dl> : null}
      <AmountField asset={2} value={amount} onChange={setAmount} max={pub?.usdc}
        help={<>USDC on Celo Sepolia only — not Sei or Base USDC. Testnet limit: {CAP_TEXT[2].deposit} per deposit. You need a little Celo Sepolia CELO for gas; testnet USDC comes from Circle&apos;s faucet (Celo Sepolia).</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} USDC on Celo</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}
