"use client";
import { useEffect, useRef, useState } from "react";
import { IconBack, IconCopy, IconShare, IconCheck } from "./icons";
import type { Step } from "@/lib/wallet/engine";
import { fmt } from "@/lib/wallet/engine";
import { ASSETS, chainAssets, type AssetId, type ChainAsset } from "@/lib/config";

export { Top } from "./chrome";

/** Asset picker driven by the chain's registry list (CHAIN_ASSETS).
 *  Renders nothing for a single-asset chain. */
export function AssetSeg({ value, onChange, assets }: {
  value: AssetId; onChange: (a: AssetId) => void;
  assets?: readonly ChainAsset[];
}) {
  const list = (assets ?? chainAssets("sei")).filter((a) => !a.hidden);
  if (list.length < 2) return null;
  return (
    <div className="seg" role="group" aria-label="Asset">
      {list.map((a) => (
        <button key={a.asset} type="button" aria-pressed={value === a.asset} onClick={() => onChange(a.asset)}>{a.symbol}</button>
      ))}
    </div>
  );
}

export function AmountField({ asset, value, onChange, max, label = "Amount", help, locked = false, presets }: { asset: AssetId; value: string; onChange: (v: string) => void; max?: bigint; label?: string; help?: React.ReactNode; locked?: boolean; presets?: readonly string[] }) {
  return (
    <div className="field">
      <label htmlFor="amt">{label}</label>
      <div className="inline">
        <input id="amt" className="input amount" inputMode="decimal" autoComplete="off" placeholder="0" value={value} readOnly={locked}
          onChange={(e) => { if (!locked) onChange(e.target.value.replace(/[^0-9.]/g, "")); }} aria-describedby="amt-help" />
      </div>
      {locked ? null : (
        <div className="chips">
          {(presets ?? ASSETS[asset].presets).map((p) => <button type="button" className="chip" key={p} onClick={() => onChange(p)}>{p}</button>)}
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
          <span className="d">{s.detail ?? (s.state === "done" ? <span className="visually-hidden">done</span> : "")}</span>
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

/** Plain progress for a payment or a move: one line and a bar. The engine's steps wait behind Details. */
export function Progress({ steps, progress }: { steps: Step[]; progress?: { label: string; frac: number } | null }) {
  const total = Math.max(1, steps.length);
  const done = steps.filter((s) => s.state === "done" || s.state === "skipped").length;
  const failed = steps.some((s) => s.state === "error");
  const active = steps.find((s) => s.state === "active");
  const finished = done === steps.length;
  const frac = Math.min(1, (done + (active?.id === "prove" && progress ? progress.frac : active ? 0.3 : 0)) / total);
  return (
    <div className="progress" aria-live="polite">
      <p className="pg-t">{failed ? "Stopped." : finished ? "Done." : "Working on it…"}</p>
      <span className="meter" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}>
        <i style={{ width: `${Math.max(3, Math.round(frac * 100))}%` }} />
      </span>
      {!failed && !finished ? <p className="tiny">A few seconds. Keep Batin open.</p> : null}
      <details className="more"><summary>Details</summary><Steps steps={steps} progress={progress} /></details>
    </div>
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

export function ShareCopy({ value, label = "Share", shareTitle, toast, copyWarning, tone }: { value: string; label?: string; shareTitle?: string; toast: (m: string) => void; copyWarning?: string; tone?: "vault" }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 1600); return () => clearTimeout(t); }, [copied]);
  return (
    <div className={tone === "vault" ? "share-row on-vault" : "share-row"}>
      <button className="btn" type="button" onClick={async () => {
        haptic();
        // A button labelled Copy must copy. Opening a share sheet instead
        // reads as broken; sharing is for Share-labelled buttons only.
        if (/^copy\b/i.test(label)) {
          try { await navigator.clipboard.writeText(value); setCopied(true); toast(copyWarning ?? "Copied"); }
          catch { toast("Copy isn't allowed here. Select the text instead."); }
          return;
        }
        const r = await shareText(value.startsWith("http") ? { url: value, title: shareTitle } : { text: value, title: shareTitle });
        if (r === "copied") toast("Copied");
        if (r === "failed") toast("Couldn't share or copy. Select the text instead.");
      }}>{/^copy\b/i.test(label) ? <IconCopy className="ic" /> : <IconShare className="ic" />} {label}</button>
      <button className="btn ghost sq" type="button" aria-label="Copy" title="Copy" onClick={async () => {
        try { await navigator.clipboard.writeText(value); haptic(); setCopied(true); toast(copyWarning ?? "Copied"); } catch { toast("Copy isn't allowed here. Select the text instead."); }
      }}>{copied ? <IconCheck className="ic" /> : <IconCopy className="ic" />}</button>
    </div>
  );
}

export function Address({ value }: { value: string }) {
  const groups = value.match(/.{1,6}/g) ?? [value];
  return <p className="addr" aria-label="Batin address">{groups.map((g, i) => <span className="g" key={i}>{g}</span>)}</p>;
}

export const short = (a: string, n = 6) => (a.length > 2 * n + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);

// ------------------------------------------------------------------ feel: haptics, motion, tokens

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A short buzz where the phone supports it (Android Chrome). iOS Safari has no vibration API, so this is a no-op there. */
export function haptic(kind: "tap" | "success" | "error" = "tap") {
  try {
    const nav: any = navigator;
    if (!nav.vibrate || reduced()) return;
    nav.vibrate(kind === "tap" ? 8 : kind === "success" ? [14, 60, 22] : [30, 50, 30]);
  } catch { /* not supported */ }
}

/** The official SEI and USDC token marks, unmodified, on a round plate so they read on dark surfaces too. */
export function TokenLogo({ a, size = 32 }: { a: AssetId; size?: number }) {
  if (a !== 1 && a !== 2) {
    return (
      <span className={`tok tok-${a}`} style={{ width: size, height: size, fontSize: Math.max(9, size * 0.32), fontWeight: 600 }} aria-hidden="true">
        {ASSETS[a].symbol.slice(0, 1)}
      </span>
    );
  }
  return (
    <span className={`tok tok-${a}`} style={{ width: size, height: size }} aria-hidden="true">
      <img src={a === 1 ? "/tokens/sei.svg" : "/tokens/usdc.svg"} width={size} height={size} alt="" decoding="async" />
    </span>
  );
}

/** Official chain logo (nominative use; text label always sits beside it), on a round plate. */
export function ChainMark({ chain, size = 22 }: { chain: "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood"; size?: number }) {
  return (
    <span className="chainmark" style={{ width: size, height: size }} aria-hidden="true">
      <img src={`/chains/${chain}.svg`} width={size} height={size} alt="" decoding="async" />
    </span>
  );
}

/** Counts from the last shown amount to the new one, then settles on the exact formatted value. */
export function CountUp({ v, a }: { v: bigint; a: AssetId }) {
  const exact = fmt(v, a);
  const [shown, setShown] = useState(exact);
  const last = useRef<bigint | null>(null);
  useEffect(() => {
    const from = last.current;
    last.current = v;
    if (from === null || from === v || reduced()) { setShown(exact); return; }
    const dec = ASSETS[a].decimals;
    const places = (exact.split(".")[1] ?? "").length;
    const f = Number(from) / 10 ** dec, t = Number(v) / 10 ** dec;
    const t0 = performance.now(), dur = 700;
    let raf = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      if (k < 1) { setShown((f + (t - f) * e).toLocaleString("en-US", { minimumFractionDigits: places, maximumFractionDigits: places })); raf = requestAnimationFrame(tick); }
      else setShown(exact);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [v, a, exact]);
  return <>{shown}</>;
}

/** The finished mark: a nuqta that settles, then a tick drawn through it. Buzzes once. */
export function Success({ tone = "ok" }: { tone?: "ok" | "wait" }) {
  useEffect(() => { haptic(tone === "ok" ? "success" : "tap"); }, [tone]);
  return (
    <div className={`success ${tone}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" width="64" height="64">
        <circle className="ring" cx="32" cy="32" r="29" />
        {tone === "ok" ? <path className="tick" d="M20 33.5 28.5 42 45 23.5" /> : <path className="tick" d="M32 18v15l9 6" />}
      </svg>
    </div>
  );
}

export function Skeleton({ w = "100%", h = 14, r }: { w?: number | string; h?: number; r?: number }) {
  return <span className="skel" style={{ width: w, height: h, borderRadius: r }} aria-hidden="true" />;
}

/** Token logo with the chain logo as a corner badge, the way real wallets show USDC-on-Base. */
export function AssetMark({ chain, sym, size = 38 }: { chain: "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood"; sym: string; size?: number }) {
  const token = sym === "SEI" ? "/tokens/sei.svg" : sym === "USDC" || sym === "USDC" || sym === "USDG" || sym === "USDG" ? "/tokens/usdc.svg" : null;
  const badge = Math.round(size * 0.44);
  return (
    <span className="assetmark" style={{ width: size, height: size }} aria-hidden="true">
      {token
        ? <img className="assetmark-token" src={token} width={size} height={size} alt="" decoding="async" />
        : <span className="assetmark-token" style={{ width: size, height: size, display: "grid", placeItems: "center", fontSize: Math.max(10, size * 0.34), fontWeight: 600 }}>{sym.slice(0, 1)}</span>}
      <img className="assetmark-chain" src={`/chains/${chain}.svg`} width={badge} height={badge} alt="" decoding="async" />
    </span>
  );
}

// ------------------------------------------------------------------ craft flow kit (2026-12-16 polish)
/** One clear heading per money flow: what this screen does, in plain words. */
export function FlowHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="flow-head">
      <h2>{title}</h2>
      <p className="intro">{sub}</p>
    </div>
  );
}

/** Numbered step label so every form reads top-to-bottom the same way. */
export function StepLabel({ n, children }: { n: number; children: React.ReactNode }) {
  return <span className="step-label"><span className="step-n" aria-hidden="true">{n}</span>{children}</span>;
}

/** The balance a flow spends from, always visible before amount entry. */
export function BalanceStrip({ chain, label, amount, sym, note }: {
  chain: "sei" | "base" | "stellar" | "elysium" | "bnb" | "celo" | "robinhood"; label: string; amount: string; sym: string; note?: string;
}) {
  return (
    <div className="balance-strip" aria-label={`${label}: ${amount} ${sym}`}>
      <AssetMark chain={chain} sym={sym} size={36} />
      <span className="bs-t"><b>{label}</b>{note ? <small>{note}</small> : null}</span>
      <span className="bs-v">{amount} <span className="sym">{sym}</span></span>
    </div>
  );
}

/** Confirm summary: exactly what leaves, fee, and where it lands. */
export function Summary({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="kv summary" aria-label="Summary">
      {rows.map(([k, v]) => (
        <div className="sum-row" key={k}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

/**
 * Destination address field with Paste and camera Scan. Scan uses the
 * browser BarcodeDetector where available and fails plainly where not;
 * paste is always there. Extracts a bare address from common QR payloads.
 */
export function AddressField({ id, label, value, onChange, placeholder, help, say }: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  placeholder: string; help?: React.ReactNode; say?: (m: string) => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [scanErr, setScanErr] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stop = () => { streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null; setScanning(false); };
  useEffect(() => stop, []);
  const scan = async () => {
    setScanErr(null);
    const BD = (window as any).BarcodeDetector;
    if (!BD || !navigator.mediaDevices?.getUserMedia) {
      setScanErr("Camera scanning isn't available in this browser. Paste the address instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setScanning(true);
      requestAnimationFrame(async () => {
        const v = videoRef.current;
        if (!v) { stop(); return; }
        v.srcObject = stream;
        await v.play().catch(() => {});
        const det = new BD({ formats: ["qr_code"] });
        const t0 = Date.now();
        const tick = async () => {
          if (!streamRef.current) return;
          if (Date.now() - t0 > 60_000) { stop(); setScanErr("No QR found. Try again, or paste the address."); return; }
          try {
            const codes = await det.detect(v);
            const raw: string | undefined = codes?.[0]?.rawValue;
            if (raw) {
              const m = raw.match(/0x[0-9a-fA-F]{40}/) ?? raw.match(/\bG[A-Z2-7]{55}\b/) ?? raw.match(/batin1[0-9a-z]+/i);
              onChange((m ? m[0] : raw).trim());
              stop();
              say?.("Address scanned. Check it before you confirm.");
              return;
            }
          } catch { /* keep looking */ }
          requestAnimationFrame(tick);
        };
        tick();
      });
    } catch {
      setScanErr("Camera was blocked. Allow camera access, or paste the address instead.");
    }
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input mono addr-input" placeholder={placeholder} value={value}
        onChange={(e) => onChange(e.target.value)} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="off" />
      <div className="chips">
        <button className="chip" type="button" onClick={async () => {
          try { onChange((await navigator.clipboard.readText()).trim()); }
          catch { say?.("Paste isn't allowed here. Long-press the box instead."); }
        }}>Paste</button>
        <button className="chip" type="button" onClick={scanning ? stop : scan} aria-pressed={scanning}>
          {scanning ? "Stop camera" : "Scan QR"}
        </button>
        {value.trim() ? <button className="chip" type="button" onClick={() => onChange("")}>Clear</button> : null}
      </div>
      {scanning ? (
        <div className="scan-frame">
          <video ref={videoRef} playsInline muted aria-label="Camera preview for scanning an address QR code" />
          <span className="scan-reticle" aria-hidden="true" />
          <p className="scan-hint">Point at the address QR code</p>
        </div>
      ) : null}
      {scanErr ? <p className="field err" role="alert">{scanErr}</p> : null}
      {help ? <p className="help">{help}</p> : null}
    </div>
  );
}

/** The line: what the public chain records, above; what only this wallet can read, below. */
export function Seen({ chain, you, compact }: { chain: React.ReactNode; you: React.ReactNode; compact?: boolean }) {
  return (
    <dl className={compact ? "seen compact" : "seen"} aria-label="What is public and what is private">
      <div className="up"><dt>The chain sees</dt><dd>{chain}</dd></div>
      <div className="dn"><dt>Only you see</dt><dd>{you}</dd></div>
    </dl>
  );
}

/** A small tap that folds away how something works. Labels and warnings stay outside it. */
export function Info({ label = "How this works", children }: { label?: string; children: React.ReactNode }) {
  return (
    <details className="info">
      <summary>{label}</summary>
      <div className="info-body">{children}</div>
    </details>
  );
}
