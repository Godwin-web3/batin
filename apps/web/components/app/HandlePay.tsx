"use client";
// $handle: claim a name linked to your passkey wallet. Payer enters handle,
// sees receiver name, confirms before paying. No SMS, no phone number.
import { useState } from "react";
import { merchantRequestFor, formatMerchantRequest } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { Top } from "./chrome";
import { ShareCopy, useToast } from "./ui";
export function HandlePay({ back }: { back?: () => void } = {}) {
  const w = useWallet(); const [toast, say] = useToast();
  const [handle, setHandle] = useState(""); const [name, setName] = useState("");
  const [lookup, setLookup] = useState(""); const [found, setFound] = useState<any>(null);
  const [payUrl, setPayUrl] = useState(""); const [err, setErr] = useState(""); const [done, setDone] = useState("");
  const call = async (body: any) => { const r = await fetch("/api/handle/v1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "failed"); return j; };
  const claim = async () => { setErr(""); try {
    if (!w.address) throw new Error("Unlock/create your Batin wallet first (open /app).");
    const j = await call({ action: "claim", handle, displayName: name, address: w.address });
    if (j.claimSecret) localStorage.setItem("batin.handle.secret." + j.handle, j.claimSecret);
    setDone(`$${j.handle} is yours. Payers see "${j.displayName}" and confirm before paying.`);
  } catch (e: any) { setErr(e.message); } };
  const find = async () => { setErr(""); setFound(null); setPayUrl(""); try {
    setFound(await call({ action: "lookup", handle: lookup }));
  } catch (e: any) { setErr(e.message); } };
  const confirm = () => { if (!found) return;
    const req = merchantRequestFor(found.address, { name: found.displayName, purpose: `Payment to $${found.handle}` });
    setPayUrl(formatMerchantRequest(req, location.origin)); };
  return <div className="app"><Top title="Pay by handle" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>Your $handle</h2>
    <p className="intro">Claim a name linked to your wallet. People pay your handle, see your name, and confirm before sending. Money lands in your private balance. No phone number, no SMS.</p>
    <div className="field"><label htmlFor="hd-1">Handle</label><input id="hd-1" className="input" placeholder="$yourname" value={handle} onChange={e => setHandle(e.target.value)} /></div>
    <div className="field"><label htmlFor="hd-2">Name payers see</label><input id="hd-2" className="input" placeholder="Your name or shop name" value={name} onChange={e => setName(e.target.value)} /></div>
    <button className="btn block" onClick={claim}>Claim handle</button>
    {done && <p className="intro" role="status">{done}</p>}
    <hr />
    <div className="field"><label htmlFor="hd-3">Pay someone by handle</label><input id="hd-3" className="input" placeholder="$theirname" value={lookup} onChange={e => setLookup(e.target.value)} /></div>
    <button className="btn block" onClick={find}>Look up</button>
    {found && <div className="notice"><p>Pay <strong>{found.displayName}</strong> (${found.handle})?</p>
      <p className="tiny">Check this is the right person before paying. Handles cannot be taken by anyone else once claimed.</p>
      <button className="btn block" onClick={confirm}>Yes, this is {found.displayName}</button></div>}
    {payUrl && <ShareCopy value={payUrl} label="Open payment link" shareTitle="Pay privately on Batin" toast={say} copyWarning="Copied payment link." />}
    {err ? <p className="field err" role="alert">{err}</p> : null}
    <p className="tiny">Testnet only, unaudited. Reserved names are blocked. Lookup is rate-limited.</p>
    {toast}
  </div></main></div></div>;
}
