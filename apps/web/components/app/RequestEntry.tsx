"use client";
// /r's first paint. Same idea as /app: the welcome screen is static, and the wallet
// (SDK, curves, prover) loads only if this phone already has a wallet, or after Start.
// The amount and the note are read from the fragment here, with no curve code.
import { lazy, Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { StartFlow, RequestLead, type NewWalletHow } from "./Start";
import { Top, Busy } from "./chrome";
import { hasVault } from "@/lib/wallet/quick";
import { CONTRACTS, NETWORK } from "@/lib/config";
import type { Intent } from "./AppShell";
import { IconWarn } from "./icons";

const STASH = "batin.v1.pay-request";
const load = () => import("./WalletApp");
const RequestApp = lazy(() => load().then((m) => ({ default: m.RequestApp })));
let warmed = false;
const warm = () => { if (!warmed) { warmed = true; load().catch(() => { warmed = false; }); } };

type Lead = { tokenId: bigint; amount: bigint; label: string; hasDeposit?: boolean };

function b64urlToBytes(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Enough of the fragment to show the amount, or to reject a link that is not for this pool. The point check happens once the wallet is open. */
function previewRequest(raw: string): { ok: true; lead: Lead } | { ok: false; message: string } {
  const frag = raw.includes("#") ? raw.slice(raw.indexOf("#") + 1) : raw;
  if (frag.startsWith("v2.") || frag.startsWith("v3.")) {
    // Merchant request: amount 12B || expiry 6B || address 64B || name/purpose/ref
    // (v3 appends deposit addresses for pay-from-any-wallet).
    let bytes: Uint8Array;
    try { bytes = b64urlToBytes(frag.slice(3)); } catch { return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." }; }
    if (bytes.length < 85) return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." };
    let amount = 0n;
    for (let i = 0; i < 12; i++) amount = (amount << 8n) + BigInt(bytes[i]);
    let expiry = 0n;
    for (let i = 12; i < 18; i++) expiry = (expiry << 8n) + BigInt(bytes[i]);
    if (expiry > 0n && BigInt(Math.floor(Date.now() / 1000)) > expiry) {
      return { ok: false, message: "This payment request has expired. Ask them for a new QR — nothing was paid." };
    }
    let i = 82;
    const field = () => { const len = bytes[i++]; const t = new TextDecoder().decode(bytes.subarray(i, i + len)); i += len; return t; };
    try {
      const name = field(); const purpose = field(); field(); // reference
      let hasDeposit = false;
      if (frag.startsWith("v3.")) {
        if (i + 21 > bytes.length) return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." };
        hasDeposit = bytes.subarray(i, i + 20).some((b) => b !== 0) || bytes[i + 20] > 0;
      }
      const label = [name ? `Pay ${name}` : "", purpose].filter(Boolean).join(" — ");
      return { ok: true, lead: { tokenId: 2n, amount, label, hasDeposit } };
    } catch { return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." }; }
  }
  const m = /^v1\.(\d{1,20})\.(0x[0-9a-fA-F]{40})\.([A-Za-z0-9_-]+)$/.exec(frag);
  if (!m) return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." };
  if (m[1] !== String(NETWORK.chainId) || m[2].toLowerCase() !== CONTRACTS.pool.toLowerCase()) {
    return { ok: false, message: "This request is for a different network or pool than this app." };
  }
  let bytes: Uint8Array;
  try { bytes = b64urlToBytes(m[3]); } catch { return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." }; }
  if (bytes.length < 78 || bytes.length > 78 + 48 || bytes[77] !== bytes.length - 78) {
    return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." };
  }
  const tokenId = BigInt(bytes[0]);
  if (tokenId !== 0n && tokenId !== 1n && tokenId !== 2n) return { ok: false, message: "This request names an asset Batin doesn't know." };
  let amount = 0n;
  for (let i = 1; i < 13; i++) amount = (amount << 8n) + BigInt(bytes[i]);
  if (amount > 0n && tokenId === 0n) return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." };
  let label: string;
  try { label = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(78)); }
  catch { return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." }; }
  if (label.normalize("NFKC").trim().replace(/[\u0000-\u001F\u007F]/g, "") !== label) {
    return { ok: false, message: "This isn't a complete Batin payment request. Ask them to share it again." };
  }
  return { ok: true, lead: { tokenId, amount, label } };
}

export function RequestEntry() {
  const [boot, setBoot] = useState<Intent | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lead, setLead] = useState<Lead | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let raw = "";
    const h = location.hash;
    if (h.length > 1) {
      history.replaceState(history.state, "", location.pathname + location.search);
      try { sessionStorage.setItem(STASH, h); } catch { /* private mode */ }
      raw = h;
    } else {
      try { raw = sessionStorage.getItem(STASH) ?? ""; } catch { raw = ""; }
    }
    let deposit = false;
    if (!raw) setProblem("gone");
    else {
      const p = previewRequest(raw);
      if (p.ok) { setLead(p.lead); deposit = !!p.lead.hasDeposit; }
      else setProblem(p.message);
    }
    // Pay-from-any-wallet needs no wallet: go straight to the pay options.
    if (hasVault() || deposit) setBoot({ kind: "open" });
    else document.documentElement.classList.remove("has-vault");
  }, []);

  const opening = <div className="app"><main id="main"><Top title="Payment request" /><div className="app-col"><Busy text="Opening the request…" /></div></main></div>;
  if (boot) {
    return <Suspense fallback={opening}><RequestApp boot={boot} onExit={() => { document.documentElement.classList.remove("has-vault"); setBoot(null); }} /></Suspense>;
  }
  if (problem) {
    return (
      <div className="app"><main id="main"><Top title="Payment request" /><div className="app-col"><div className="screen">
        <h2>{problem === "gone" ? "Open the request again" : "Can't use this request"}</h2>
        {problem === "gone"
          ? <p className="intro">The app takes the request out of the address bar as soon as it opens, so reloading this page loses it. Open the original link from your message.</p>
          : <div className="notice rubric withicon" role="alert"><IconWarn width={20} height={20} aria-hidden="true" /><p>{problem}</p></div>}
        <Link href="/app" className="btn ghost block">Go to the wallet</Link>
      </div></div></main></div>
    );
  }
  return (
    <div className="app"><main id="main"><Top title="Payment request" /><div className="app-col">
      <StartFlow
        context="request"
        lead={lead ? <RequestLead tokenId={lead.tokenId} amount={lead.amount} label={lead.label} /> : undefined}
        onWarm={warm}
        notice={notice}
        onRestore={() => setBoot({ kind: "restore" })}
        onWallet={(how: NewWalletHow) => new Promise<void>((done, fail) => {
          let raw = "";
          try { raw = sessionStorage.getItem(STASH) ?? ""; } catch { raw = ""; }
          // Curve check only after the tap, so the first screen does not download the SDK.
          import("../../../../packages/sdk/src/request.ts").then(({ parseRequest, parseMerchantRequest, isMerchantRequest }) => {
            try {
              if (isMerchantRequest(raw)) { parseMerchantRequest(raw); }
              else {
              const r = parseRequest(raw);
              if (r.chainId !== BigInt(NETWORK.chainId) || r.pool.toLowerCase() !== CONTRACTS.pool.toLowerCase()) {
                throw new Error("This request is for a different network or pool than this app.");
              }
              if (r.tokenId !== 0n && r.tokenId !== 1n && r.tokenId !== 2n) throw new Error("This request names an asset Batin doesn't know.");
              }
            } catch (e) {
              const message = e instanceof Error ? e.message : "";
              setProblem(/network or pool|asset Batin/.test(message) ? message : "This isn't a complete Batin payment request. Ask them to share it again.");
              return;
            }
            setBoot({
              kind: "new", how, done,
              fail: (err: unknown) => {
                const message = err instanceof Error ? err.message : "Something went wrong";
                setNotice(`${message}. Nothing was saved; tap Start to try again.`);
                setBoot(null);
                fail(err);
              },
            });
          }).catch(() => setProblem("This isn't a complete Batin payment request. Ask them to share it again."));
        })}
      />
    </div></main></div>
  );
}
