"use client";
// $handle: claim a name linked to your passkey wallet. The claim is signed
// by your wallet's view key; payers verify that signature on their device
// and see the address fingerprint before paying. No bearer secret is stored.
import { useState } from "react";
import { merchantRequestFor, formatMerchantRequest, verifyHandleRecord, normalizeHandle } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { Top } from "./chrome";
import { ShareCopy, useToast } from "./ui";
import { checkDirectoryRecord, confirmPin, directoryWarning } from "@/lib/wallet/redirection";
export function HandlePay({ back }: { back?: () => void } = {}) {
  const w = useWallet(); const [toast, say] = useToast();
  const [handle, setHandle] = useState(""); const [name, setName] = useState("");
  const [lookup, setLookup] = useState(""); const [found, setFound] = useState<any>(null);
  const [payUrl, setPayUrl] = useState(""); const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const call = async (body: any) => { const r = await fetch("/api/handle/v1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "failed"); return j; };
  const claim = async () => { setErr(""); try {
    if (!w.address) throw new Error("Unlock/create your Batin wallet first (open /app).");
    const h = normalizeHandle(handle);
    const sig = w.signHandle(h, name.trim());
    const j = await call({ action: "claim", handle: h, displayName: name, address: w.address, sig });
    confirmPin("handle", j.handle, w.address);
    setDone(`$${j.handle} is yours. Payers see "${j.displayName}" and your fingerprint, and Batin checks your signature on their device before they pay.`);
  } catch (e: any) { setErr(e.message); } };
  const find = async () => { setErr(""); setFound(null); setPayUrl(""); try {
    const j = await call({ action: "lookup", handle: lookup });
    const check = checkDirectoryRecord("handle", j.handle, j.address,
      () => verifyHandleRecord(j.handle, j.displayName, j.address, j.sig));
    setFound({ ...j, ...check, warning: directoryWarning(check.verified, check.pin) });
  } catch (e: any) { setErr(e.message); } };
  const confirm = () => { if (!found) return;
    confirmPin("handle", found.handle, found.address);
    const req = merchantRequestFor(found.address, { name: found.displayName, purpose: `Payment to $${found.handle}` });
    setPayUrl(formatMerchantRequest(req, location.origin)); };
  return <div className="app"><Top title="Pay by handle" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>Your $handle</h2>
    <p className="intro">Claim a handle people can pay instead of your address.</p>
    <div className="field"><label htmlFor="hd-1">Handle</label><input id="hd-1" className="input" placeholder="$yourname" value={handle} onChange={e => setHandle(e.target.value)} /></div>
    <div className="field"><label htmlFor="hd-2">Name payers see</label><input id="hd-2" className="input" placeholder="Your name or shop name" value={name} onChange={e => setName(e.target.value)} /></div>
    <button className="btn block" onClick={claim}>Claim handle</button>
    {done && <p className="intro" role="status">{done}</p>}
    <hr />
    <div className="field"><label htmlFor="hd-3">Pay someone by handle</label><input id="hd-3" className="input" placeholder="$theirname" value={lookup} onChange={e => setLookup(e.target.value)} /></div>
    <button className="btn block" onClick={find}>Look up</button>
    {found && <div className="notice"><p>Pay <strong>{found.displayName}</strong> (${found.handle})?</p>
      <p className="tiny">Fingerprint <span className="mono">{found.fingerprint}</span>{found.verified ? " · signature checked on this device" : " · unsigned record"}</p>
      {found.warning ? <p className="field err" role="alert">{found.warning}</p> : <p className="tiny">Check it&apos;s the right person before paying.</p>}
      <button className="btn block" onClick={confirm}>{found.pin.status === "changed" ? "Yes, pay the new address" : `Yes, this is ${found.displayName}`}</button></div>}
    {payUrl && <ShareCopy value={payUrl} label="Open payment link" shareTitle="Pay privately on Batin" toast={say} copyWarning="Copied payment link." />}
    {err ? <p className="field err" role="alert">{err}</p> : null}
    <p className="tiny">Testnet only, unaudited. Reserved names are blocked. Lookup is rate-limited. Anyone can claim an unclaimed handle first, so check the fingerprint with the person another way the first time.</p>
    {toast}
  </div></main></div></div>;
}
