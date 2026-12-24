"use client";
// ONE withdraw design system for all seven chains. Same layout, same steps,
// same words; chain differences are data in the config below (assets, fee
// model, address format, explorer, execute path), never separate screens.
//   form:   chain seg -> intro -> asset seg (multi-asset chains) ->
//           balance strip -> amount (presets + Max) -> destination
//           (paste/scan, cross-format validation) -> Review withdrawal
//   review: summary (from / fee / lands at / they receive / network /
//           what the world sees) -> Confirm withdrawal
//   run:    tracker (read pool -> prove -> submit -> update balance) ->
//           result with explorer link, or a plain stopped state with retry
// Fee model (unnoticeable gas): private sends and claims are free for
// the receiver on every chain. Cash-out pays the quoted network fee in
// the shielded stablecoin — exact-amount by default (they receive
// exactly the amount, fee on top from the private balance), with a
// deducted option. Stellar prices its fee in a quote at review time.
// Sponsored submission goes through the solver relay (EVM) / stellar
// relayer; the proof binds recipient, amount and fee, so a sponsor can
// only submit what was proved. Withdrawal/checkout/cross-chain fees
// fund the gas that keeps sends and claims free.
import { sameUnresolved } from "@/lib/wallet/inflight-rules";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "./WalletProvider";
import { useOp } from "./op";
import { Top, AddressField, BalanceStrip, Summary, Success, short, useToast } from "./ui";
import {
  fmt, parseAmount, maxSpendable, noteCount, hiddenBalance, explain, OpError,
  withdraw, combine, withdrawBase, withdrawElysium, withdrawBnb, withdrawCelo, withdrawRobinhood,
  combineBase, combineElysium, combineBnb, combineCelo, combineRobinhood, type Reporter,
  prepareWithdraw, submitPreparedSei, prepareWithdrawBase, submitPreparedBase,
  prepareWithdrawElysium, submitPreparedElysium, prepareWithdrawBnb, submitPreparedBnb,
  prepareWithdrawCelo, submitPreparedCelo, prepareWithdrawRobinhood, submitPreparedRobinhood,
  type PreparedTx,
} from "@/lib/wallet/engine";
import { evmAddressProblem, stellarAddressProblem } from "@/lib/wallet/address";
import { checkWithdrawAmount, maxWithdrawable } from "@/lib/wallet/withdraw";
import {
  getStellarAdapter, fmtStellar, parseStellarAmount, stellar7ToUsdc6,
  type StellarAsset, type StellarSendQuote,
} from "@/lib/wallet/stellar-adapter";
import { bindingKey } from "@/lib/wallet/prepared-proof";
import { usePrepared, preparedLine } from "./usePrepared";
import { ASSETS, txUrl, baseTxUrl, stellarTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl, chainAssets, type AssetId, type ChainKey } from "@/lib/config";

export type WithdrawChain = "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood";

interface AssetOpt {
  key: string;
  symbol: string;
  decimals: number;
  presets: readonly string[];
  /** Fixed fee taken from the private balance; null = priced by quote (Stellar). */
  fee: bigint | null;
  logAsset: AssetId;
  hidden?: boolean;
}

const networkFeeHelp = (a: AssetOpt) =>
  `Network fee ${fmt(a.fee!, a.logAsset)} ${a.symbol}, taken from your private balance on top, so they receive exactly the amount. Private sends and claims are free for the receiver.`;

/** Withdrawable assets for a chain, from CHAIN_ASSETS. Every chain's
 *  cash-out pays the quoted network fee for the asset. */
function registryAssets(chain: Exclude<ChainKey, "stellar">): AssetOpt[] {
  return chainAssets(chain).map((a) => ({
    key: String(a.asset), symbol: a.symbol,
    decimals: a.decimals ?? ASSETS[a.asset].decimals,
    presets: ASSETS[a.asset].presets,
    fee: ASSETS[a.asset].minUnshieldFee,
    logAsset: a.asset, hidden: a.hidden,
  }));
}

const META: Record<WithdrawChain, {
  name: string; network: string; explorer: string; txUrl: (h: string) => string;
  assets: AssetOpt[]; addressLabel: string; addressPlaceholder: string; addressHelp: string;
  feeHelp: (a: AssetOpt) => string;
}> = {
  sei: {
    name: "Sei", network: "Sei Atlantic-2 (testnet)", explorer: "Seiscan", txUrl,
    assets: registryAssets("sei"),
    addressLabel: "To (Sei EVM address)", addressPlaceholder: "0x…",
    addressHelp: "A public Sei EVM address (0x…). Not a sei1… Cosmos address, and not another network's deposit address.",
    feeHelp: networkFeeHelp,
  },
  base: {
    name: "Base", network: "Base Sepolia (testnet)", explorer: "Basescan", txUrl: baseTxUrl,
    assets: registryAssets("base"),
    addressLabel: "To (Base address)", addressPlaceholder: "0x…",
    addressHelp: "A public Base address on Base Sepolia. Not a batin1 address, and not another network's deposit address.",
    feeHelp: networkFeeHelp,
  },
  stellar: {
    name: "Stellar", network: "Stellar testnet", explorer: "Stellar explorer", txUrl: stellarTxUrl,
    assets: [
      { key: "USDC", symbol: "USDC", decimals: 7, presets: ["1", "5", "10", "50"], fee: null, logAsset: 2 },
    ],
    addressLabel: "To (Stellar address)", addressPlaceholder: "G…",
    addressHelp: "A public Stellar address (G…). For USDC, the receiving account needs a USDC trustline or the payout cannot land.",
    feeHelp: () => "The network fee is quoted when you review, before anything moves. Nothing is sent by reviewing. Private sends and claims are free for the receiver.",
  },
  elysium: {
    name: "Elysium", network: "Elysium testnet", explorer: "Elysium explorer", txUrl: elysiumTxUrl,
    assets: registryAssets("elysium"),
    addressLabel: "To (Elysium address)", addressPlaceholder: "0x…",
    addressHelp: "A public Elysium address. USDC is test money with no value.",
    feeHelp: networkFeeHelp,
  },
  bnb: {
    name: "BNB", network: "BNB Smart Chain testnet", explorer: "BNB explorer", txUrl: bnbTxUrl,
    assets: registryAssets("bnb"),
    addressLabel: "To (BNB address)", addressPlaceholder: "0x…",
    addressHelp: "A public BNB address on BNB Smart Chain testnet. USDC is test money with no value.",
    feeHelp: networkFeeHelp,
  },
  celo: {
    name: "Celo", network: "Celo Sepolia (testnet)", explorer: "Celo explorer", txUrl: celoTxUrl,
    assets: registryAssets("celo"),
    addressLabel: "To (Celo address)", addressPlaceholder: "0x…",
    addressHelp: "A public Celo address on Celo Sepolia. Not a batin1 address, and not another network's deposit address.",
    feeHelp: networkFeeHelp,
  },
  robinhood: {
    name: "Robinhood", network: "Robinhood Chain testnet", explorer: "Robinhood explorer", txUrl: robinhoodTxUrl,
    assets: registryAssets("robinhood"),
    addressLabel: "To (Robinhood address)", addressPlaceholder: "0x…",
    addressHelp: "A public Robinhood Chain testnet address. USDG is test money with no value, testnet only.",
    feeHelp: networkFeeHelp,
  },
};

export function WithdrawFlow({ chain, back, seg, onEmergencyExit }: { chain: WithdrawChain; back: () => void; seg?: React.ReactNode; onEmergencyExit?: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const m = META[chain];
  const [assetKey, setAssetKey] = useState(m.assets[0].key);
  const asset = m.assets.find((a) => a.key === assetKey) ?? m.assets[0];
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [phase, setPhase] = useState<"form" | "review">("form");
  const [reviewAmt, setReviewAmt] = useState<bigint | null>(null);
  const [quote, setQuote] = useState<StellarSendQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [feeMode, setFeeMode] = useState<"exact" | "deducted">("exact");
  const [result, setResult] = useState<{ hash?: string; amount: bigint; to: string } | null>(null);

  // ---- chain data (the only place chains differ) ----
  const evmState = chain === "sei" ? w.state : chain === "base" ? w.baseState : chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : chain === "celo" ? w.celoState : chain === "robinhood" ? w.robinhoodState : null;
  const stellarBal = chain === "stellar" ? w.stellarBalance : null;
  const ready = chain === "stellar" ? !!stellarBal : !!evmState;
  const syncError = chain === "sei" ? w.syncError : chain === "base" ? w.baseSyncError : chain === "stellar" ? w.stellarSyncError : chain === "elysium" ? w.elysiumSyncError : chain === "bnb" ? w.bnbSyncError : chain === "robinhood" ? w.robinhoodSyncError : w.celoSyncError;
  const sync = chain === "sei" ? w.sync : chain === "base" ? w.syncBase : chain === "stellar" ? w.syncStellar : chain === "elysium" ? w.syncElysium : chain === "bnb" ? w.syncBnb : chain === "robinhood" ? w.syncRobinhood : w.syncCelo;
  const refresh = chain === "sei" ? w.refresh : chain === "base" ? w.refreshBase : chain === "stellar" ? w.refreshStellar : chain === "elysium" ? w.refreshElysium : chain === "bnb" ? w.refreshBnb : chain === "robinhood" ? w.refreshRobinhood : w.refreshCelo;

  const bal = chain === "stellar"
    ? (stellarBal ? (asset.key === "USDC" ? stellarBal.usdc : stellarBal.xlm) : 0n)
    : hiddenBalance(evmState ?? undefined, asset.logAsset);
  const maxSpend = chain === "stellar"
    ? (stellarBal?.maxSpendable[asset.key as StellarAsset] ?? 0n)
    : maxSpendable(evmState ?? undefined, asset.logAsset);
  const notes = chain === "stellar"
    ? (stellarBal?.noteCount[asset.key as StellarAsset] ?? 0)
    : noteCount(evmState ?? undefined, asset.logAsset);
  const pending = chain === "stellar" ? 0n
    : (evmState?.deposits ?? []).filter((d) => d.mine && d.state === "pending" && Number(d.assetId) === asset.logAsset).reduce((s, d) => s + d.amount, 0n);
  const fee = asset.fee ?? 0n;
  const checkFee = feeMode === "deducted" ? 0n : fee;
  const maxOut = maxWithdrawable(maxSpend, fee);

  const fmtAmt = (v: bigint) => chain === "stellar" ? fmtStellar(v) : fmt(v, asset.logAsset);
  const fmtFull = (v: bigint) => chain === "stellar" ? fmtStellar(v, 7) : fmt(v, asset.logAsset, asset.decimals);
  const parse = (s: string): bigint => chain === "stellar" ? parseStellarAmount(s, asset.key as StellarAsset) : parseAmount(s, asset.logAsset);
  const addrProblem = !to.trim() ? null
    : chain === "stellar" ? stellarAddressProblem(to)
    : evmAddressProblem(to, chain);
  const isFunding = chain !== "stellar" && !!w.entry && to.trim().toLowerCase() === w.entry.address.toLowerCase();

  let typed: bigint | null = null;
  try { typed = amount.trim() ? parse(amount) : null; } catch { typed = null; }
  const check = typed !== null && ready
    ? checkWithdrawAmount({ amount: typed, fee: checkFee, balance: bal, maxSpendable: maxSpend, notes, symbol: asset.symbol, chainName: m.name, fmt: fmtAmt })
    : null;
  const split = !!(check && !check.ok && check.kind === "split");
  const canCombine = chain !== "stellar";

  // Background proving: seal the withdrawal while the user checks the
  // review screen. Keyed by every bound field (incl. fee mode); changing
  // anything discards it and confirm proves in the foreground. Stellar's
  // quoted path is excluded. Preparing never submits.
  const bg = usePrepared<PreparedTx>();
  const withdrawKey = reviewAmt !== null && chain !== "stellar"
    ? bindingKey({ kind: "withdraw", chain, asset: asset.logAsset, amount: reviewAmt.toString(), to: to.trim(), feeMode, fee: fee.toString() })
    : null;
  useEffect(() => {
    if (phase !== "review" || !withdrawKey || reviewAmt === null || chain === "stellar" || result || op.steps) return;
    const v = reviewAmt;
    const dest = to.trim() as Hex;
    bg.prepare(withdrawKey, async () => {
      if (chain === "sei") {
        const relayer = (w.relayer ?? (await w.getRelayer())).relayer;
        return prepareWithdraw(w.wallet!, relayer, asset.logAsset, feeMode === "deducted" && fee > 0n ? v - fee : v, dest, () => {});
      }
      const wallet = chain === "base" ? w.baseWallet : chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : chain === "robinhood" ? w.robinhoodWallet : w.celoWallet;
      if (!wallet) throw new OpError("Wallet is locked.");
      const fn = chain === "base" ? prepareWithdrawBase : chain === "elysium" ? prepareWithdrawElysium : chain === "bnb" ? prepareWithdrawBnb : chain === "robinhood" ? prepareWithdrawRobinhood : prepareWithdrawCelo;
      return fn(wallet, v, dest, () => {}, asset.logAsset, feeMode);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, withdrawKey]);

  const steps = [
    { id: "sync", label: `Read the ${m.name} pool` },
    { id: "prove", label: "Prove the withdrawal on this device" },
    { id: "submit", label: "Submit (the network fee covers the gas)" },
    { id: "final", label: `Update your ${m.name} balance` },
  ];

  const combineNotes = async () => {
    setErr(null);
    const run = async (rep: Reporter) => {
      if (chain === "sei") {
        const relayer = (w.relayer ?? (await w.getRelayer())).relayer;
        return combine(w.wallet!, relayer, asset.logAsset, rep);
      }
      const wallet = chain === "base" ? w.baseWallet : chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : chain === "robinhood" ? w.robinhoodWallet : w.celoWallet;
      if (!wallet) throw new OpError("Wallet is locked.");
      return (chain === "base" ? combineBase : chain === "elysium" ? combineElysium : chain === "bnb" ? combineBnb : chain === "robinhood" ? combineRobinhood : combineCelo)(wallet, rep, asset.logAsset);
    };
    const r = await op.run(steps.map((s) => s.id === "prove" ? { ...s, label: "Get your balance ready" } : s), run);
    if (r) { await w.log({ kind: "combine", asset: asset.logAsset, hash: r.hash, chain }); refresh(); op.reset(); say("Notes combined. You can withdraw the larger amount now."); }
  };

  const toReview = async () => {
    setErr(null);
    if (addrProblem) return setErr(addrProblem);
    if (!to.trim()) return setErr(chain === "stellar" ? "Enter the Stellar address that should receive it." : `Enter the ${m.name} address that should receive it.`);
    let v: bigint;
    try { v = parse(amount); } catch (e) { return setErr(explain(e).message); }
    if (!ready) return setErr(`Still reading your private ${m.name} balance. Wait for it to sync, then try again.`);
    const c = checkWithdrawAmount({ amount: v, fee: checkFee, balance: bal, maxSpendable: maxSpend, notes, symbol: asset.symbol, chainName: m.name, fmt: fmtAmt });
    if (!c.ok) return setErr(c.message);
    if (chain === "stellar") {
      if (!w.address) return setErr("Wallet is locked.");
      setBusy(true);
      try {
        setQuote(await getStellarAdapter().quoteSendFromStellar({
          ctx: { batinAddress: w.address }, asset: asset.key as StellarAsset, amount: v,
          destination: { kind: "public", chain: "stellar", address: to.trim() },
        }));
      } catch (e) { setBusy(false); return setErr(explain(e).message); }
      setBusy(false);
    }
    setReviewAmt(v);
    setPhase("review");
  };

  const confirm = async () => {
    if (reviewAmt === null) return;
    setErr(null);
    const v = reviewAmt;
    const dest = to.trim();
    const execute = async (rep: Reporter): Promise<{ hash?: string }> => {
      if (chain === "stellar") {
        if (!quote || !w.address) throw new OpError("That quote is gone. Go back and review again. Nothing has moved.");
        if (Date.parse(quote.expiresAt) <= Date.now()) throw new OpError("This quote has expired, so it can't be sent against.", "Nothing has moved. Go back and review again for a fresh fee.");
        const stageMap: Record<string, string> = { sync: "sync", prove: "prove", submit: "submit", payout: "submit", shield: "submit", approval: "final", final: "final" };
        const r = await getStellarAdapter().executeSendFromStellar({
          ctx: { batinAddress: w.address }, quote,
          report: (stage, state, detail) => rep(stageMap[stage] ?? stage, state, detail),
        });
        if (r.status !== "sent") {
          throw new OpError(
            r.status === "expired" ? "The quote expired before it landed." : "The withdrawal did not land.",
            `Check your Stellar balance before trying again, so you don't pay twice. Quote reference: ${r.quoteId}.`,
          );
        }
        return { hash: r.payoutTxHash ?? r.stellarTxHash };
      }
      const key = bindingKey({ kind: "withdraw", chain, asset: asset.logAsset, amount: v.toString(), to: dest, feeMode, fee: fee.toString() });
      if (bg.stateFor(key) === "preparing" || bg.stateFor(key) === "ready") {
        rep("sync", "done"); rep("prove", "active", "sealing in the background");
        const p = await bg.take(key);
        if (p) {
          rep("prove", "done", "sealed while you reviewed");
          if (chain === "sei") return submitPreparedSei(w.wallet!, p, rep);
          const wallet = chain === "base" ? w.baseWallet : chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : chain === "robinhood" ? w.robinhoodWallet : w.celoWallet;
          if (!wallet) throw new OpError("Wallet is locked.");
          const submitP = chain === "base" ? submitPreparedBase : chain === "elysium" ? submitPreparedElysium : chain === "bnb" ? submitPreparedBnb : chain === "robinhood" ? submitPreparedRobinhood : submitPreparedCelo;
          return submitP(wallet, p, rep);
        }
      }
      if (chain === "sei") {
        const relayer = (w.relayer ?? (await w.getRelayer())).relayer;
        return withdraw(w.wallet!, relayer, asset.logAsset, feeMode === "deducted" && fee > 0n ? v - fee : v, dest as Hex, rep);
      }
      const wallet = chain === "base" ? w.baseWallet : chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : chain === "robinhood" ? w.robinhoodWallet : w.celoWallet;
      if (!wallet) throw new OpError("Wallet is locked.");
      const fn = chain === "base" ? withdrawBase : chain === "elysium" ? withdrawElysium : chain === "bnb" ? withdrawBnb : chain === "robinhood" ? withdrawRobinhood : withdrawCelo;
      return fn(wallet, v, dest as Hex, rep, asset.logAsset, feeMode);
    };
    const track = { kind: "withdraw" as const, chain, asset: asset.logAsset, amount: v.toString(), to: dest };
    const same = sameUnresolved(w.inflight, track);
    if (same) {
      return setErr(`A withdrawal just like this one, started ${new Date(same.at).toLocaleString()}, never got a confirmed answer. Check your balance and Activity first. If it didn't go, clear it in Activity and try again.`);
    }
    const r = await op.run(steps, execute, track);
    if (r) {
      const logAmount = chain === "stellar"
        ? (asset.key === "USDC" ? stellar7ToUsdc6(v)?.toString() : undefined)
        : v.toString();
      await w.log({ kind: "withdraw", asset: asset.logAsset, amount: logAmount, hash: r.hash, to: short(dest, 4), chain });
      refresh();
      setResult({ hash: r.hash, amount: quote && chain === "stellar" ? quote.payoutAmount : v, to: dest });
      setPhase("form");
      setReviewAmt(null);
      setQuote(null);
    }
  };

  // ---- run / result / stopped (identical on every chain) ----
  if (op.steps) return (
    <>
      <Top title="Withdraw" onBack={op.away ? back : op.running ? undefined : () => { op.reset(); setResult(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result ? "Withdrawn" : op.error ? "Withdrawal stopped" : `Withdrawing from ${m.name}`}</h2>
        {op.view}
        {result ? (
          <div className="result">
            <Success />
            <p className="big">{fmtAmt(result.amount)} {asset.symbol} sent to {short(result.to)} on {m.network}.</p>
            <p className="muted">This withdrawal is public: recipient and amount. Which notes paid for it isn&apos;t.
              {result.hash ? <> <a href={m.txUrl(result.hash)} target="_blank" rel="noreferrer">View it on {m.explorer}</a>.</> : null}</p>
            <button className="btn block" onClick={back}>Done</button>
            <button className="btn ghost block" onClick={() => { op.reset(); setResult(null); setAmount(""); }}>Withdraw more</button>
          </div>
        ) : op.error && !op.running ? (
          <>
            {split && canCombine ? <button className="btn block" onClick={combineNotes}>Combine notes</button> : null}
            <button className="btn ghost block" onClick={() => op.reset()}>Back to the form</button>
          </>
        ) : null}
      </div></div>
      {toast}
    </>
  );

  // ---- review (identical rows on every chain) ----
  if (phase === "review" && reviewAmt !== null) {
    const feeShown = chain === "stellar" && quote ? quote.fee : fee;
    const receive = chain === "stellar" && quote ? quote.payoutAmount
      : feeMode === "deducted" && fee > 0n ? reviewAmt - fee : reviewAmt;
    const from = chain !== "stellar" && feeMode === "exact" ? reviewAmt + fee : reviewAmt;
    return (
      <>
        <Top title="Withdraw" onBack={() => { setPhase("form"); setQuote(null); bg.invalidate(); }} />
        <div className="app-col"><div className="screen">
          {seg}
          <h2>Check before it goes public.</h2>
          <Summary rows={[
            [`From your private ${m.name} balance`, `${fmtAmt(from)} ${asset.symbol}`],
            ["Network fee", feeShown === 0n ? "None on this quote" : `${fmtAmt(feeShown)} ${asset.symbol}${feeMode === "exact" && chain !== "stellar" ? ", on top of the amount" : ""}`],
            ["Lands at", <span className="mono" key="to">{short(to.trim(), 8)}</span>],
            ["They receive", `${fmtAmt(receive)} ${asset.symbol}`],
            ["Network", m.network],
            ["What the world sees", "Recipient and amount. Not which notes paid, not your balance."],
          ]} />
          {fee > 0n ? (
            <div className="seg" role="group" aria-label="Relayer fee">
              <button type="button" aria-pressed={feeMode === "exact"} onClick={() => setFeeMode("exact")}>They receive exactly {fmtAmt(reviewAmt)}</button>
              <button type="button" aria-pressed={feeMode === "deducted"} onClick={() => setFeeMode("deducted")}>Take fee from amount</button>
            </div>
          ) : null}
          <p className="help">Check the address. A withdrawal to the wrong address or network can&apos;t be undone.</p>
          {isFunding ? <p className="help" style={{ color: "var(--amber)" }}>This is your backup address, which made your deposits. Sending here links them in public.</p> : null}
          {err ? <p className="field err" role="alert">{err}</p> : null}
          {withdrawKey && preparedLine(bg.stateFor(withdrawKey)) ? <p className="tiny" role="status">{preparedLine(bg.stateFor(withdrawKey))}</p> : null}
          <button className="btn block" onClick={confirm}>Confirm withdrawal</button>
          <button className="btn ghost block" onClick={() => { setPhase("form"); setQuote(null); bg.invalidate(); }}>Back</button>
        </div></div>
        {toast}
      </>
    );
  }

  // ---- form (identical layout on every chain) ----
  return (
    <>
      <Top title="Withdraw" onBack={back} />
      <div className="app-col"><div className="screen">
        {seg}
        <p className="intro">Send to any {m.name} address, like an exchange. This part is public.</p>
        {m.assets.filter((a) => !a.hidden || (evmState?.balances[String(a.logAsset)] ?? 0n) > 0n).length > 1 ? (
          <div className="seg" role="group" aria-label="Asset">
            {m.assets.filter((a) => !a.hidden || (evmState?.balances[String(a.logAsset)] ?? 0n) > 0n).map((a) => (
              <button key={a.key} type="button" aria-pressed={asset.key === a.key}
                onClick={() => { setAssetKey(a.key); setAmount(""); setErr(null); }}>{a.symbol}</button>
            ))}
          </div>
        ) : null}
        <BalanceStrip chain={chain} label={`Private ${m.name} balance`}
          amount={w.conceal ? "•••" : ready ? fmtAmt(bal) : "…"} sym={asset.symbol}
          note={syncError ? "Couldn't sync. Money is safe" : ready ? (notes > 1 ? `${notes} notes · up to ${fmtAmt(maxOut)} at once` : m.network) : `Reading the ${m.name} pool…`} />
        {syncError ? <p className="field err" role="alert">Couldn&apos;t read the {m.name} pool just now. Your money is safe. <button className="textbtn" type="button" onClick={() => sync()}>Sync again</button></p> : null}
        {chain === "stellar" && w.stellarNotWired ? <p className="field err" role="alert">Stellar is off in this build. Nothing will be sent.</p> : null}
        {pending > 0n ? <p className="help" role="status"><strong>{fmtAmt(pending)} {asset.symbol} arriving</strong> , waiting for approval, not withdrawable yet. Manage it in Activity.</p> : null}
        <div className="field">
          <label htmlFor={`wamt-${chain}`}>Amount</label>
          <div className="inline">
            <input id={`wamt-${chain}`} className="input amount" inputMode="decimal" autoComplete="off" placeholder="0" value={amount}
              onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, "")); setErr(null); }} aria-describedby={`wamt-${chain}-help`} />
          </div>
          <div className="chips">
            {asset.presets.map((p) => <button type="button" className="chip" key={p} onClick={() => setAmount(p)}>{p}</button>)}
            {maxOut > 0n ? <button type="button" className="chip" onClick={() => setAmount(fmtFull(maxOut).replace(/,/g, ""))}>Max {fmtAmt(maxOut)}</button> : null}
          </div>
          <p className="help" id={`wamt-${chain}-help`}>{asset.logAsset === 4 ? "cNGN is naira, not dollars. " : ""}{m.feeHelp(asset)}{notes > 2 ? ` Your ${asset.symbol} is split across ${notes} notes; one withdrawal can spend two.` : ""}</p>
        </div>
        <AddressField id={`wto-${chain}`} label={m.addressLabel} value={to} placeholder={m.addressPlaceholder}
          onChange={(v) => { setTo(v); setErr(null); }} say={say}
          help={addrProblem ? undefined : m.addressHelp} />
        {chain === "sei" && w.entry ? <div className="chips"><button className="chip" type="button" onClick={() => setTo(w.entry!.address)}>My Sei backup address</button></div> : null}
        {addrProblem ? <p className="field err" role="alert">{addrProblem}</p> : null}
        {isFunding && !addrProblem ? <p className="help" style={{ color: "var(--amber)" }}>Your Sei backup address made your deposits, so sending here links them in public.</p> : null}
        {split ? <p className="field err" role="alert">{check && !check.ok ? check.message : null}{canCombine ? "" : " Send a smaller amount, or wait for a larger note to arrive."}</p>
          : err ? <p className="field err" role="alert">{err}</p>
          : check && !check.ok && typed !== null ? <p className="field err" role="alert">{check.message}</p> : null}
        {split && canCombine
          ? <button className="btn block" onClick={combineNotes}>Combine notes first</button>
          : <button className="btn block" onClick={toReview} disabled={busy || !ready || !amount.trim() || !to.trim()}>{busy ? "Checking the fee…" : "Review withdrawal"}</button>}
        {ready && bal === 0n ? <p className="tiny">Nothing to withdraw on {m.name} yet.</p> : null}
        {onEmergencyExit ? <p className="tiny">Relayer or solver down? <button className="textbtn" type="button" onClick={onEmergencyExit}>Emergency exit</button> submits it yourself — no Batin service needed.</p> : null}
      </div></div>
      {toast}
    </>
  );
}
