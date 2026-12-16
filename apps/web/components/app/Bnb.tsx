"use client";
// Private BNB balance UI (testnet, MockUSDC). Mirrors the Base card/add
// form: same seed, separate pool. MockUSDC has no value — there is no
// canonical USDC on BNB testnet and Bnb is not a CCTP domain.
import { useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AmountField, short, haptic, Success } from "./ui";
import {
  fmt, parseAmount, maxSpendable, explain, withdrawBnb,
  depositBnb, connectInjectedBnb, publicBnbBalances,
} from "@/lib/wallet/engine";
import { CAP_TEXT, capProblem } from "@/lib/wallet/caps";
import { bnbTxUrl } from "@/lib/config";
import type { GoChain } from "./Screens";
import { DepositCard } from "./Deposit";
import { evmAddressProblem } from "@/lib/wallet/address";

export function BNBBalanceCard({ goChain }: { goChain: GoChain }) {
  const w = useWallet();
  const op = useOp();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const bal = w.bnbState?.balances["2"] ?? 0n;
  const max = maxSpendable(w.bnbState ?? undefined, 2);
  const start = async () => {
    setErr(null); setDone(null);
    let v: bigint;
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    const problem = evmAddressProblem(to, "bnb");
    if (problem) return setErr(problem);
    if (v > max) return setErr(max === 0n ? "No private BNB MockUSDC to withdraw yet." : `You can withdraw up to ${fmt(max, 2)} MockUSDC at once.`);
    if (!w.bnbWallet) return setErr("Wallet is locked.");
    const r = await op.run(
      [{ id: "sync", label: "Read the BNB pool" }, { id: "prove", label: "Prove the withdrawal on this device" }, { id: "submit", label: "Submit (Batin pays the BNB gas, testnet)" }, { id: "final", label: "Update your BNB balance" }],
      (rep) => withdrawBnb(w.bnbWallet!, v, to.trim() as Hex, rep),
    );
    if (r) {
      await w.log({ kind: "withdraw", asset: 2, amount: v.toString(), hash: r.hash, to: short(to.trim(), 4), note: "private BNB balance", chain: "bnb" });
      w.refreshBnb(); setDone(r.hash); setAmount("");
    }
  };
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
      <p className="tiny">
        {w.bnbSyncError
          ? "Couldn't read the BNB pool just now. Your money is safe — tap Sync to retry."
          : "On BNB testnet, same wallet. MockUSDC only — it has no value, there is no real USDC on BNB testnet yet. Links claimed privately on BNB land here; you can also send from here or shield MockUSDC in. The pool is small, so this hides you among few people for now."}
      </p>
      {done ? <p className="help">Withdrawn. <a href={bnbTxUrl(done)} target="_blank" rel="noreferrer">View the Bnb transaction</a></p> : null}
      {op.view}
      {!open ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("send", "bnb"); }}>Send</button>
          <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => { haptic(); goChain("add", "bnb"); }}>Add MockUSDC</button>
          {bal > 0n ? <button className="btn ghost" style={{ flex: "1 1 30%" }} onClick={() => setOpen(true)}>Withdraw</button> : null}
        </div>
      ) : null}
      {open ? (
        <div style={{ display: "grid", gap: 10 }}>
          <AmountField asset={2} value={amount} onChange={setAmount} max={max}
            help={<>No fee: Batin sponsors the BNB gas on testnet. The withdrawal itself is public — recipient and amount — so use a fresh address.</>} />
          <div className="field">
            <label htmlFor="eto">To (BNB address)</label>
            <input id="eto" className="input mono" placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <div className="chips">
              <button className="chip" type="button" onClick={async () => { try { setTo((await navigator.clipboard.readText()).trim()); } catch {} }}>Paste</button>
            </div>
            {to.trim() && evmAddressProblem(to, "bnb") ? <p className="field err" role="alert">{evmAddressProblem(to, "bnb")}</p> : null}
          </div>
          {err ? <p className="field err" role="alert">{err}</p> : null}
          <button className="btn block" onClick={start} disabled={op.running || !amount.trim() || !to.trim()}>Withdraw from Bnb</button>
          <button className="btn ghost block" onClick={() => setOpen(false)} disabled={op.running}>Cancel</button>
        </div>
      ) : null}
    </section>
  );
}

/** Shield MockUSDC into the private BNB balance, from a browser wallet. */
export function BNBAddForm({ back, header }: { back: () => void; header?: React.ReactNode }) {
  const w = useWallet();
  const op = useOp();
  const [amount, setAmount] = useState("");
  const [connected, setConnected] = useState<Hex | null>(null);
  const [pub, setPub] = useState<{ bnb: bigint; usdc: bigint } | null>(null);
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
    try { v = parseAmount(amount, 2); } catch (e) { return setErr(explain(e).message); }
    const over = capProblem(2, v);
    if (over) return setErr(over);
    if (!w.bnbWallet) return setErr("Wallet is locked.");
    const defs = [
      { id: "check", label: "Check your BNB wallet" }, { id: "sync", label: "Read the BNB pool" }, { id: "prove", label: "Prove the deposit on this device" },
      { id: "allow", label: "Mint/allow MockUSDC (free testnet mint)" }, { id: "submit", label: "Submit the deposit from your wallet" },
      { id: "approve", label: "Approval (testnet service)" }, { id: "final", label: "Update your BNB balance" },
    ];
    const r = await op.run(defs, (rep) => depositBnb(w.bnbWallet!, v, rep));
    if (r) {
      await w.log({ kind: "deposit", asset: 2, amount: v.toString(), hash: r.hash, note: "private BNB balance", chain: "bnb" });
      if (r.approvedHash) await w.log({ kind: "approval", asset: 2, amount: v.toString(), hash: r.approvedHash, note: "private BNB balance", chain: "bnb" });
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
          <p className="big">{amount} MockUSDC is now private on BNB.</p>
          <p className="muted">MockUSDC has no value — this is testnet practice money. The deposit itself is public: anyone can see that {short(done.from)} put {amount} MockUSDC into the BNB pool. What you do with it from here is not, though the pool is small for now. <a href={bnbTxUrl(done.hash)}>View the deposit</a>.</p>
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
      <p className="intro">Shield MockUSDC on BNB testnet into your private BNB balance. MockUSDC is a free public mint with no value — there is no real USDC on BNB testnet yet. The deposit itself is public on BNB; everything afterwards is private, in a pool that is still small.</p>
      <div className="field">
        <span className="lab">Or from a wallet app (optional)</span>
        {connected ? <p className="help">Connected: <span className="mono">{short(connected)}</span> on BNB testnet. Refunds, if ever needed, go back to this account.</p> : (
          <>
            <p className="help">{hasInjected
              ? "Uses the wallet built into this browser (for example MetaMask). It switches to BNB testnet; you approve the deposit there and pay the tBNB gas yourself — the sponsor only pays for private sends and claims. Short on MockUSDC? It mints the difference free."
              : "No wallet app on this page — you don't need one. Send MockUSDC to your deposit address above and it shields by itself."}</p>
            <button className="btn ghost block" disabled={!hasInjected} onClick={connect}>Connect wallet app</button>
          </>
        )}
      </div>
      {pub ? <dl className="kv"><dt>Available tBNB (gas)</dt><dd>{fmt(pub.bnb, 1, 6)}</dd><dt>Available MockUSDC</dt><dd>{fmt(pub.usdc, 2)}</dd></dl> : null}
      <AmountField asset={2} value={amount} onChange={setAmount}
        help={<>MockUSDC on BNB testnet only — not Sei or Base USDC, and it has no value. Testnet limit: {CAP_TEXT[2].deposit} per deposit. You need a little BNB testnet tBNB for gas.</>} />
      {err ? <p className="field err" role="alert">{err}</p> : null}
      <button className="btn block" onClick={start} disabled={!connected}>Deposit {amount || ""} MockUSDC on BNB</button>
      {!connected ? <p className="tiny">Manual deposit needs a connected wallet app. The deposit address above needs none.</p> : null}
    </div></div>
    </>
  );
}
