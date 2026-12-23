"use client";
// Read-only viewer for a disclosure. It holds no key and asks for none. Every payment shown is
// checked on Sei from this browser: the opening must give the commitment, the commitment must sit
// at the stated leaf and block, and the block's date must be inside the range.
import { Fragment, useEffect, useMemo, useState } from "react";
import { decodeDisclosure, verifyDisclosure, type Disclosure, type NoteCheck } from "@batin/sdk";
import { Top } from "./ui";
import { makeClient } from "@/lib/wallet/engine";
import { units, statementCsv } from "@/lib/wallet/records";
import { disclosureStatementRows, disclosureTotals } from "@/lib/wallet/disclosure-view";
import { addr, CONTRACTS } from "@/lib/config";
import { addressFingerprint } from "@/lib/wallet/redirection";

const SYM: Record<string, string> = { "2": "USDC", "3": "MockUSDG" }; // native SEI (asset 1) is gas only, never shown as a balance

export function Viewer() {
  const [d, setD] = useState<Disclosure | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [checks, setChecks] = useState<NoteCheck[] | null>(null);
  const [paste, setPaste] = useState("");

  const load = (text: string) => {
    setErr(null); setChecks(null);
    try { setD(decodeDisclosure(text)); } catch { setD(null); setErr("That isn't a Batin read-only link or file."); }
  };
  useEffect(() => {
    const h = location.hash.slice(1);
    // Strip the fragment once read: a disclosure names payments and must
    // not sit in history or be re-shared from the address bar.
    if (h) { history.replaceState(history.state, "", location.pathname); load(h); }
  }, []);
  useEffect(() => {
    if (!d) return;
    let live = true;
    verifyDisclosure(d, makeClient()).then((c) => { if (live) setChecks(c); }).catch((e) => { if (live) setErr("Couldn't read Sei: " + String(e?.message ?? e)); });
    return () => { live = false; };
  }, [d]);

  // checks[i] belongs to notes[i]; matching by leaf index would let one row
  // inherit another row's verified result.
  const totals = useMemo(() => (d && checks ? disclosureTotals(d, checks) : {}), [d, checks]);
  const bad = checks?.filter((c) => !c.ok).length ?? 0;

  const csv = () => {
    if (!d || !checks) return;
    const rows = disclosureStatementRows(d, checks, SYM);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([statementCsv(rows)], { type: "text/csv" }));
    a.download = `batin-read-only-${d.from}-to-${d.to}.csv`;
    a.click();
  };

  return (
    <div className="app">
      <Top title="Read-only payments" />
      <div className="app-col"><main id="main" className="screen">
        {!d ? (
          <>
            <h2>Check shared payments</h2>
            <p className="intro">Someone sent you a read-only link or file from their Batin wallet. Open the link, or paste it or the file&apos;s contents here. Nothing here can move money.</p>
            <div className="field">
              <label htmlFor="v-paste">Link or file contents</label>
              <textarea id="v-paste" className="input" rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} />
            </div>
            <div className="row2">
              <button className="btn" type="button" disabled={!paste.trim()} onClick={() => load(paste)}>Check</button>
              <label className="btn ghost" style={{ display: "grid", placeItems: "center" }}>Open a file<input type="file" accept="application/json,.json" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) load(await f.text()); }} /></label>
            </div>
            {err ? <p className="field err" role="alert">{err}</p> : null}
          </>
        ) : (
          <>
            <p className="label">Payments received · read-only</p>
            <h2>{d.from === d.to ? d.from : `${d.from} to ${d.to}`}</h2>
            <dl className="kv">
              <dt>Address</dt><dd className="mono" style={{ wordBreak: "break-all", fontSize: "0.8125rem" }}>{d.address}</dd>
              <dt>Fingerprint</dt><dd className="mono">{(() => { try { return addressFingerprint(d.address); } catch { return "—"; } })()}</dd>
              <dt>Payments</dt><dd>{d.notes.length}</dd>
              {Object.entries(totals).map(([k, v]) => <Fragment key={k}><dt>Verified {SYM[k]}</dt><dd>{units(v, Number(k))}</dd></Fragment>)}
              <dt>Pool</dt><dd><a href={addr(CONTRACTS.pool)}>Sei Atlantic-2 testnet</a></dd>
            </dl>
            {!checks ? <p className="help">Checking each payment on Sei…</p> : bad ? <div className="notice rubric"><p>{bad} of {checks.length} couldn&apos;t be verified. Treat those as unconfirmed.</p></div> : <div className="notice"><p>All {checks.length} checked on Sei.</p></div>}
            <ul className="list">
              {d.notes.map((n, i) => {
                const c = checks?.[i];
                return (
                  <li key={`${n.leafIndex}-${i}`}>
                    <span className="t">{n.tag === "own deposit or change" ? "Own deposit or change" : "Received"}</span>
                    <span className="v">{units(n.amount, Number(n.tokenId))} {SYM[n.tokenId]}</span>
                    <span className={`s${c && !c.ok ? " late" : ""}`}>{!c ? "Checking…" : c.ok ? `${new Date(c.time!).toISOString().slice(0, 16).replace("T", " ")} UTC · ${c.spent ? "since spent" : "unspent"}` : `Not verified: ${c.reason}`}</span>
                  </li>
                );
              })}
            </ul>
            {checks ? <button className="btn ghost block" type="button" onClick={csv}>Download as CSV</button> : null}
            <p className="tiny">What this shows: payments to this address in these dates, each checked against the pool on Sei. What it can&apos;t show: who paid, where the money went next, or anything the owner left out. Labels like &ldquo;own deposit or change&rdquo; come from the owner and aren&apos;t checked. Testnet funds have no value.</p>
          </>
        )}
      </main></div>
    </div>
  );
}
