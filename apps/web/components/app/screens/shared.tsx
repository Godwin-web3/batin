"use client";
import Link from "next/link";
import { useWallet } from "../WalletProvider";
import { ChainMark, AssetMark, short, haptic } from "../ui";
import { IconIn, IconOut, IconSend, IconReceive, IconSync, IconLink, IconShield, IconUndo, IconMerge } from "../icons";
import { fmt, deposit, withdraw, refund, combine } from "@/lib/wallet/engine";
import { ASSETS, txUrl, baseTxUrl, stellarTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl, SOLVER_URL, STELLAR_ENABLED, ELYSIUM_ENABLED, BNB_ENABLED, CELO_ENABLED, ROBINHOOD_ENABLED, type AssetId, type ChainKey, chainAssetSymbol } from "@/lib/config";
import type { Activity } from "@/lib/wallet/activity";
import { Add } from "./Add";
import { Send } from "./Send";

export type View = "home" | "pay" | "more" | "chain" | "receive" | "request" | "add" | "send" | "withdraw" | "exit" | "activity" | "settings" | "payroll" | "cash" | "scan" | "pos" | "checkout" | "phone" | "handle" | "merchant" | "split";

/** Personal is the wallet; business swaps the tabs for the till, sales, checkout and payroll. */
export type Mode = "personal" | "business";
export const BUSINESS_VIEWS: View[] = ["pos", "merchant", "checkout", "payroll"];

export type Go = (v: View) => void;

/** Which pool a Send/Add screen works on. Base only when a solver is configured; Stellar only when its preview flag is on. */
export type ChainChoice = "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood";

export type GoChain = (v: View, c: ChainChoice) => void;


export function ChainSeg({ value, onChange, label, chains = ["sei", "base"] }: { value: ChainChoice; onChange: (c: ChainChoice) => void; label: string; chains?: ChainChoice[] }) {
  const shown = chains.filter((c) => c === "sei" || (c === "base" && !!SOLVER_URL) || (c === "stellar" && STELLAR_ENABLED) || (c === "elysium" && ELYSIUM_ENABLED) || (c === "bnb" && BNB_ENABLED) || (c === "celo" && CELO_ENABLED) || (c === "robinhood" && ROBINHOOD_ENABLED));
  if (shown.length < 2) return null;
  const name: Record<ChainChoice, string> = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium", bnb: "BNB", celo: "Celo", robinhood: "Robinhood" };
  return (
    <div className="seg" role="group" aria-label={label}>
      {shown.map((c) => (
        <button key={c} type="button" aria-pressed={value === c} onClick={() => onChange(c)}><ChainMark chain={c} size={18} /> {name[c]}</button>
      ))}
    </div>
  );
}


export const KIND_LABEL: Record<Activity["kind"], string> = {
  deposit: "Money in", approval: "Now private", payment: "Paid", link: "Link sent", claim: "Link claimed",
  withdraw: "Sent out", refund: "Refunded", combine: "Balance made ready", reclaim: "Link taken back", received: "Request paid",
};


export function Amount({ v, a, chain }: { v: bigint; a: AssetId; chain?: string }) {
  // Chain-aware symbol: USDC on a mock chain never reads as USDC.
  const sym = chain ? chainAssetSymbol(chain as ChainKey, a) : ASSETS[a].symbol;
  return <>{fmt(v, a)} <span className="sym">{sym}</span></>;
}


// raw node errors ("Missing or invalid parameters…") mean nothing to a person; say what happened and what to do
export function friendlySync(e: string) {
  if (/invalid param|fetch|network|timeout|timed out|429|rate|503|502|ECONN|socket/i.test(e)) return "Couldn't reach the Sei testnet just now. Your money is safe. Try again in a moment.";
  return e;
}


export const CHAIN_NAME: Record<ChainChoice, string> = { sei: "Sei", base: "Base", stellar: "Stellar", elysium: "Elysium", bnb: "BNB", celo: "Celo", robinhood: "Robinhood" };

export const chainAvailable = (c: ChainChoice) => c === "sei" || (c === "base" && !!SOLVER_URL) || (c === "stellar" && STELLAR_ENABLED) || (c === "elysium" && ELYSIUM_ENABLED) || (c === "bnb" && BNB_ENABLED) || (c === "celo" && CELO_ENABLED) || (c === "robinhood" && ROBINHOOD_ENABLED);


/** One global sync across every pool, Elysium included. A chain that fails is named, never silently dropped. */
export function SyncLine() {
  const w = useWallet();
  const pools: { c: ChainChoice; busy: boolean; err: string | null; done: boolean }[] = [
    { c: "sei", busy: w.syncing, err: w.syncError, done: !!w.info },
    ...(SOLVER_URL ? [{ c: "base" as ChainChoice, busy: w.baseSyncing, err: w.baseSyncError, done: !!w.baseState }] : []),
    ...(STELLAR_ENABLED ? [{ c: "stellar" as ChainChoice, busy: w.stellarSyncing, err: w.stellarSyncError, done: !!w.stellarBalance }] : []),
    ...(ELYSIUM_ENABLED ? [{ c: "elysium" as ChainChoice, busy: w.elysiumSyncing, err: w.elysiumSyncError, done: !!w.elysiumState }] : []),
    ...(BNB_ENABLED ? [{ c: "bnb" as ChainChoice, busy: w.bnbSyncing, err: w.bnbSyncError, done: !!w.bnbState }] : []),
    ...(CELO_ENABLED ? [{ c: "celo" as ChainChoice, busy: w.celoSyncing, err: w.celoSyncError, done: !!w.celoState }] : []),
    ...(ROBINHOOD_ENABLED ? [{ c: "robinhood" as ChainChoice, busy: w.robinhoodSyncing, err: w.robinhoodSyncError, done: !!w.robinhoodState }] : []),
  ];
  const busy = pools.some((p) => p.busy);
  const failed = pools.filter((p) => p.err && !p.busy);
  const state = busy ? "busy" : failed.length ? "bad" : pools.every((p) => p.done) ? "ok" : "idle";
  return (
    <div className="syncline" data-s={state} aria-live="polite">
      <span className="sync-dot" aria-hidden="true" />
      <span className="sync-t">
        {busy ? (w.syncProgress ? `Reading your pools · ${Math.round((w.syncProgress.done / Math.max(1, w.syncProgress.total)) * 100)}%` : "Reading your pools…")
          : failed.length ? <>{failed.map((p) => CHAIN_NAME[p.c]).join(" and ")} couldn&apos;t sync. Your money is safe. Tap sync to retry.</>
          : pools.every((p) => p.done) ? <>Up to date · private across {pools.length} {pools.length === 1 ? "chain" : "chains"}</> : "Not synced yet"}
      </span>
      <button type="button" className="sync-b" onClick={() => { haptic(); w.sync(); }} disabled={busy} aria-label={busy ? "Syncing" : "Sync all chains"}><IconSync className={busy ? "spin" : undefined} /></button>
    </div>
  );
}


// ------------------------------------------------------------------ home
export type AssetRow = { key: string; chain: ChainChoice; title: string; sub: string; amount: string | null; sym: string; zero: boolean; unavailable?: boolean; badge?: string };



export const KIND_ICON: Record<Activity["kind"], (p: React.SVGProps<SVGSVGElement>) => React.ReactElement> = {
  deposit: IconIn, approval: IconShield, payment: IconSend, link: IconLink, claim: IconReceive,
  withdraw: IconOut, refund: IconUndo, combine: IconMerge, reclaim: IconUndo, received: IconReceive,
};

// which way the money went, from this wallet's point of view
export const KIND_DIR: Record<Activity["kind"], "in" | "out" | "flat"> = {
  deposit: "flat", approval: "flat", payment: "out", link: "out", claim: "in",
  withdraw: "out", refund: "in", combine: "flat", reclaim: "in", received: "in",
};

export const KIND_STATUS: Record<Activity["kind"], [string, "ok" | "wait" | "mute"]> = {
  deposit: ["", "mute"], approval: ["", "ok"], payment: ["", "ok"], link: ["", "wait"],
  claim: ["", "ok"], withdraw: ["", "mute"], refund: ["", "mute"], combine: ["", "mute"],
  reclaim: ["", "mute"], received: ["", "ok"],
};


export function when(at: number | string) {
  const t = typeof at === "number" ? at : Date.parse(at);
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 && new Date(t).getDate() === new Date().getDate()) return `Today, ${new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  return new Date(t).toLocaleDateString([], { day: "numeric", month: "short" }) + ", " + new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}


export function ActivityList({ items, hasMoney }: { items: Activity[]; hasMoney?: boolean }) {
  // a restored wallet can hold money while this list is still empty: say why, so it doesn't read as a bug
  if (!items.length && hasMoney) return (
    <p className="empty">Your balance is right. Payments from before a restore may not show here.</p>
  );
  if (!items.length) return (
    <div className="empty-art">
      <img src="/art/empty.webp" width={240} height={240} alt="" loading="lazy" decoding="async" />
      <p><b>Nothing here yet.</b>Add money or open a link someone sent you.</p>
      <span className="empty-chains" aria-hidden="true">{(["sei", "base", "stellar", "elysium", "bnb", "celo", "robinhood"] as const).map((c) => <ChainMark key={c} chain={c} size={26} />)}</span>
    </div>
  );
  return (
    <ul className="feed">
      {items.map((a, i) => {
        const Icon = KIND_ICON[a.kind];
        const dir = KIND_DIR[a.kind];
        const [st, tone] = KIND_STATUS[a.kind];
        return (
          <li key={a.at + i}>
            <span className={`fi ${dir}`} aria-hidden="true"><AssetMark chain={a.chain ?? "sei"} sym={a.asset ? chainAssetSymbol((a.chain ?? "sei") as ChainKey, a.asset) : "USDC"} size={38} /><span className="fi-dir"><Icon /></span></span>
            <span className="ft">
              <b>{KIND_LABEL[a.kind]}</b>
              {a.note || a.to ? <small className="fsub">{a.note ? a.note.replace(/^automatic, from your (funding account|deposit address)$/, "Added automatically").replace(/^private (Base|Elysium|BNB|Celo|Robinhood) balance$/, "From your $1 balance").replace(/^payroll: /, "Team · ").replace(/^deposit:(sei|base|elysium|bnb|celo|robinhood|stellar):(\d+)$/, (_m, c) => `On ${CHAIN_NAME[c as ChainChoice]}`) : `${dir === "in" ? "From" : "To"} ${a.to}`}</small> : null}
              <small>{when(a.at)}{a.hash ? (a.chain === "stellar"
                ? <> · <a href={stellarTxUrl(a.hash)} rel="noreferrer">Stellar explorer</a></>
                : a.chain === "elysium"
                ? <> · <a href={elysiumTxUrl(a.hash)} rel="noreferrer">Elysium explorer</a></>
                : a.chain === "bnb"
                ? <> · <a href={bnbTxUrl(a.hash)} rel="noreferrer">BNB explorer</a></>
                : a.chain === "celo"
                ? <> · <a href={celoTxUrl(a.hash)} rel="noreferrer">Celo explorer</a></>
                : a.chain === "robinhood"
                ? <> · <a href={robinhoodTxUrl(a.hash)} rel="noreferrer">Robinhood explorer</a></>
                : a.chain === "base" || /Base/.test(a.note ?? "")
                ? <> · <a href={baseTxUrl(a.hash)} rel="noreferrer">Basescan</a></>
                : <> · <a href={txUrl(a.hash)} rel="noreferrer">Seiscan</a></>) : null}</small>
            </span>
            <span className="fv">
              {a.asset && a.amount ? <span className={`fa ${dir}`}>{dir === "in" ? "+" : dir === "out" ? "−" : ""}{fmt(BigInt(a.amount), a.asset)} <span className="sym">{chainAssetSymbol((a.chain ?? "sei") as ChainKey, a.asset)}</span></span> : null}
              {st ? <span className={`pill ${tone}`}>{st}</span> : <span className="fch">{CHAIN_NAME[(a.chain ?? "sei") as ChainChoice]}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
