"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import type { ScanResult } from "@batin/sdk";
import { decodeAddress } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { Top, AssetSeg, useToast, short, TokenLogo, ChainMark } from "./ui";
import { IconCheck, IconDownload, IconEye, IconFile, IconLink, IconPlus, IconWarn, IconX } from "./icons";
import { ASSETS, txUrl, baseTxUrl, elysiumTxUrl, bnbTxUrl, celoTxUrl, robinhoodTxUrl, stellarTxUrl, chainAssets, chainAsset, chainAssetSymbol, type AssetId } from "@/lib/config";
import { getStellarAdapter } from "@/lib/wallet/stellar-adapter";
import { combine, createLink, createLinkBase, createLinkElysium, createLinkBnb, createLinkCelo, createLinkRobinhood, explain, fmt, noteCount, payAddress, sendBase, sendElysium, sendBnb, sendCelo, sendRobinhood } from "@/lib/wallet/engine";
import { phoneLookupId, verifyHandleRecord, verifyPhoneRecord, normalizePhone } from "@batin/sdk";
import { checkDirectoryRecord, confirmPin } from "@/lib/wallet/redirection";
import {
  capBlock, duePayday, editorLines, firstUnpayable, linesToCsv, onPayrollRunning, parsePayroll, paydayText, payrollCursor, payrollLiveId, payrollRunning, payrollStopRequested,
  requestPayrollStop, resultsCsv, runTotal, setPayrollRun, PAYROLL_CAP,
  encodePayslip, payslipFor, payslipText, payslipMessage,
  type EditorLine, type PayrollBook, type PayrollChain, type PayrollRow, type PayrollRun, type PayrollSchedule, type StoredLine,
} from "@/lib/wallet/payroll";

const EXAMPLE = "name,address,amount\nAda,$ada,10\nBo,,10\n";
export const PAYROLL_CHAINS: { id: PayrollChain; label: string; mock?: boolean }[] = [
  { id: "sei", label: "Sei" },
  { id: "base", label: "Base Sepolia" },
  { id: "stellar", label: "Stellar testnet" },
  { id: "elysium", label: "Elysium testnet", mock: true },
  { id: "bnb", label: "BNB testnet", mock: true },
  { id: "celo", label: "Celo Sepolia" },
  { id: "robinhood", label: "Robinhood testnet", mock: true },
];
const chainTxUrl = (chain: PayrollChain | undefined, hash: string) =>
  chain === "base" ? baseTxUrl(hash) : chain === "elysium" ? elysiumTxUrl(hash) : chain === "bnb" ? bnbTxUrl(hash) : chain === "celo" ? celoTxUrl(hash) : chain === "robinhood" ? robinhoodTxUrl(hash) : chain === "stellar" ? stellarTxUrl(hash) : txUrl(hash);

/** Resolve a $handle/+phone row to a batin1 + the name to confirm. Verified
 *  phone entries only; registration stays off in production until SMS. */
async function resolveRecipient(row: PayrollRow): Promise<{ address: string; displayName?: string; fingerprint?: string }> {
  // Directory rows are verified on-device (view-key signature + pin).
  // A changed pin or an unsigned record this device has never confirmed
  // fails closed: payroll must not silently pay a redirected name.
  const gate = (kind: "handle" | "phone", key: string, address: string, verify: () => boolean) => {
    const check = checkDirectoryRecord(kind, key, address, verify);
    if (check.pin.status === "changed") {
      throw new Error(`${row.name}: ${row.address} now resolves to a different address (fingerprint ${check.fingerprint}, was ${check.pin.oldFingerprint}). Nothing was paid. Confirm the new address with them, then re-check it under Pay by handle/phone.`);
    }
    if (!check.verified && check.pin.status !== "same") {
      throw new Error(`${row.name}: ${row.address} has an unsigned directory record (fingerprint ${check.fingerprint}). Nothing was paid. Check it under Pay by handle/phone and confirm the fingerprint with them first.`);
    }
    confirmPin(kind, key, address);
    return check.fingerprint;
  };
  if (row.kind === "handle") {
    const r = await fetch("/api/handle/v1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "lookup", handle: row.address }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${row.name}: ${j.error || "handle lookup failed"} Leave the address blank to send a claim link instead.`);
    const fingerprint = gate("handle", j.handle, j.address, () => verifyHandleRecord(j.handle, j.displayName, j.address, j.sig));
    return { address: j.address, displayName: j.displayName, fingerprint };
  }
  if (row.kind === "phone") {
    const id = await phoneLookupId(row.address.replace(/[\s()-]/g, ""));
    const r = await fetch("/api/phone/v1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "lookup", id }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${row.name}: ${j.error || "phone lookup failed"}`);
    const fingerprint = gate("phone", normalizePhone(row.address), j.address, () => verifyPhoneRecord(id, j.address, j.sig));
    return { address: j.address, fingerprint };
  }
  return { address: row.address };
}

function checkAddress(address: string): string | null {
  try { decodeAddress(address); return null; } catch { return "That isn't a valid batin1 address."; }
}

function notesOf(st: ScanResult | null, asset: AssetId): bigint[] {
  if (!st) return [];
  return st.notes
    .filter((n) => !n.spent && n.kind === "note" && n.note.tokenId === BigInt(asset) && n.note.amount > 0n)
    .map((n) => n.note.amount);
}

function download(filename: string, text: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function lineLabel(l: StoredLine, active: boolean, prove: string | null): string {
  if (active) return prove ? `Proving · ${prove}` : "Proving on this device";
  if (l.status === "pending") return "Waiting";
  if (l.status === "paid") return "Paid";
  if (l.status === "link") return "Claim link ready";
  if (l.status === "failed") return l.error ?? "Stopped";
  return "Not sent";
}

/**
 * Payroll, and its personal cut: `lite` is "pay several people" in the personal wallet. Same list,
 * same private payments one by one, same checks. No employer, payday, payslips or CSV, and its
 * own list, so it never mixes with the business payroll.
 */
/** True inside "pay several people": no payslips. */
const LiteCtx = createContext(false);

export function Payroll(props: { back?: () => void; lite?: boolean }) {
  return <LiteCtx.Provider value={!!props.lite}><PayrollInner {...props} /></LiteCtx.Provider>;
}

function PayrollInner({ back, lite = false }: { back?: () => void; lite?: boolean }) {
  const wallet = useWallet();
  const w = lite ? { ...wallet, payroll: wallet.split, savePayroll: wallet.saveSplit } : wallet;
  const [toast, say] = useToast();
  const [lines, setLines] = useState<EditorLine[]>(() => editorLines(w.payroll.draft));
  const [asset, setAsset] = useState<AssetId>(w.payroll.asset);
  const [chain, setChain] = useState<PayrollChain>(w.payroll.chain ?? "sei");
  const [employer, setEmployer] = useState(w.payroll.employer ?? "");
  const [period, setPeriod] = useState(w.payroll.period ?? "");
  const [resolved, setResolved] = useState<Record<number, { address: string; displayName?: string; fingerprint?: string }>>({});
  const [resolving, setResolving] = useState(false);
  const [schedule, setSchedule] = useState<PayrollSchedule | null>(w.payroll.schedule ?? null);
  const [pub, setPub] = useState(false);
  const [combining, setCombining] = useState(false);
  const [review, setReview] = useState(false);
  const [, bump] = useState(0);
  const bookRef = useRef(w.payroll);
  const saveRef = useRef(w.savePayroll);
  const q = useRef(Promise.resolve());
  saveRef.current = w.savePayroll;
  useEffect(() => { bookRef.current = w.payroll; }, [w.payroll]);
  useEffect(() => onPayrollRunning(() => bump((n) => n + 1)), []);

  const persist = useCallback((mut: (b: PayrollBook) => PayrollBook) => {
    const run = q.current.then(async () => {
      const next = mut(bookRef.current);
      if (next === bookRef.current) return;
      bookRef.current = next;
      await saveRef.current(next);
    });
    q.current = run.then(() => {}, () => {});
    return run;
  }, []);

  const csv = linesToCsv(lines);
  const scheduleKey = JSON.stringify(schedule);
  useEffect(() => {
    const t = setTimeout(() => {
      void persist((b) => {
        const same = b.draft === csv && b.asset === asset && (b.chain ?? "sei") === chain && (b.employer ?? "") === employer && (b.period ?? "") === period && JSON.stringify(b.schedule ?? null) === scheduleKey;
        return same ? b : { ...b, draft: csv, asset, chain, employer, period, schedule };
      });
    }, 400);
    return () => clearTimeout(t);
  }, [csv, asset, chain, employer, period, schedule, scheduleKey, persist]);

  const payAsset: AssetId = chainAsset(chain, asset)?.asset ?? chainAssets(chain)[0].asset;
  const parsed = parsePayroll(csv, ASSETS[payAsset].decimals, checkAddress);
  const rows = parsed.rows;
  const bad = rows.some((r) => r.error);
  const sum = rows.reduce((s, r) => s + (r.error ? 0n : r.base), 0n);
  const chainState = chain === "base" ? w.baseState : chain === "elysium" ? w.elysiumState : chain === "bnb" ? w.bnbState : chain === "celo" ? w.celoState : chain === "robinhood" ? w.robinhoodState : w.state;
  const notes = notesOf(chainState, payAsset);
  // Stellar USDC is 7dp in-pool; payroll amounts stay 6dp like every chain.
  const have = chain === "stellar"
    ? (w.stellarBalance ? w.stellarBalance.usdc / 10n : 0n)
    : notes.reduce((s, n) => s + n, 0n);
  const shortfall = rows.length > 0 && sum > have;
  const overCap = schedule ? capBlock(schedule.cap, sum, ASSETS[payAsset].decimals) : null;
  const dueOn = schedule ? duePayday(schedule) : null;
  const stuckAt = chain !== "stellar" && !parsed.fileError && !bad && !shortfall && rows.length ? firstUnpayable(notes, rows.map((r) => r.base)) : null;
  const stellarTooBig = chain === "stellar" && !!w.stellarBalance && rows.some((r) => !r.error && r.base * 10n > w.stellarBalance!.maxSpendable.USDC);
  const sym = chainAssetSymbol(chain, payAsset);
  const live = payrollLiveId();
  const running = payrollRunning();
  const cursor = payrollCursor();
  const liveRun = live ? w.payroll.runs.find((r) => r.id === live) ?? null : null;

  const saveRun = (run: PayrollRun) => persist((b) => ({
    ...b,
    runs: [run, ...b.runs.filter((x) => x.id !== run.id)].slice(0, 20),
  }));

  const execute = async (run: PayrollRun) => {
    if (payrollRunning()) return;
    const first = run.lines.findIndex((l) => l.status !== "paid" && l.status !== "link");
    const payAsset = run.asset;
    setPayrollRun(run.id, first < 0 ? 0 : first, true);
    await saveRun(run);
    const runChain = run.chain ?? "sei";
    const wallet = runChain === "base" ? w.baseWallet : runChain === "elysium" ? w.elysiumWallet : runChain === "bnb" ? w.bnbWallet : runChain === "celo" ? w.celoWallet : runChain === "robinhood" ? w.robinhoodWallet : w.wallet;
    if (!wallet && runChain !== "stellar") { setPayrollRun(null, -1); return; }
    let relayer: Hex | null = null;
    try { if (runChain === "sei") relayer = (w.relayer ?? (await w.getRelayer())).relayer; }
    catch (e) {
      run.stopped = explain(e).message;
      run.lines = run.lines.map((l) => l.status === "pending" ? { ...l, status: "skipped" } : l);
      await saveRun(run);
      setPayrollRun(null, -1);
      return;
    }
    for (let i = 0; i < run.lines.length; i++) {
      const row = run.lines[i];
      if (row.status === "paid" || row.status === "link") continue;
      if (payrollStopRequested()) {
        run.stopped = "Stopped on this device. People already paid stay paid.";
        for (let j = i; j < run.lines.length; j++) {
          if (run.lines[j].status === "pending" || run.lines[j].status === "failed") run.lines[j] = { ...run.lines[j], status: "skipped" };
        }
        break;
      }
      setPayrollRun(run.id, i);
      try {
        const amount = BigInt(row.base);
        const dest = row.resolvedAddress || (row.kind === "address" || !row.kind ? row.address : "");
        if (runChain === "stellar") {
          if (!w.address) throw new Error("Wallet is locked.");
          const ctx = { batinAddress: w.address };
          const quote = await getStellarAdapter().quoteSendFromStellar({
            ctx, asset: "USDC", amount: amount * 10n,
            destination: dest ? { kind: "private", chain: "stellar", batinAddress: dest } : { kind: "link" },
          });
          const r = await getStellarAdapter().executeSendFromStellar({ ctx, quote });
          if (r.status !== "sent") throw new Error(`Stellar payment ${r.status}.`);
          run.lines[i] = { ...row, status: dest ? "paid" : "link", hash: r.stellarTxHash, url: r.linkUrl, error: undefined };
          await w.log({ kind: dest ? "payment" : "link", asset: payAsset, amount: row.base, hash: r.stellarTxHash, chain: "stellar", to: dest ? (row.resolvedName || short(dest, 5)) : undefined, note: `${lite ? "paid with others" : "payroll"}: ${row.name}`, link: r.linkUrl });
          w.refreshStellar();
        } else if (dest) {
          const r = runChain === "base" ? await sendBase(wallet!, amount, dest, () => {}, payAsset)
            : runChain === "elysium" ? await sendElysium(wallet!, amount, dest, () => {}, payAsset)
            : runChain === "bnb" ? await sendBnb(wallet!, amount, dest, () => {}, payAsset)
            : runChain === "celo" ? await sendCelo(wallet!, amount, dest, () => {}, payAsset)
            : runChain === "robinhood" ? await sendRobinhood(wallet!, amount, dest, () => {}, payAsset)
            : await payAddress(wallet!, relayer!, payAsset, amount, dest, () => {});
          run.lines[i] = { ...row, status: "paid", hash: r.hash, error: undefined };
          await w.log({ kind: "payment", asset: payAsset, amount: row.base, hash: r.hash, chain: runChain, to: row.resolvedName || short(dest, 5), note: `${lite ? "paid with others" : "payroll"}: ${row.name}` });
        } else {
          const r = runChain === "base" ? await createLinkBase(wallet!, amount, () => {}, payAsset)
            : runChain === "elysium" ? await createLinkElysium(wallet!, amount, () => {}, payAsset)
            : runChain === "bnb" ? await createLinkBnb(wallet!, amount, () => {}, payAsset)
            : runChain === "celo" ? await createLinkCelo(wallet!, amount, () => {}, payAsset)
            : runChain === "robinhood" ? await createLinkRobinhood(wallet!, amount, () => {}, payAsset)
            : await createLink(wallet!, relayer!, payAsset, amount, () => {});
          run.lines[i] = { ...row, status: "link", hash: r.hash, url: r.url, error: undefined };
          await w.log({ kind: "link", asset: payAsset, amount: row.base, hash: r.hash, chain: runChain, note: `${lite ? "paid with others" : "payroll"}: ${row.name}` });
        }
        if (runChain === "base") w.refreshBase(); else if (runChain === "elysium") w.refreshElysium(); else if (runChain === "bnb") w.refreshBnb(); else if (runChain === "celo") w.refreshCelo(); else if (runChain === "robinhood") w.refreshRobinhood(); else w.refresh();
      } catch (e) {
        const message = explain(e).message;
        run.lines[i] = { ...row, status: "failed", error: message };
        for (let j = i + 1; j < run.lines.length; j++) {
          if (run.lines[j].status === "pending") run.lines[j] = { ...run.lines[j], status: "skipped" };
        }
        run.stopped = message;
        await saveRun(run);
        setPayrollRun(null, -1);
        return;
      }
      await saveRun(run);
    }
    if (!run.stopped) run.stopped = undefined;
    await saveRun(run);
    setPayrollRun(null, -1);
  };

  const start = () => {
    if (parsed.fileError || bad || !rows.length || stuckAt !== null || sum > have || overCap) return;
    if (schedule && dueOn) {
      const settled: PayrollSchedule = { ...schedule, settledOn: dueOn };
      setSchedule(settled);
    }
    const run: PayrollRun = {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      asset: payAsset,
      chain,
      employer: employer.trim(),
      period: period.trim(),
      lines: rows.map((r) => ({
        line: r.line, name: r.name, address: r.address, kind: r.kind, amount: r.amount, base: r.base.toString(), status: "pending" as const,
        resolvedAddress: resolved[r.line]?.address, resolvedName: resolved[r.line]?.displayName,
      })),
    };
    void execute(run);
  };

  const resume = (run: PayrollRun) => {
    const lines = run.lines.map((l) => (
      l.status === "failed" || l.status === "skipped" ? { ...l, status: "pending" as const, error: undefined } : l
    ));
    void execute({ ...run, lines, stopped: undefined });
  };

  const doCombine = async () => {
    if (combining) return;
    setCombining(true);
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; }
    catch (e) { setCombining(false); say(explain(e).message); return; }
    try {
      const r = await combine(w.wallet!, relayer, asset, () => {});
      await w.log({ kind: "combine", asset, hash: r.hash });
      w.refresh();
      say("Combined two notes.");
    } catch (e) { say(explain(e).message); }
    finally { setCombining(false); }
  };

  if (running && liveRun) {
    const done = liveRun.lines.filter((l) => l.status === "paid" || l.status === "link").length;
    const total = liveRun.lines.length;
    return (
      <>
        <Top title={lite ? "Paying several people" : "Pay a team"} />
        <div className="app-col"><div className="screen pay">
          <section className="pay-run" aria-live="polite">
            <p className="label">Paying privately</p>
            <p className="pay-run-n"><b>{done}</b> of {total} paid</p>
            <span className="meter big" role="progressbar" aria-label="People paid" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <i style={{ width: `${Math.max(4, Math.round((done / Math.max(1, total)) * 100))}%` }} />
            </span>
            <p className="pay-run-note">Each person is one proof on this device. Keep this page open until it finishes.</p>
          </section>
          <People lines={liveRun.lines} asset={liveRun.asset} pub={false} active={cursor} prove={w.prove?.label ?? null} say={say} run={liveRun} />
          <button className="btn ghost block" type="button" onClick={() => requestPayrollStop()} disabled={payrollStopRequested()}>
            {payrollStopRequested() ? "Stopping after this payment" : "Stop after this payment"}
          </button>
          <p className="tiny">Stopping waits for the payment already proving. People already paid stay paid.</p>
        </div></div>
        {toast}
      </>
    );
  }

  const finished = w.payroll.runs[0];
  const blockers = [
    parsed.fileError && parsed.fileError !== "Add at least one person." ? parsed.fileError : null,
    bad ? "Fix the rows marked in red before paying." : null,
    !parsed.fileError && !bad && shortfall ? `This list is ${fmt(sum, payAsset)} ${sym}. Your private balance on this chain is ${fmt(have, payAsset)} ${sym}.` : null,
    chain === "stellar" && !w.stellarBalance ? "Stellar balance hasn't synced yet. Open Home, let it sync, then come back." : null,
    stellarTooBig ? "One payment is bigger than a single Stellar payment can cover right now. Split it into two, or add a larger amount first." : null,
    stuckAt !== null ? `${rows[stuckAt].name || "One person"} needs more than one payment can cover at that point in the list. Put smaller payments first, ${chain === "sei" && noteCount(w.state ?? undefined, asset) > 2 ? "or tap Get it ready." : "or split that payment in two."}` : null,
    overCap,
  ].filter(Boolean) as string[];
  const canPay = !parsed.fileError && !bad && !!rows.length && stuckAt === null && !stellarTooBig && sum <= have && !overCap && (chain === "stellar" ? !!w.stellarBalance : !!chainState) && !running;
  const links = rows.filter((r) => !r.error && r.kind === "link").length;

  if (review && canPay) {
    return (
      <>
        <Top title="Review" onBack={() => setReview(false)} />
        <div className="app-col"><div className="screen pay">
          <section className="pay-total vault">
            <p className="label">You're paying</p>
            <p className="pay-total-n"><TokenLogo a={payAsset} size={32} /><span>{fmt(sum, payAsset)}</span><small>{sym}</small></p>
            <dl className="pay-kv">
              <div><dt>Chain</dt><dd><ChainMark chain={chain} size={18} /> {PAYROLL_CHAINS.find((c) => c.id === chain)?.label}</dd></div>
              <div><dt>People</dt><dd>{rows.length}</dd></div>
              <div><dt>To private balance</dt><dd>{rows.length - links}</dd></div>
              <div><dt>By claim link</dt><dd>{links}</dd></div>
              <div className="wide"><dt>Left in your private balance</dt><dd>{fmt(have - sum, payAsset)} {sym}</dd></div>
            </dl>
          </section>
          <ul className="people">
            {rows.map((r, i) => (
              <li key={`${r.line}-${i}`}>
                <span className="pp-av" aria-hidden="true">{(r.name || "?").slice(0, 1).toUpperCase()}</span>
                <span className="pp-t"><b>{r.name || "No name"}</b><small>{r.kind === "link" ? "Gets a claim link. No wallet needed first" : resolved[r.line]?.displayName ? `Confirmed: ${resolved[r.line].displayName} (${r.address}) · ${resolved[r.line].fingerprint ?? ""}` : r.kind === "phone" ? `Verified number ${r.address} · ${resolved[r.line]?.fingerprint ?? ""}` : short(r.address, 6)}</small></span>
                <span className="pp-v">{r.amount} <small>{sym}</small></span>
              </li>
            ))}
          </ul>
          <p className="tiny">{lite ? "Each person gets their own private payment, with no name and no amount on-chain. Nobody sees what the others got. A claim link is cash: send it only to that person." : <>Each person is a private transfer with no name and no amount on-chain. Staff cannot see each other\u2019s pay. A claim link is cash: share it and the payslip only with that person.</>}</p>
          <div className="pay-cta">
            <button className="btn block" type="button" onClick={() => { setReview(false); start(); }}>Pay {rows.length} {rows.length === 1 ? "person" : "people"}</button>
          </div>
        </div></div>
        {toast}
      </>
    );
  }

  return (
    <>
      <Top title={lite ? "Pay several people" : "Pay a team"} onBack={back} />
      <div className="app-col"><div className="screen pay">
        {lite ? <p className="intro">Split a bill or pay helpers in one go. Nobody sees what the others got.</p> : <p className="intro">Pay your team privately. Each person gets a payslip, and nobody sees anyone else\u2019s pay.</p>}
        <div className="seg" role="group" aria-label="Payroll chain">
          {PAYROLL_CHAINS.map((c) => (
            <button key={c.id} type="button" aria-pressed={chain === c.id} onClick={() => { setChain(c.id); setResolved({}); }}><ChainMark chain={c.id} size={18} /> {c.label}</button>
          ))}
        </div>
        {chain !== "stellar" && chainAssets(chain).length > 1 ? <AssetSeg value={payAsset} assets={chainAssets(chain)} onChange={setAsset} /> : <p className="tiny">Paying {sym} from your private {PAYROLL_CHAINS.find((c) => c.id === chain)?.label} balance.{chain === "robinhood" ? " MockUSDG is test money." : chain === "elysium" || chain === "bnb" ? " MockUSDC is test money." : ""}{payAsset === 4 ? " cNGN is naira, not dollars." : ""}</p>}
        {lite ? null : <><div className="field"><label htmlFor="payroll-employer">Employer name on payslips</label>
          <input id="payroll-employer" className="input" placeholder="Your company or name" value={employer} onChange={(e) => setEmployer(e.target.value)} /></div>
        <div className="field"><label htmlFor="payroll-period">Pay period</label>
          <input id="payroll-period" className="input" placeholder="e.g. December 2026" value={period} onChange={(e) => setPeriod(e.target.value)} /></div></>}

        <section className="pay-sec" aria-labelledby="people-h">
          <div className="pay-head">
            <h3 id="people-h">People <span className="count">{rows.length}/{PAYROLL_CAP}</span></h3>
            <div className="pay-tools">
              {lite ? null : <label className="tool">
                <IconFile aria-hidden="true" /> Import CSV
                <input className="visually-hidden" type="file" accept=".csv,text/csv,text/plain" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setLines(editorLines(await f.text()));
                }} />
              </label>}
              {rows.length ? (
                <button type="button" className="tool" aria-pressed={pub} onClick={() => setPub((v) => !v)}><IconEye aria-hidden="true" /> {pub ? "My view" : "Public view"}</button>
              ) : <button type="button" className="tool" onClick={() => setLines(editorLines(EXAMPLE))}>Example</button>}
            </div>
          </div>
          {pub ? <p className="pay-pubnote" role="status">What the chain sees: one private transfer each. No names, no amounts.</p> : null}
          <PayTable
            lines={lines}
            rows={rows}
            asset={payAsset}
            pub={pub}
            onChange={(i, patch) => setLines((prev) => prev.map((r, j) => j === i ? { ...r, ...patch } : r))}
            onRemove={(i) => setLines((prev) => {
              const next = prev.filter((_, j) => j !== i);
              return next.length ? next : [{ name: "", address: "", amount: "" }];
            })}
            onAdd={() => setLines((prev) => prev.length >= PAYROLL_CAP ? prev : [...prev, { name: "", address: "", amount: "" }])}
          />
          {lite ? <p className="help">An address can be $handle, +phone, batin1… or blank for a claim link.</p> : <p className="help">CSV columns: name, address, amount. Address can be $handle, +phone, batin1\u2026 or blank for a claim link.</p>}
        </section>

        <section className="pay-sum" aria-label="Summary">
          <div><span>Total</span><b>{fmt(sum, payAsset)} <small>{sym}</small></b></div>
          <div><span>Your private balance</span><b>{fmt(have, payAsset)} <small>{sym}</small></b></div>
          <div><span>Payments</span><b>{rows.length}</b></div>
        </section>

        {blockers.length ? (
          <div className="notice rubric withicon" role="alert">
            <IconWarn width={20} height={20} aria-hidden="true" />
            <div className="blockers">{blockers.map((b) => <p key={b}>{b}</p>)}</div>
          </div>
        ) : null}

        {dueOn && schedule ? (
          <div className="notice" role="status">
            <p>{paydayText(schedule)}</p>
            <div className="row"><button className="btn ghost" type="button" onClick={() => setSchedule({ ...schedule, settledOn: dueOn })}>Skip this payday</button></div>
          </div>
        ) : null}

        {stuckAt !== null && chain === "sei" && noteCount(w.state ?? undefined, asset) > 2
          ? <button className="btn block" type="button" onClick={doCombine} disabled={combining}>{combining ? "Getting it ready…" : "Get it ready"}</button>
          : <button className="btn block" type="button" disabled={!canPay || resolving} onClick={async () => {
              setResolving(true);
              try {
                const out: Record<number, { address: string; displayName?: string; fingerprint?: string }> = {};
                for (const r of rows) if (r.kind === "handle" || r.kind === "phone") out[r.line] = await resolveRecipient(r);
                setResolved(out);
                setReview(true);
              } catch (e) { say(explain(e).message); }
              finally { setResolving(false); }
            }}>{resolving ? "Checking handles and numbers…" : rows.length ? `Review ${rows.length} ${rows.length === 1 ? "payment" : "payments"}` : "Review"}</button>}

        {lite ? null : <Payday schedule={schedule} onChange={setSchedule} />}

        {finished && finished.lines.length ? (
          <>
            <div className="h-sec"><h3>Last run</h3></div>
            <RunCard run={finished} onResume={() => resume(finished)} say={say} />
          </>
        ) : null}
        {w.payroll.runs.length > 1 ? (
          <details className="more card-details">
            <summary>Earlier runs</summary>
            {w.payroll.runs.slice(1, 4).map((r) => <RunCard key={r.id} run={r} say={say} />)}
          </details>
        ) : null}
      </div></div>
      {toast}
    </>
  );
}

function Payday({ schedule, onChange }: { schedule: PayrollSchedule | null; onChange: (s: PayrollSchedule | null) => void }) {
  const every = schedule?.every ?? "off";
  const setEvery = (v: string) => {
    if (v === "off") { onChange(null); return; }
    onChange({
      every: v as PayrollSchedule["every"],
      weekday: schedule?.weekday ?? 1,
      monthDay: schedule?.monthDay ?? 1,
      onceOn: schedule?.onceOn ?? "",
      endOn: schedule?.endOn ?? "",
      cap: schedule?.cap ?? "",
      settledOn: schedule?.settledOn ?? "",
    });
  };
  return (
    <details className="more">
      <summary>Payday</summary>
      <div className="field">
        <label htmlFor="payday">Remind me</label>
        <select id="payday" className="input" value={every} onChange={(e) => setEvery(e.target.value)}>
          <option value="off">Don't remind me</option>
          <option value="week">Every week</option>
          <option value="two-weeks">Every two weeks</option>
          <option value="month">Every month</option>
          <option value="once">Once, on a date</option>
        </select>
        <p className="help">Saved on this phone. Batin reminds you, but never pays by itself.</p>
        {schedule?.every === "week" || schedule?.every === "two-weeks" ? (
          <select className="input" aria-label="Weekday" value={schedule.weekday} onChange={(e) => onChange({ ...schedule, settledOn: "", weekday: Number(e.target.value) })}>
            {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        ) : null}
        {schedule?.every === "month" ? (
          <label>Day of the month
            <input className="input" inputMode="numeric" value={schedule.monthDay} aria-label="Day of the month"
              onChange={(e) => {
                const n = Number(e.target.value);
                onChange({ ...schedule, settledOn: "", monthDay: Number.isInteger(n) ? Math.min(28, Math.max(1, n)) : 1 });
              }} />
          </label>
        ) : null}
        {schedule?.every === "once" ? (
          <label>Date
            <input className="input" type="date" value={schedule.onceOn} onChange={(e) => onChange({ ...schedule, settledOn: "", onceOn: e.target.value })} />
          </label>
        ) : null}
        {schedule ? (
          <>
            <label>Cap for one run, optional
              <input className="input" inputMode="decimal" placeholder="No cap" value={schedule.cap} aria-label="Cap for one run"
                onChange={(e) => onChange({ ...schedule, cap: e.target.value })} />
            </label>
            {schedule.every !== "once" ? (
              <label>End date, optional
                <input className="input" type="date" value={schedule.endOn} onChange={(e) => onChange({ ...schedule, endOn: e.target.value })} />
              </label>
            ) : null}
            <p className="help">{paydayText(schedule)} Paying the list a second time pays everyone on it again.</p>
          </>
        ) : null}
      </div>
    </details>
  );
}

function rowError(lines: EditorLine[], rows: PayrollRow[], i: number): string | undefined {
  let k = 0;
  for (let j = 0; j < lines.length; j++) {
    const line = lines[j];
    const filled = !!(line.name.trim() || line.address.trim() || line.amount.trim());
    if (!filled) continue;
    if (j === i) return rows[k]?.error;
    k++;
  }
  return undefined;
}

function PayTable({ lines, rows, asset, pub, onChange, onRemove, onAdd }: {
  lines: EditorLine[];
  rows: PayrollRow[];
  asset: AssetId;
  pub: boolean;
  onChange: (i: number, patch: Partial<EditorLine>) => void;
  onRemove: (i: number) => void;
  onAdd: () => void;
}) {
  const sym = ASSETS[asset].symbol;
  return (
    <ol className="payrows">
      {lines.map((line, i) => {
        const err = rowError(lines, rows, i);
        const filled = !!(line.name.trim() || line.address.trim() || line.amount.trim());
        if (pub && !filled) return null;
        if (pub) return (
          <li key={i} className="payrow pub">
            <span className="pr-n" aria-hidden="true">{i + 1}</span>
            <span className="pr-pub"><b>Private transfer</b><small>No name · no address</small></span>
            <span className="pr-hidden">Hidden</span>
          </li>
        );
        return (
          <li key={i} className={err ? "payrow bad" : "payrow"}>
            <span className="pr-n" aria-hidden="true">{i + 1}</span>
            <div className="pr-grid">
              <input className="pr-name" aria-label={`Name for row ${i + 1}`} value={line.name} autoCapitalize="words" autoCorrect="off"
                placeholder="Name" onChange={(e) => onChange(i, { name: e.target.value })} />
              <label className="pr-amt">
                <input className="num" inputMode="decimal" aria-label={`Amount for row ${i + 1}`} value={line.amount} placeholder="0"
                  onChange={(e) => onChange(i, { amount: e.target.value })} />
                <span aria-hidden="true">{sym}</span>
              </label>
              <input className="pr-addr mono" aria-label={`Address for row ${i + 1}`} value={line.address} placeholder="$handle, +phone, batin1… or blank for a link"
                autoCapitalize="off" autoCorrect="off" spellCheck={false}
                onChange={(e) => onChange(i, { address: e.target.value })} />
              {err ? <p className="pr-why" role="alert"><IconWarn width={14} height={14} aria-hidden="true" /> {err}</p> : null}
            </div>
            <button className="pr-x" type="button" aria-label={`Remove row ${i + 1}`} onClick={() => onRemove(i)}><IconX width={18} height={18} /></button>
          </li>
        );
      })}
      {pub ? null : (
        <li className="payrow add">
          <button className="pr-add" type="button" onClick={onAdd} disabled={lines.length >= PAYROLL_CAP}><IconPlus width={18} height={18} aria-hidden="true" /> Add a person</button>
        </li>
      )}
    </ol>
  );
}

const STATUS_TONE: Record<string, "ok" | "wait" | "bad" | "mute" | "live"> = { paid: "ok", link: "wait", failed: "bad", pending: "mute", skipped: "mute" };

function People({ lines, asset, pub, active, prove, say, run }: { lines: StoredLine[]; asset: AssetId; pub: boolean; active: number; prove: string | null; say: (m: string) => void; run?: PayrollRun }) {
  return (
    <ul className="people" aria-live="polite">
      {lines.map((l, i) => {
        const live = active === i;
        const tone = live ? "live" : STATUS_TONE[l.status] ?? "mute";
        return (
          <li key={`${l.line}-${i}`} className={live ? "live" : undefined}>
            <span className={`pp-av ${tone}`} aria-hidden="true">{l.status === "paid" ? <IconCheck width={16} height={16} /> : live ? <i className="spin-dot" /> : (pub ? "·" : (l.name || "?").slice(0, 1).toUpperCase())}</span>
            <span className="pp-t">
              <b>{pub ? "Private transfer" : l.name || "No name"}</b>
              <small>
                {tone === "bad" ? "Not paid" : lineLabel(l, live, prove)}
                {l.hash ? <> · <a href={chainTxUrl(run?.chain, l.hash)}>Explorer</a></> : null}
              </small>
            </span>
            <span className="pp-v">{pub ? "Hidden" : <>{l.amount} <small>{ASSETS[asset].symbol}</small></>}</span>
            {tone === "bad" && l.error ? <span className="pp-err">{l.error}</span> : null}
            {l.url ? <span className="pp-x"><LinkShare url={l.url} name={l.name} say={say} /></span> : null}
            {run && (l.status === "paid" || l.status === "link") ? <span className="pp-x"><PayslipShare run={run} line={l} say={say} /></span> : null}
          </li>
        );
      })}
    </ul>
  );
}

function LinkShare({ url, name, say }: { url: string; name: string; say: (m: string) => void }) {
  return (
    <button className="btn ghost sm" type="button" onClick={async () => {
      const nav: Navigator & { share?: (d: ShareData) => Promise<void> } = navigator;
      if (nav.share) {
        try { await nav.share({ url, title: `Pay for ${name}` }); return; } catch { /* copy below */ }
      }
      try { await navigator.clipboard.writeText(url); say("Copied. This link is cash. Send it only to them."); }
      catch { say("Couldn't copy. The results file has the link."); }
    }}><IconLink width={16} height={16} aria-hidden="true" /> Share claim link</button>
  );
}

function PayslipShare({ run, line, say }: { run: PayrollRun; line: StoredLine; say: (m: string) => void }) {
  const lite = useContext(LiteCtx);
  const w = useWallet();
  if (lite) return null;
  const sym = run.chain === "robinhood" ? "MockUSDG" : run.chain === "elysium" || run.chain === "bnb" ? "MockUSDC" : ASSETS[run.asset].symbol;
  const slip = payslipFor(run, line, sym);
  if (!slip) return null;
  // Sign with the employer's view key so the slip cannot be forged by
  // editing the link (the checksum alone is public and recomputable).
  if (w.address) {
    slip.employerAddress = w.address;
    try { slip.sig = w.signPayslip(payslipMessage(slip)); } catch { slip.sig = undefined; }
  }
  const url = `${location.origin}/payslip#${encodePayslip(slip)}`;
  return (
    <button className="btn ghost sm" type="button" onClick={async () => {
      const nav: Navigator & { share?: (d: ShareData) => Promise<void> } = navigator;
      if (nav.share) {
        try { await nav.share({ url, title: `Payslip for ${line.name}`, text: payslipText(slip) }); return; } catch { /* copy below */ }
      }
      try { await navigator.clipboard.writeText(url); say(`Payslip link copied. It shows only ${line.name}\u2019s pay.`); }
      catch { say("Couldn't copy the payslip link."); }
    }}><IconFile width={16} height={16} aria-hidden="true" /> Share payslip</button>
  );
}

function RunCard({ run, onResume, say }: { run: PayrollRun; onResume?: () => void; say: (m: string) => void }) {
  const { paid, count } = runTotal(run.lines);
  const rest = run.lines.some((l) => l.status === "failed" || l.status === "skipped");
  const when = new Date(run.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const all = count === run.lines.length;
  return (
    <section className="runcard">
      <div className="rc-head">
        <div>
          <p className="rc-when">{when}</p>
          <p className="rc-total"><ChainMark chain={run.chain ?? "sei"} size={20} /> {fmt(paid, run.asset)} <small>{run.chain === "robinhood" ? "MockUSDG" : run.chain === "elysium" || run.chain === "bnb" ? "MockUSDC" : ASSETS[run.asset].symbol}</small></p>
        </div>
        <span className={`pill ${all ? "ok" : "wait"}`}>{count} of {run.lines.length} paid</span>
      </div>
      {run.stopped ? <p className="rc-stop"><IconWarn width={16} height={16} aria-hidden="true" /> {run.stopped}</p> : null}
      <People lines={run.lines} asset={run.asset} pub={false} active={-1} prove={null} say={say} run={run} />
      {run.lines.some((l) => l.url) ? <p className="tiny">Unclaimed links are cash. Share each one only with its person.</p> : null}
      <div className="rc-actions">
        {rest && onResume ? <button className="btn sm" type="button" onClick={onResume}>Pay the rest</button> : null}
        <button className="btn ghost sm" type="button" onClick={() => { download(`batin-payroll-${run.id.slice(0, 8)}.csv`, resultsCsv(run)); say("Saved on this device. Links in that file can be claimed by anyone who reads it."); }}><IconDownload width={16} height={16} aria-hidden="true" /> Results file</button>
      </div>
    </section>
  );
}
