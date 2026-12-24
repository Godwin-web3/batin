"use client";
// Emergency exit: get money out of a pool without Batin's services.
// The proof is made on this phone and submitted by your own backup
// address, so it needs no approval service (ASP), no solver and no
// relayer/sponsor — only the chain itself and a little native gas.
// On today's legacy pools that is a plain self-submitted withdrawal
// (there is no emergencyExit() function on them yet, and this screen
// says so). On 12-input pools an exact exit routes to emergencyExit()
// automatically and works even if the pool tree is full.
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { useWallet } from "../WalletProvider";
import { useOp } from "../op";
import { Top, AddressField, BalanceStrip, Summary, Success, short, useToast } from "../ui";
import {
  fmt, parseAmount, maxSpendable, noteCount, hiddenBalance, explain, OpError,
  emergencyExitSei, emergencyExitBase, emergencyExitElysium, emergencyExitBnb, emergencyExitCelo, emergencyExitRobinhood,
  openLegacyWallet, type AppWallet, type Reporter,
} from "@/lib/wallet/engine";
import { evmAddressProblem } from "@/lib/wallet/address";
import { checkExitAmount, exitRemainder, exitRoute, isExactExit, DRILL_USDC } from "@/lib/wallet/exit";
import { sameUnresolved } from "@/lib/wallet/inflight-rules";
import {
  txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl,
  ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, STELLAR_ENABLED,
  chainAssets, chainAsset, LEGACY_POOLS, type AssetId,
} from "@/lib/config";
import type { ScanResult } from "@batin/sdk";

type ExitChain = "sei" | "base" | "elysium" | "bnb" | "celo" | "robinhood";

const META: Record<ExitChain, {
  name: string; network: string; explorer: string; txUrl: (h: string) => string;
  gasName: string;
}> = {
  sei: { name: "Sei", network: "Sei Atlantic-2 (testnet)", explorer: "Seiscan", txUrl, gasName: "testnet SEI" },
  base: { name: "Base", network: "Base Sepolia (testnet)", explorer: "Basescan", txUrl: baseTxUrl, gasName: "Base Sepolia ETH" },
  elysium: { name: "Elysium", network: "Elysium testnet", explorer: "Elysium explorer", txUrl: elysiumTxUrl, gasName: "Elysium testnet HYPE" },
  bnb: { name: "BNB", network: "BNB Smart Chain testnet", explorer: "BNB explorer", txUrl: bnbTxUrl, gasName: "BNB testnet tBNB" },
  celo: { name: "Celo", network: "Celo Sepolia (testnet)", explorer: "Celo explorer", txUrl: celoTxUrl, gasName: "Celo Sepolia CELO" },
  robinhood: { name: "Robinhood", network: "Robinhood Chain testnet", explorer: "Robinhood explorer", txUrl: robinhoodTxUrl, gasName: "Robinhood testnet ETH" },
};

export function EmergencyExit({ back }: { back: () => void }) {
  const w = useWallet();
  const op = useOp();
  const [toast, say] = useToast();
  const chains: ExitChain[] = [
    "sei", "base",
    ...(ELYSIUM_ENABLED ? ["elysium" as ExitChain] : []),
    ...(BNB_ENABLED ? ["bnb" as ExitChain] : []),
    ...(CELO_ENABLED ? ["celo" as ExitChain] : []),
    ...(ROBINHOOD_ENABLED ? ["robinhood" as ExitChain] : []),
  ];
  const [chain, setChain] = useState<ExitChain>("sei");
  const m = META[chain];
  const [asset, setAsset] = useState<AssetId>(2);
  // Asset list from the chain's registry; fall back to its first asset
  // when the selected one isn't held there.
  const reg = chainAsset(chain, asset) ?? chainAssets(chain)[0];
  const logAsset: AssetId = reg.asset;
  const symbol = reg.symbol;
  const [amount, setAmount] = useState("");
  const [sweep, setSweep] = useState(false);
  const [to, setTo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [phase, setPhase] = useState<"form" | "review">("form");
  const [result, setResult] = useState<{ hash: string; amount: bigint; to: string; route: string } | null>(null);
  // Old-pool rescue: Sei/Elysium/BNB/Celo pools were redeployed 2026-12-24.
  // Notes in the old depth-20 pool do not move by themselves; this mode
  // syncs that pool and exits from it. Separate frozen anonymity set.
  const [oldPool, setOldPool] = useState(false);
  const [legacyWallet, setLegacyWallet] = useState<AppWallet | null>(null);
  const [legacyState, setLegacyState] = useState<ScanResult | null>(null);
  const [legacyError, setLegacyError] = useState<string | null>(null);
  const hasLegacy = chain === "sei" || chain === "elysium" || chain === "bnb" || chain === "celo";
  const useLegacy = oldPool && hasLegacy;

  const liveWallet = chain === "sei" ? w.wallet : chain === "base" ? w.baseWallet : chain === "elysium" ? w.elysiumWallet : chain === "bnb" ? w.bnbWallet : chain === "robinhood" ? w.robinhoodWallet : w.celoWallet;
  const liveState = chain === "sei" ? w.state : chain === "base" ? w.baseState : chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : chain === "robinhood" ? w.robinhoodState : w.celoState;
  const liveSyncError = chain === "sei" ? w.syncError : chain === "base" ? w.baseSyncError : chain === "elysium" ? w.elysiumSyncError : chain === "bnb" ? w.bnbSyncError : chain === "robinhood" ? w.robinhoodSyncError : w.celoSyncError;
  const liveSync = chain === "sei" ? w.sync : chain === "base" ? w.syncBase : chain === "elysium" ? w.syncElysium : chain === "bnb" ? w.syncBnb : chain === "robinhood" ? w.syncRobinhood : w.syncCelo;
  const liveRefresh = chain === "sei" ? w.refresh : chain === "base" ? w.refreshBase : chain === "elysium" ? w.refreshElysium : chain === "bnb" ? w.refreshBnb : chain === "robinhood" ? w.refreshRobinhood : w.refreshCelo;
  const wallet = useLegacy ? legacyWallet : liveWallet;
  const state = useLegacy ? legacyState : liveState;
  const syncError = useLegacy ? legacyError : liveSyncError;
  const syncLegacy = async () => {
    if (!hasLegacy || !w.wallet) return;
    setLegacyError(null);
    try {
      const lw = legacyWallet && legacyWallet.pool === LEGACY_POOLS[chain as "sei" | "elysium" | "bnb" | "celo"].pool
        ? legacyWallet : openLegacyWallet(chain as "sei" | "elysium" | "bnb" | "celo", w.wallet.keys);
      setLegacyWallet(lw);
      setLegacyState(await lw.sync());
    } catch (e) { setLegacyError(explain(e).message); }
  };
  const sync = useLegacy ? syncLegacy : liveSync;
  const refresh = useLegacy ? syncLegacy : liveRefresh;
  const ready = !!state;
  const bal = hiddenBalance(state ?? undefined, logAsset);
  const max = maxSpendable(state ?? undefined, logAsset);
  const notes = noteCount(state ?? undefined, logAsset);
  const pending = (state?.deposits ?? []).filter((d) => d.mine && d.state === "pending" && Number(d.assetId) === logAsset).reduce((s, d) => s + d.amount, 0n);
  const variableOutputs = !!wallet?.variableOutputs;
  const fmtAmt = (v: bigint) => fmt(v, logAsset);

  // The exit must not depend on the home screen having synced this pool.
  useEffect(() => { if (!state) void sync(); }, [chain, useLegacy]); // eslint-disable-line react-hooks/exhaustive-deps

  let typed: bigint | null = null;
  try { typed = amount.trim() ? parseAmount(amount, logAsset) : null; } catch { typed = null; }
  const exitAmt = sweep ? max : typed;
  const check = exitAmt !== null && ready
    ? checkExitAmount({ amount: exitAmt, balance: bal, maxSpendable: max, notes, symbol, chainName: m.name, fmt: fmtAmt })
    : null;
  const addrProblem = to.trim() ? evmAddressProblem(to, chain) : null;
  const isBackup = !!w.entry && to.trim().toLowerCase() === w.entry.address.toLowerCase();
  const route = exitRoute(variableOutputs, isExactExit(sweep ? null : typed, max));
  const remainder = exitAmt !== null ? exitRemainder(bal, exitAmt) : null;

  const pick = (c: ExitChain) => { setChain(c); setAmount(""); setSweep(false); setErr(null); setPhase("form"); setOldPool(false); setLegacyState(null); setLegacyWallet(null); setLegacyError(null); };

  const toReview = () => {
    setErr(null);
    if (!w.entry) return setErr("Wallet is locked. Unlock it first — the exit is submitted by your own backup address.");
    if (addrProblem) return setErr(addrProblem);
    if (!to.trim()) return setErr(`Enter the ${m.name} address that should receive it. A fresh address is best.`);
    if (!ready) return setErr(`Still reading your private ${m.name} balance. Wait for it to sync, then try again.`);
    if (exitAmt === null) {
      try { parseAmount(amount, logAsset); } catch (e) { return setErr(explain(e).message); }
      return setErr("Enter an amount, use the $1 drill, or Exit max.");
    }
    if (check && !check.ok) return setErr(check.message);
    setPhase("review");
  };

  const confirm = async () => {
    if (exitAmt === null || !wallet || !w.entry) return;
    setErr(null);
    const dest = to.trim() as Hex;
    const entry = w.entry;
    const execute = async (rep: Reporter) => {
      const amt = sweep ? null : exitAmt;
      if (chain === "sei") return emergencyExitSei(wallet, entry, logAsset, amt, dest, rep);
      const fn = chain === "base" ? emergencyExitBase : chain === "elysium" ? emergencyExitElysium : chain === "bnb" ? emergencyExitBnb : chain === "robinhood" ? emergencyExitRobinhood : emergencyExitCelo;
      return fn(wallet, entry, amt, dest, rep, logAsset);
    };
    const track = { kind: "withdraw" as const, chain, asset: logAsset, amount: exitAmt.toString(), to: dest };
    const same = sameUnresolved(w.inflight, track);
    if (same) {
      return setErr(`An exit just like this one, started ${new Date(same.at).toLocaleString()}, never got a confirmed answer. Check your balance and Activity first. If it didn't go, clear it in Activity and try again.`);
    }
    const r = await op.run([
      { id: "sync", label: `Read the ${m.name} pool` },
      { id: "prove", label: "Prove the exit on this device" },
      { id: "submit", label: "Submit it yourself (your backup address pays gas)" },
      { id: "final", label: `Update your ${m.name} balance` },
    ], execute, track);
    if (r) {
      await w.log({ kind: "withdraw", asset: logAsset, amount: r.amount.toString(), hash: r.hash, to: short(dest, 4), chain, note: "emergency exit" });
      refresh();
      setResult({ hash: r.hash, amount: r.amount, to: dest, route: r.route });
      setPhase("form");
    }
  };

  if (op.steps) return (
    <>
      <Top title="Emergency exit" onBack={op.away ? back : op.running ? undefined : () => { op.reset(); setResult(null); }} />
      <div className="app-col"><div className="screen">
        <h2>{result ? "Out. You're clear of Batin's services." : op.error ? "Exit stopped" : `Exiting from ${m.name}`}</h2>
        {op.view}
        {result ? (
          <div className="result">
            <Success />
            <p className="big">{fmtAmt(result.amount)} {symbol} sent to {short(result.to)} on {m.network}.</p>
            <p className="muted">Submitted by your own backup address
              {result.route === "emergencyExit" ? " through the pool's emergencyExit — no new leaves were inserted" : " as a plain withdrawal — this pool has no emergencyExit function yet"}.
              The recipient and amount are public. Which notes paid for it isn&apos;t.{" "}
              <a href={m.txUrl(result.hash)} target="_blank" rel="noreferrer">View it on {m.explorer}</a>.</p>
            <button className="btn block" onClick={back}>Done</button>
            <button className="btn ghost block" onClick={() => { op.reset(); setResult(null); setAmount(""); setSweep(false); }}>Exit more</button>
          </div>
        ) : op.error && !op.running ? (
          <button className="btn ghost block" onClick={() => op.reset()}>Back to the form</button>
        ) : null}
      </div></div>
      {toast}
    </>
  );

  if (phase === "review" && exitAmt !== null) return (
    <>
      <Top title="Emergency exit" onBack={() => setPhase("form")} />
      <div className="app-col"><div className="screen">
        <h2>Check before it goes public.</h2>
        <Summary rows={[
          [`From your private ${m.name} balance`, `${fmtAmt(exitAmt)} ${symbol}`],
          ["Fee", `None taken from the amount. Your backup address pays the ${m.name} gas in ${m.gasName}`],
          ["Lands at", <span className="mono" key="to">{short(to.trim(), 8)}</span>],
          ["They receive", `${fmtAmt(exitAmt)} ${symbol}`],
          ["Network", m.network],
          ["Who has to be online", "Only the chain. No approval service, no solver, no relayer"],
          ["How it submits", route === "emergencyExit"
            ? "emergencyExit() — inserts nothing, works even if the pool is full"
            : "A plain withdrawal submitted by you — this pool has no emergencyExit() yet"],
          ...(remainder?.repeat ? [["Still private after this", `${fmtAmt(remainder.left)} ${symbol} — exit again to move the rest`] as [string, string]] : []),
          ["What the world sees", "Recipient and amount. Not which notes paid, not your balance."],
        ]} />
        <p className="help">Check the address. An exit to the wrong address or network can&apos;t be undone.</p>
        {isBackup ? <p className="help" style={{ color: "var(--amber)" }}>This is your backup address, which made your deposits. Sending here links them in public. A fresh address keeps them apart.</p> : null}
        {err ? <p className="field err" role="alert">{err}</p> : null}
        <button className="btn block" onClick={confirm}>Confirm exit</button>
        <button className="btn ghost block" onClick={() => setPhase("form")}>Back</button>
      </div></div>
      {toast}
    </>
  );

  return (
    <>
      <Top title="Emergency exit" onBack={back} />
      <div className="app-col"><div className="screen">
        <p className="intro">Get money out even if Batin&apos;s services are down. Your phone makes the proof and your own backup address submits it — no approval service, no solver, no relayer. You only need the chain and a little {m.gasName} for gas.</p>
        {chains.length > 1 ? (
          <div className="seg" role="group" aria-label="Exit from">
            {chains.map((c) => (
              <button key={c} type="button" aria-pressed={chain === c} onClick={() => pick(c)}>{META[c].name}</button>
            ))}
          </div>
        ) : null}
        {hasLegacy ? (
          <div className="seg" role="group" aria-label="Pool">
            <button type="button" aria-pressed={!oldPool} onClick={() => { setOldPool(false); setAmount(""); setSweep(false); }}>Current pool</button>
            <button type="button" aria-pressed={oldPool} onClick={() => { setOldPool(true); setAmount(""); setSweep(false); }}>Old pool (before 24 Dec)</button>
          </div>
        ) : null}
        {useLegacy ? <p className="help" role="status">This reads the old {m.name} pool from before the 24 December redeploy. Money there did not move to the new pool — exit it here to a public address, then shield it into the new pool if you want it private again. The old pool is its own separate anonymity set.</p> : null}
        {chainAssets(chain).length > 1 ? (
          <div className="seg" role="group" aria-label="Asset">
            {chainAssets(chain).map((a) => (
              <button key={a.asset} type="button" aria-pressed={logAsset === a.asset}
                onClick={() => { setAsset(a.asset); setAmount(""); setSweep(false); setErr(null); }}>{a.symbol}</button>
            ))}
          </div>
        ) : null}
        {logAsset === 4 ? <p className="help">cNGN is naira, not dollars. The exit pays cNGN to the address below.</p> : null}
        <BalanceStrip chain={chain} label={`Private ${m.name} balance`}
          amount={w.conceal ? "•••" : ready ? fmtAmt(bal) : "…"} sym={symbol}
          note={syncError ? "Couldn't sync. Money is safe" : ready ? (notes > 1 ? `${notes} notes · up to ${fmtAmt(max)} in one exit` : m.network) : `Reading the ${m.name} pool…`} />
        {syncError ? <p className="field err" role="alert">Couldn&apos;t read the {m.name} pool just now. Your money is safe. <button className="textbtn" type="button" onClick={() => sync()}>Sync again</button></p> : null}
        {pending > 0n ? <p className="help" role="status"><strong>{fmtAmt(pending)} {symbol} waiting for approval</strong> isn&apos;t in the pool yet, so it can&apos;t exit this way. If approval is down, refund that deposit from Activity instead.</p> : null}
        <div className="field">
          <label htmlFor="exit-amt">Amount</label>
          <div className="inline">
            <input id="exit-amt" className="input amount" inputMode="decimal" autoComplete="off" placeholder="0"
              value={sweep ? fmtAmt(max) : amount} disabled={sweep}
              onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, "")); setErr(null); }} aria-describedby="exit-amt-help" />
          </div>
          <div className="chips">
            {logAsset === 2 || logAsset === 3 ? <button type="button" className="chip" onClick={() => { setSweep(false); setAmount("1"); setErr(null); }}>$1 drill</button> : null}
            {max > 0n ? <button type="button" className="chip" aria-pressed={sweep} onClick={() => { setSweep(!sweep); setErr(null); }}>Exit max {fmtAmt(max)}</button> : null}
          </div>
          <p className="help" id="exit-amt-help">
            {sweep
              ? `Sweeps your two largest notes whole${notes > 2 ? `; the rest stays private and needs another exit` : ""}. No change note is left behind.`
              : `One exit spends at most two notes. The $1 drill is sponsored in the beta and exits exactly $1 — no fee comes out of it — so you can prove the path works before you need it. An emergency exit is still submitted by your own backup address, which needs a little ${m.gasName} for gas; no Batin service can submit it for you.`}
          </p>
        </div>
        <AddressField id="exit-to" label={`To (${m.name} address)`} value={to} placeholder="0x…"
          onChange={(v) => { setTo(v); setErr(null); }} say={say}
          help={addrProblem ? undefined : `A public ${m.name} address. A fresh one is best — this withdrawal is public.`} />
        {w.entry ? <div className="chips"><button className="chip" type="button" onClick={() => setTo(w.entry!.address)}>My backup address</button></div> : null}
        {addrProblem ? <p className="field err" role="alert">{addrProblem}</p> : null}
        {isBackup && !addrProblem ? <p className="help" style={{ color: "var(--amber)" }}>Your backup address made your deposits, so sending here links them in public.</p> : null}
        {err ? <p className="field err" role="alert">{err}</p>
          : check && !check.ok && exitAmt !== null ? <p className="field err" role="alert">{check.message}</p> : null}
        <button className="btn block" onClick={toReview} disabled={!ready || exitAmt === null || !to.trim()}>Review exit</button>
        {ready && bal === 0n ? <p className="tiny">Nothing to exit on {m.name} yet.</p> : null}
        <p className="tiny">
          {variableOutputs
            ? "This pool supports emergencyExit(): an exact exit inserts nothing and works even if the pool tree is full."
            : "This pool is the older kind, with no emergencyExit() function yet. The exit above is a plain withdrawal you submit yourself — it still needs no Batin service, but it does insert leaves, so a completely full pool would block it. Newer pools fix that."}
          {STELLAR_ENABLED ? " Stellar has no exit path like this yet; its balance still depends on the solver." : ""}
        </p>
      </div></div>
      {toast}
    </>
  );
}
