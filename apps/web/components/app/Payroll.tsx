"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import type { ScanResult } from "@batin/sdk";
import { decodeAddress } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { Top, AssetSeg, useToast, short } from "./ui";
import { ASSETS, txUrl, type AssetId } from "@/lib/config";
import { combine, createLink, explain, fmt, hiddenBalance, noteCount, payAddress } from "@/lib/wallet/engine";
import {
  capBlock, duePayday, editorLines, firstUnpayable, linesToCsv, onPayrollRunning, parsePayroll, paydayText, payrollCursor, payrollLiveId, payrollRunning, payrollStopRequested,
  requestPayrollStop, resultsCsv, runTotal, setPayrollRun, PAYROLL_CAP,
  type EditorLine, type PayrollBook, type PayrollRow, type PayrollRun, type PayrollSchedule, type StoredLine,
} from "@/lib/wallet/payroll";

const EXAMPLE = "name,address,amount\nAda,,10\nBo,,10\n";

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
  if (active) return prove ? `Proving · ${prove}` : "Proving on this phone";
  if (l.status === "pending") return "Waiting";
  if (l.status === "paid") return "Paid";
  if (l.status === "link") return "Claim link ready";
  if (l.status === "failed") return l.error ?? "Stopped";
  return "Not sent";
}

export function Payroll({ back }: { back: () => void }) {
  const w = useWallet();
  const [toast, say] = useToast();
  const [lines, setLines] = useState<EditorLine[]>(() => editorLines(w.payroll.draft));
  const [asset, setAsset] = useState<AssetId>(w.payroll.asset);
  const [schedule, setSchedule] = useState<PayrollSchedule | null>(w.payroll.schedule ?? null);
  const [pub, setPub] = useState(false);
  const [combining, setCombining] = useState(false);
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
        const same = b.draft === csv && b.asset === asset && JSON.stringify(b.schedule ?? null) === scheduleKey;
        return same ? b : { ...b, draft: csv, asset, schedule };
      });
    }, 400);
    return () => clearTimeout(t);
  }, [csv, asset, schedule, scheduleKey, persist]);

  const parsed = parsePayroll(csv, ASSETS[asset].decimals, checkAddress);
  const rows = parsed.rows;
  const bad = rows.some((r) => r.error);
  const sum = rows.reduce((s, r) => s + (r.error ? 0n : r.base), 0n);
  const notes = notesOf(w.state, asset);
  const have = notes.reduce((s, n) => s + n, 0n);
  const shortfall = rows.length > 0 && sum > have;
  const overCap = schedule ? capBlock(schedule.cap, sum, ASSETS[asset].decimals) : null;
  const dueOn = schedule ? duePayday(schedule) : null;
  const stuckAt = !parsed.fileError && !bad && !shortfall && rows.length ? firstUnpayable(notes, rows.map((r) => r.base)) : null;
  const sym = ASSETS[asset].symbol;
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
    const wallet = w.wallet;
    if (!wallet) { setPayrollRun(null, -1); return; }
    let relayer: Hex;
    try { relayer = (w.relayer ?? (await w.getRelayer())).relayer; }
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
        run.stopped = "Stopped on this phone. People already paid stay paid.";
        for (let j = i; j < run.lines.length; j++) {
          if (run.lines[j].status === "pending" || run.lines[j].status === "failed") run.lines[j] = { ...run.lines[j], status: "skipped" };
        }
        break;
      }
      setPayrollRun(run.id, i);
      try {
        const amount = BigInt(row.base);
        if (row.address) {
          const r = await payAddress(wallet, relayer, payAsset, amount, row.address, () => {});
          run.lines[i] = { ...row, status: "paid", hash: r.hash, error: undefined };
          await w.log({ kind: "payment", asset: payAsset, amount: row.base, hash: r.hash, to: short(row.address, 5), note: `payroll: ${row.name}` });
        } else {
          const r = await createLink(wallet, relayer, payAsset, amount, () => {});
          run.lines[i] = { ...row, status: "link", hash: r.hash, url: r.url, error: undefined };
          await w.log({ kind: "link", asset: payAsset, amount: row.base, hash: r.hash, note: `payroll: ${row.name}` });
        }
        w.refresh();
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
      asset,
      lines: rows.map((r) => ({ line: r.line, name: r.name, address: r.address, amount: r.amount, base: r.base.toString(), status: "pending" })),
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
    return (
      <>
        <Top title="Pay a team" />
        <div className="app-col"><div className="screen">
          <h2>Paying {done} of {liveRun.lines.length}</h2>
          <p className="intro">Each person is a private transfer. Stay on this page until it finishes. Stopping waits for the payment already proving.</p>
          <People lines={liveRun.lines} asset={liveRun.asset} pub={false} active={cursor} prove={w.prove?.label ?? null} say={say} />
          <button className="btn ghost block" type="button" onClick={() => requestPayrollStop()} disabled={payrollStopRequested()}>
            {payrollStopRequested() ? "Stopping after this payment" : "Stop after this payment"}
          </button>
        </div></div>
        {toast}
      </>
    );
  }

  const finished = w.payroll.runs[0];
  return (
    <>
      <Top title="Pay a team" onBack={back} />
      <div className="app-col"><div className="screen">
        <p className="intro">Fill in the table. Batin pays each person from your hidden balance, one at a time. The chain shows a private transfer for each, with no name and no amount. Leave the address blank and that person gets a claim link.</p>
        <AssetSeg value={asset} onChange={setAsset} />
        <div className="field">
          <span className="lab">People</span>
          <div className="chips">
            <label className="chip">Upload CSV
              <input className="visually-hidden" type="file" accept=".csv,text/csv,text/plain" onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                setLines(editorLines(await f.text()));
              }} />
            </label>
            <button type="button" className="chip" onClick={() => setLines(editorLines(EXAMPLE))}>Example</button>
            {rows.length ? <button type="button" className="chip" aria-pressed={pub} onClick={() => setPub((v) => !v)}>{pub ? "Showing the public view" : "What the public sees"}</button> : null}
          </div>
          <PayTable
            lines={lines}
            rows={rows}
            asset={asset}
            pub={pub}
            onChange={(i, patch) => setLines((prev) => prev.map((r, j) => j === i ? { ...r, ...patch } : r))}
            onRemove={(i) => setLines((prev) => {
              const next = prev.filter((_, j) => j !== i);
              return next.length ? next : [{ name: "", address: "", amount: "" }];
            })}
            onAdd={() => setLines((prev) => prev.length >= PAYROLL_CAP ? prev : [...prev, { name: "", address: "", amount: "" }])}
          />
          <p className="help">One asset per run, up to {PAYROLL_CAP} people. A blank address is a claim link. Each person is one proof on this phone, one after another. A desktop proof is about a second. A phone is slower, and this page has to stay open.</p>
        </div>
        <Payday schedule={schedule} onChange={setSchedule} />
        {parsed.fileError && parsed.fileError !== "Add at least one person." ? <p className="field err" role="alert">{parsed.fileError}</p> : null}
        {rows.length ? (
          <p className="tiny">{pub ? "The public sees a private transfer for each person. No names, no amounts." : `${rows.length} ${rows.length === 1 ? "person" : "people"} · ${rows.length} ${rows.length === 1 ? "proof" : "proofs"} · ${fmt(sum, asset)} ${sym} from ${fmt(have, asset)} ${sym} hidden.`}</p>
        ) : null}
        {stuckAt !== null ? (
          <p className="field err" role="alert">
            {rows[stuckAt].name} needs more than one payment can spend at that point in the list. Put smaller payments first, or combine notes so the balance sits in fewer notes.
          </p>
        ) : null}
        {!parsed.fileError && !bad && shortfall ? (
          <p className="field err" role="alert">This list is {fmt(sum, asset)} {sym}. Your hidden balance is {fmt(hiddenBalance(w.state ?? undefined, asset), asset)} {sym}.</p>
        ) : null}
        {bad ? <p className="field err" role="alert">Fix the rows marked above before paying.</p> : null}
        {overCap ? <p className="field err" role="alert">{overCap}</p> : null}
        {dueOn && schedule ? (
          <div className="notice" role="status">
            <p>{paydayText(schedule)}</p>
            <div className="row"><button className="btn ghost" type="button" onClick={() => setSchedule({ ...schedule, settledOn: dueOn })}>Skip this payday</button></div>
          </div>
        ) : null}
        {stuckAt !== null && noteCount(w.state ?? undefined, asset) > 2
          ? <button className="btn block" type="button" onClick={doCombine} disabled={combining}>{combining ? "Combining two notes…" : "Combine notes"}</button>
          : <button className="btn block" type="button" onClick={start} disabled={!!parsed.fileError || bad || !rows.length || stuckAt !== null || sum > have || !!overCap || !w.state || running}>{dueOn ? "Pay the list now" : "Pay the list"}</button>}
        <p className="tiny">What stays public is the deposit that filled this balance, and any amount someone later withdraws. Paying from a balance you already hold hides the total too. There is no fee on a private payment. The results file is your record. It is not a proof someone else can check. <a href="/docs/proofs">A checked total is not built yet.</a></p>
        {finished && finished.lines.length ? <RunCard run={finished} onResume={() => resume(finished)} say={say} /> : null}
        {w.payroll.runs.length > 1 ? (
          <details className="more">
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
        <p className="help">Saved on this phone only. Batin never pays by itself, because the key never leaves the phone. A missed payday stays here until you pay it or skip it.</p>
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
    <table className="paytable">
      <thead>
        <tr>
          <th className="c-name" scope="col">{pub ? "On chain" : "Name"}</th>
          <th scope="col">{pub ? "Detail" : "Address"}</th>
          <th className="c-amt num" scope="col">{pub ? "Amount" : `Amount · ${sym}`}</th>
          {pub ? null : <th className="c-x"><span className="visually-hidden">Remove</span></th>}
        </tr>
      </thead>
      <tbody>
        {lines.map((line, i) => {
          const err = rowError(lines, rows, i);
          const filled = !!(line.name.trim() || line.address.trim() || line.amount.trim());
          if (pub && !filled) return null;
          return (
            <tr key={i} className={err ? "bad" : undefined}>
              {pub ? (
                <>
                  <td><span className="cell">Private transfer</span></td>
                  <td><span className="cell stone">No name</span></td>
                  <td><span className="cell num stone">Hidden</span></td>
                </>
              ) : (
                <>
                  <td>
                    <input aria-label={`Name for row ${i + 1}`} value={line.name} autoCapitalize="words" autoCorrect="off"
                      placeholder="Name" onChange={(e) => onChange(i, { name: e.target.value })} />
                    {err ? <span className="why">{err}</span> : null}
                  </td>
                  <td>
                    <input className="mono" aria-label={`Address for row ${i + 1}`} value={line.address} placeholder="batin1… or blank"
                      autoCapitalize="off" autoCorrect="off" spellCheck={false}
                      onChange={(e) => onChange(i, { address: e.target.value })} />
                  </td>
                  <td>
                    <input className="num" inputMode="decimal" aria-label={`Amount for row ${i + 1}`} value={line.amount} placeholder="0"
                      onChange={(e) => onChange(i, { amount: e.target.value })} />
                  </td>
                  <td>
                    <button className="x" type="button" aria-label={`Remove row ${i + 1}`} onClick={() => onRemove(i)}>×</button>
                  </td>
                </>
              )}
            </tr>
          );
        })}
        {pub ? null : (
          <tr>
            <td colSpan={4}>
              <button className="paytable-add" type="button" onClick={onAdd} disabled={lines.length >= PAYROLL_CAP}>Add a person</button>
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

function People({ lines, asset, pub, active, prove, say }: { lines: StoredLine[]; asset: AssetId; pub: boolean; active: number; prove: string | null; say: (m: string) => void }) {
  return (
    <ul className="list" aria-live="polite">
      {lines.map((l, i) => (
        <li key={`${l.line}-${i}`}>
          <span className="t">{pub ? "Private transfer" : l.name}</span>
          <span className="v">{pub ? "Hidden" : `${l.amount} ${ASSETS[asset].symbol}`}</span>
          <span className={l.status === "failed" ? "s bad" : "s"}>
            {lineLabel(l, active === i, prove)}
            {l.hash ? <> · <a href={txUrl(l.hash)}>Transaction</a></> : null}
          </span>
          {l.url ? <span className="x"><LinkShare url={l.url} name={l.name} say={say} /></span> : null}
        </li>
      ))}
    </ul>
  );
}

function LinkShare({ url, name, say }: { url: string; name: string; say: (m: string) => void }) {
  return (
    <button className="btn ghost" type="button" onClick={async () => {
      const nav: Navigator & { share?: (d: ShareData) => Promise<void> } = navigator;
      if (nav.share) {
        try { await nav.share({ url, title: `Pay for ${name}` }); return; } catch { /* copy below */ }
      }
      try { await navigator.clipboard.writeText(url); say("Copied. This link is cash. Send it only to them."); }
      catch { say("Couldn't copy. The results file has the link."); }
    }}>Share link</button>
  );
}

function RunCard({ run, onResume, say }: { run: PayrollRun; onResume?: () => void; say: (m: string) => void }) {
  const { paid, count } = runTotal(run.lines);
  const rest = run.lines.some((l) => l.status === "failed" || l.status === "skipped");
  const when = new Date(run.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <div className="notice">
      <p><strong>{when}</strong> · {count} of {run.lines.length} paid · {fmt(paid, run.asset)} {ASSETS[run.asset].symbol}</p>
      {run.stopped ? <p>{run.stopped}</p> : null}
      {run.lines.some((l) => l.url) ? <p>Unclaimed links in this run are still cash. Share each one, or take it back from Activity.</p> : null}
      <div className="row">
        <button className="btn ghost" type="button" onClick={() => { download(`batin-payroll-${run.id.slice(0, 8)}.csv`, resultsCsv(run)); say("Saved on this phone. Links in that file can be claimed by anyone who reads it."); }}>Results file</button>
        {rest && onResume ? <button className="btn ghost" type="button" onClick={onResume}>Pay the rest</button> : null}
      </div>
      <People lines={run.lines} asset={run.asset} pub={false} active={-1} prove={null} say={say} />
    </div>
  );
}
