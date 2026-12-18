"use client";
// Settings > Records: a statement (CSV, or a printable page saved as PDF) and a read-only file for an
// accountant. Both cover a date range and are made on this phone from what it can already read.
import { useState } from "react";
import { buildDisclosure, encodeDisclosure } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { ShareCopy } from "./ui";
import { blockIndex, txIndex } from "@/lib/wallet/events";
import { ownNotes } from "@/lib/wallet/asks";
import { statementRows, statementCsv, statementHtml } from "@/lib/wallet/records";
import { CONTRACTS } from "@/lib/config";

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + "01";

async function shareFile(name: string, type: string, text: string, say: (m: string) => void) {
  const file = new File([text], name, { type });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title: name }); return; } catch (e: any) { if (e?.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  say("Saved to downloads");
}

export function Records({ say }: { say: (m: string) => void }) {
  const w = useWallet();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<{ link: string | null; count: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ready = !!w.wallet && !!w.state && from <= to;

  const times = new Map<string, number>();
  const timeOf = async (b: bigint) => {
    const k = b.toString();
    if (!times.has(k)) times.set(k, Number((await w.client.getBlock({ blockNumber: b })).timestamp) * 1000);
    return times.get(k)!;
  };
  const noteFacts = () => {
    const blocks = blockIndex(CONTRACTS.pool);
    const own = ownNotes(CONTRACTS.pool, w.entry?.address, w.activity);
    return { blockOf: (cm: bigint) => { const b = blocks.get("cm:" + cm.toString()); return b === undefined ? undefined : BigInt(b); }, own };
  };

  const statement = async (kind: "csv" | "pdf") => {
    if (!ready) return;
    setErr(null); setBusy(kind);
    try {
      const { blockOf, own } = noteFacts();
      const tx = txIndex(CONTRACTS.pool);
      const received: { at: string; asset: number; amount: bigint; tx?: string }[] = [];
      for (const n of w.state!.notes) {
        if (n.kind !== "note" || own.has(n.commitment.toString())) continue;
        const b = blockOf(n.commitment);
        if (b === undefined) continue;
        received.push({ at: new Date(await timeOf(b)).toISOString(), asset: Number(n.note.tokenId), amount: n.note.amount, tx: tx.get("cm:" + n.commitment.toString()) });
      }
      const rows = statementRows(w.activity, received, from, to);
      if (kind === "csv") await shareFile(`batin-statement-${from}-to-${to}.csv`, "text/csv", statementCsv(rows), say);
      else {
        const html = statementHtml(rows, { address: w.address ?? "", from, to, made: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC" });
        const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        const win = window.open(url, "_blank");
        if (!win) await shareFile(`batin-statement-${from}-to-${to}.html`, "text/html", html, say);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch (e: any) { setErr(String(e?.message ?? e)); }
    finally { setBusy(null); }
  };

  const disclose = async () => {
    if (!ready) return;
    setErr(null); setBusy("view");
    try {
      const { blockOf, own } = noteFacts();
      const d = await buildDisclosure({
        keys: w.wallet!.keys, notes: w.state!.notes, from, to, blockOf, timeOf,
        tagOf: (n) => (own.has(n.commitment.toString()) ? "own deposit or change" : "received"),
      });
      const text = encodeDisclosure(d);
      const link = text.length < 7000 ? `${location.origin}/v#${text}` : null;
      setView({ link, count: d.notes.length });
      if (!link) await shareFile(`batin-read-only-${from}-to-${to}.json`, "application/json", JSON.stringify(d, null, 2), say);
    } catch (e: any) { setErr(String(e?.message ?? e)); }
    finally { setBusy(null); }
  };

  return (
    <section className="field">
      <div className="h-sec"><h3>Records</h3></div>
      <div className="inv-fields">
        <div className="field"><label htmlFor="rec-from">From</label><input id="rec-from" className="input" type="date" value={from} max={to} onChange={(e) => { setFrom(e.target.value); setView(null); }} /></div>
        <div className="field"><label htmlFor="rec-to">To</label><input id="rec-to" className="input" type="date" value={to} min={from} onChange={(e) => { setTo(e.target.value); setView(null); }} /></div>
      </div>
      <p className="help">Dates are UTC. A statement lists what this device did and the payments it received. It is your record, not a proof.</p>
      <div className="row2">
        <button className="btn ghost" type="button" disabled={!ready || !!busy} onClick={() => statement("csv")}>{busy === "csv" ? "Making…" : "Statement (CSV)"}</button>
        <button className="btn ghost" type="button" disabled={!ready || !!busy} onClick={() => statement("pdf")}>{busy === "pdf" ? "Making…" : "Statement (PDF)"}</button>
      </div>
      <div className="h-sec" style={{ marginTop: 8 }}><h4>For your accountant</h4></div>
      <p className="help">A read-only link to the Sei payments you received in these dates. Records cover Sei for now, not Base, Stellar, Elysium, BNB or Celo. Anyone with it can check each one on Sei. It can&apos;t move money and doesn&apos;t show anything outside the dates. It also can&apos;t prove you left nothing out, and it names your Batin address.</p>
      {view ? (
        view.link ? <>
          <ShareCopy value={view.link} label={`Share read-only link (${view.count} payment${view.count === 1 ? "" : "s"})`} shareTitle="Batin payments, read-only" toast={say} copyWarning="Copied. Whoever has this link can see these payments, not spend them." />
        </> : <p className="help">Too many payments for a link, so it was saved as a file. Open it at {typeof location !== "undefined" ? location.host : ""}/v.</p>
      ) : (
        <button className="btn ghost block" type="button" disabled={!ready || !!busy} onClick={disclose}>{busy === "view" ? "Making…" : "Make a read-only link"}</button>
      )}
      {err ? <p className="field err" role="alert">{err}</p> : null}
    </section>
  );
}
