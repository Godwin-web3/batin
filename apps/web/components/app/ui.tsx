"use client";
import { useEffect, useState } from "react";
import { IconBack, IconCopy, IconShare } from "./icons";
import type { Step } from "@/lib/wallet/engine";
import { fmt } from "@/lib/wallet/engine";
import { ASSETS, type AssetId } from "@/lib/config";

export { Top } from "./chrome";

export function AssetSeg({ value, onChange }: { value: AssetId; onChange: (a: AssetId) => void }) {
  return (
    <div className="seg" role="group" aria-label="Asset">
      {([1, 2] as AssetId[]).map((a) => (
        <button key={a} type="button" aria-pressed={value === a} onClick={() => onChange(a)}>{ASSETS[a].symbol}</button>
      ))}
    </div>
  );
}

export function AmountField({ asset, value, onChange, max, label = "Amount", help, locked = false }: { asset: AssetId; value: string; onChange: (v: string) => void; max?: bigint; label?: string; help?: React.ReactNode; locked?: boolean }) {
  return (
    <div className="field">
      <label htmlFor="amt">{label}</label>
      <div className="inline">
        <input id="amt" className="input amount" inputMode="decimal" autoComplete="off" placeholder="0" value={value} readOnly={locked}
          onChange={(e) => { if (!locked) onChange(e.target.value.replace(/[^0-9.]/g, "")); }} aria-describedby="amt-help" />
      </div>
      {locked ? null : (
        <div className="chips">
          {ASSETS[asset].presets.map((p) => <button type="button" className="chip" key={p} onClick={() => onChange(p)}>{p}</button>)}
          {max !== undefined && max > 0n ? <button type="button" className="chip" onClick={() => onChange(fmt(max, asset, ASSETS[asset].decimals).replace(/,/g, ""))}>Max {fmt(max, asset)}</button> : null}
        </div>
      )}
      {help ? <p className="help" id="amt-help">{help}</p> : null}
    </div>
  );
}

export function Steps({ steps, progress }: { steps: Step[]; progress?: { label: string; frac: number } | null }) {
  return (
    <ol className="steps" aria-live="polite">
      {steps.map((s) => (
        <li key={s.id} data-s={s.state}>
          <span className="dot" aria-hidden="true" />
          <span>{s.label}{s.state === "error" ? <span className="visually-hidden"> (failed)</span> : null}</span>
          <span className="d">{s.detail ?? (s.state === "done" ? "done" : s.state === "active" ? "…" : "")}</span>
          {s.id === "prove" && s.state === "active" && progress ? (
            <span className="meter" role="progressbar" aria-label={progress.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.frac * 100)}>
              <i style={{ width: `${Math.max(3, Math.round(progress.frac * 100))}%` }} />
            </span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function useToast(): [React.ReactNode, (m: string) => void] {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 2600); return () => clearTimeout(t); }, [msg]);
  return [msg ? <div className="toast" role="status">{msg}</div> : null, setMsg];
}

export async function shareText(opts: { url?: string; text?: string; title?: string }): Promise<"shared" | "copied" | "cancelled" | "failed"> {
  const nav: any = navigator;
  if (nav.share) {
    try { await nav.share(opts); return "shared"; } catch (e: any) { if (e?.name === "AbortError") return "cancelled"; }
  }
  try { await navigator.clipboard.writeText(opts.url ?? opts.text ?? ""); return "copied"; } catch { return "failed"; }
}

export function ShareCopy({ value, label = "Share", shareTitle, toast, copyWarning }: { value: string; label?: string; shareTitle?: string; toast: (m: string) => void; copyWarning?: string }) {
  return (
    <div className="bottom-actions">
      <button className="btn block" onClick={async () => {
        const r = await shareText(value.startsWith("http") ? { url: value, title: shareTitle } : { text: value, title: shareTitle });
        if (r === "copied") toast("Copied. Your browser has no share sheet.");
        if (r === "failed") toast("Couldn't share or copy. Select the text instead.");
      }}><IconShare className="ic" /> {label}</button>
      <button className="btn ghost block" onClick={async () => {
        try { await navigator.clipboard.writeText(value); toast(copyWarning ?? "Copied"); } catch { toast("Copy isn't allowed here. Select the text instead."); }
      }}><IconCopy className="ic" /> Copy</button>
    </div>
  );
}

export function Address({ value }: { value: string }) {
  const groups = value.match(/.{1,6}/g) ?? [value];
  return <p className="addr" aria-label="Batin address">{groups.map((g, i) => <span className="g" key={i}>{g}</span>)}</p>;
}

export const short = (a: string, n = 6) => (a.length > 2 * n + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);
