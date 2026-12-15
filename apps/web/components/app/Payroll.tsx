"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";
import type { ScanResult } from "@batin/sdk";
import { decodeAddress } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { Top, AssetSeg, useToast, short, TokenLogo } from "./ui";
import { IconCheck, IconDownload, IconEye, IconFile, IconLink, IconPlus, IconWarn, IconX } from "./icons";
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
  if (active) return prove ? `Proving · ${prove}` : "Proving on this device";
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
        run.stopped = "Stopped on this device. People already paid stay paid.";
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
    const total = liveRun.lines.length;
    return (
      <>
        <Top title="Pay a team" />
        <div className="app-col"><div className="screen pay">
          <section className="pay-run" aria-live="polite">
            <p className="label">Paying privately</p>
            <p className="pay-run-n"><b>{done}</b> of {total} paid</p>
            <span className="meter big" role="progressbar" aria-label="People paid" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <i style={{ width: `${Math.max(4, Math.round((done / Math.max(1, total)) * 100))}%` }} />
            </span>
            <p className="pay-run-note">Each person is one proof on this device. Keep this page open until it finishes.</p>
          </section>
          <People lines={liveRun.lines} asset={liveRun.asset} pub={false} active={cursor} prove={w.prove?.label ?? null} say={say} />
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
    !parsed.fileError && !bad && shortfall ? `This list is ${fmt(sum, asset)} ${sym}. Your private balance is ${fmt(hiddenBalance(w.state ?? undefined, asset), asset)} ${sym}.` : null,
    stuckAt !== null ? `${rows[stuckAt].name || "One person"} needs more than one payment can spend at that point in the list. Put smaller payments first, or combine notes so the balance sits in fewer notes.` : null,
    overCap,
  ].filter(Boolean) as string[];
  const canPay = !parsed.fileError && !bad && !!rows.length && stuckAt === null && sum <= have && !overCap && !!w.state && !running;
  const links = rows.filter((r) => !r.error && !r.address).length;

  if (review && canPay) {
    return (
      <>
        <Top title="Review" onBack={() => setReview(false)} />
        <div className="app-col"><div className="screen pay">
          <section className="pay-total vault">
            <p className="label">You're paying</p>
            <p className="pay-total-n"><TokenLogo a={asset} size={32} /><span>{fmt(sum, asset)}</span><small>{sym}</small></p>
            <dl className="pay-kv">
              <div><dt>People</dt><dd>{rows.length}</dd></div>
              <div><dt>By address</dt><dd>{rows.length - links}</dd></div>
              <div><dt>By claim link</dt><dd>{links}</dd></div>
              <div className="wide"><dt>Left in your private balance</dt><dd>{fmt(have - sum, asset)} {sym}</dd></div>
            </dl>
          </section>
          <ul className="people">
            {rows.map((r, i) => (
              <li key={`${r.line}-${i}`}>
                <span className="pp-av" aria-hidden="true">{(r.name || "?").slice(0, 1).toUpperCase()}</span>
                <span className="pp-t"><b>{r.name || "No name"}</b><small className={r.address ? "mono" : undefined}>{r.address ? short(r.address, 6) : "Gets a claim link"}</small></span>
                <span className="pp-v">{r.amount} <small>{sym}</small></span>
              </li>
            ))}
          </ul>
          <p className="tiny">On Sei, each person is a private transfer with no name and no amount. A claim link is cash: share it only with that person.</p>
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
      <Top title="Pay a team" onBack={back} />
      <div className="app-col"><div className="screen pay">
        <p className="intro">Pay several people from your private Sei balance. Payroll runs on Sei for now; other chains send one payment at a time from Send. On Sei each payment is a private transfer with no name and no amount. Leave an address blank and that person gets a claim link.</p>
        <AssetSeg value={asset} onChange={setAsset} />

        <section className="pay-sec" aria-labelledby="people-h">
          <div className="pay-head">
            <h3 id="people-h">People <span className="count">{rows.length}/{PAYROLL_CAP}</span></h3>
            <div className="pay-tools">
              <label className="tool">
                <IconFile aria-hidden="true" /> Import CSV
                <input className="visually-hidden" type="file" accept=".csv,text/csv,text/plain" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setLines(editorLines(await f.text()));
                }} />
              </label>
              {rows.length ? (
                <button type="button" className="tool" aria-pressed={pub} onClick={() => setPub((v) => !v)}><IconEye aria-hidden="true" /> {pub ? "My view" : "Public view"}</button>
              ) : <button type="button" className="tool" onClick={() => setLines(editorLines(EXAMPLE))}>Example</button>}
            </div>
          </div>
          {pub ? <p className="pay-pubnote" role="status">This is what anyone sees on Sei: a private transfer for each person. No names, no amounts.</p> : null}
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
          <p className="help">CSV columns: name, address, amount. One asset per run. A blank address becomes a claim link.</p>
        </section>

        <section className="pay-sum" aria-label="Summary">
          <div><span>Total</span><b>{fmt(sum, asset)} <small>{sym}</small></b></div>
          <div><span>Hidden balance</span><b>{fmt(have, asset)} <small>{sym}</small></b></div>
          <div><span>Proofs on this device</span><b>{rows.length}</b></div>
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

        {stuckAt !== null && noteCount(w.state ?? undefined, asset) > 2
          ? <button className="btn block" type="button" onClick={doCombine} disabled={combining}>{combining ? "Combining two notes…" : "Combine notes"}</button>
          : <button className="btn block" type="button" onClick={() => setReview(true)} disabled={!canPay}>{rows.length ? `Review ${rows.length} ${rows.length === 1 ? "payment" : "payments"}` : "Review"}</button>}

        <Payday schedule={schedule} onChange={setSchedule} />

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
        <p className="tiny">What stays public is the deposit that filled this balance, and any amount someone later withdraws. Paying from a balance you already hold hides the total too. There is no fee on a private payment. A desktop proof takes about a second; a phone is slower. The results file is your record, not a proof someone else can check. <a href="/docs/proofs">A checked total is not built yet.</a></p>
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
        <p className="help">Saved on this device only. Batin never pays by itself, because the key never leaves this device. A missed payday stays here until you pay it or skip it.</p>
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
              <input className="pr-addr mono" aria-label={`Address for row ${i + 1}`} value={line.address} placeholder="batin1… or blank for a link"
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

function People({ lines, asset, pub, active, prove, say }: { lines: StoredLine[]; asset: AssetId; pub: boolean; active: number; prove: string | null; say: (m: string) => void }) {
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
                {l.hash ? <> · <a href={txUrl(l.hash)}>Seiscan</a></> : null}
              </small>
            </span>
            <span className="pp-v">{pub ? "Hidden" : <>{l.amount} <small>{ASSETS[asset].symbol}</small></>}</span>
            {tone === "bad" && l.error ? <span className="pp-err">{l.error}</span> : null}
            {l.url ? <span className="pp-x"><LinkShare url={l.url} name={l.name} say={say} /></span> : null}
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
          <p className="rc-total">{fmt(paid, run.asset)} <small>{ASSETS[run.asset].symbol}</small></p>
        </div>
        <span className={`pill ${all ? "ok" : "wait"}`}>{count} of {run.lines.length} paid</span>
      </div>
      {run.stopped ? <p className="rc-stop"><IconWarn width={16} height={16} aria-hidden="true" /> {run.stopped}</p> : null}
      <People lines={run.lines} asset={run.asset} pub={false} active={-1} prove={null} say={say} />
      {run.lines.some((l) => l.url) ? <p className="tiny">Unclaimed links in this run are still cash. Share each one only with that person, or take it back from Activity.</p> : null}
      <div className="rc-actions">
        {rest && onResume ? <button className="btn sm" type="button" onClick={onResume}>Pay the rest</button> : null}
        <button className="btn ghost sm" type="button" onClick={() => { download(`batin-payroll-${run.id.slice(0, 8)}.csv`, resultsCsv(run)); say("Saved on this device. Links in that file can be claimed by anyone who reads it."); }}><IconDownload width={16} height={16} aria-hidden="true" /> Results file</button>
      </div>
    </section>
  );
}
