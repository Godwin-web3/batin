"use client";
// Phone-number identity: register number -> batin address (OTP verified,
// number hashed, never on-chain). The record is signed by the address's
// view key; payers verify it and see the fingerprint before paying.
import { useState } from "react";
import { phoneLookupId, normalizePhone, merchantRequestFor, formatMerchantRequest, verifyPhoneRecord } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { Top } from "./chrome";
import { ShareCopy, useToast } from "./ui";
import { checkDirectoryRecord, confirmPin, directoryWarning } from "@/lib/wallet/redirection";
export function PhoneClaim({ back }: { back?: () => void } = {}){
  const w=useWallet(); const [toast,say]=useToast();
  const [phone,setPhone]=useState(""); const [code,setCode]=useState(""); const [step,setStep]=useState<"idle"|"otp"|"done">("idle");
  const [err,setErr]=useState(""); const [payUrl,setPayUrl]=useState(""); const [lookup,setLookup]=useState("");
  const [found,setFound]=useState<any>(null);
  const call=async(body:any)=>{ const r=await fetch("/api/phone/v1",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}); const j=await r.json().catch(()=>({})); if(!r.ok) throw new Error(j.error||"failed"); return j; };
  const start=async()=>{ setErr(""); try{ if(!w.address) throw new Error("Unlock/create your Batin wallet first (open /app)."); const id=await phoneLookupId(phone); const sig=w.signPhone(id); const j=await call({action:"start",id,address:w.address,sig}); setStep("otp"); if(j.devCode) say(`Testnet OTP: ${j.devCode}`); }catch(e:any){setErr(e.message);} };
  const verify=async()=>{ setErr(""); try{ if(!w.address) throw new Error("Unlock/create your Batin wallet first (open /app)."); const id=await phoneLookupId(phone); const sig=w.signPhone(id); await call({action:"verify",id,code,address:w.address,sig}); confirmPin("phone",normalizePhone(phone),w.address); setStep("done"); }catch(e:any){setErr(e.message);} };
  const find=async()=>{ setErr(""); setPayUrl(""); setFound(null); try{ const id=await phoneLookupId(lookup); const j=await call({action:"lookup",id});
    const check=checkDirectoryRecord("phone",normalizePhone(lookup),j.address,()=>verifyPhoneRecord(id,j.address,j.sig));
    setFound({...j,...check,warning:directoryWarning(check.verified,check.pin)}); }catch(e:any){setErr(e.message);} };
  const confirm=()=>{ if(!found) return; confirmPin("phone",normalizePhone(lookup),found.address);
    const req=merchantRequestFor(found.address,{purpose:"Phone payment"}); setPayUrl(formatMerchantRequest(req,location.origin)); };
  return <div className="app"><Top title="Pay by phone number" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>Phone-number payments</h2>
    <p className="intro">Let people pay your phone number. It&apos;s never on-chain.</p>
    <div className="field"><label htmlFor="ph-1">Your phone number, international format</label><input id="ph-1" className="input" placeholder="+2348012345678" value={phone} onChange={e=>setPhone(e.target.value)}/></div>
    {step==="idle"&&<button className="btn block" onClick={start}>Send verification code</button>}
    {step==="otp"&&(<> <div className="field"><label htmlFor="ph-2">Verification code</label><input id="ph-2" className="input" inputMode="numeric" value={code} onChange={e=>setCode(e.target.value)}/></div>
      <button className="btn block" onClick={verify}>Verify and register</button></>)}
    {step==="done"&&<p className="intro">Registered. Anyone can now pay {normalizePhone(phone)} privately.</p>}
    <hr/>
    <div className="field"><label htmlFor="ph-3">Pay someone by number</label><input id="ph-3" className="input" placeholder="+2348012345678" value={lookup} onChange={e=>setLookup(e.target.value)}/></div>
    <button className="btn block" onClick={find}>Look up number</button>
    {found&&<div className="notice"><p>Pay <strong>{normalizePhone(lookup)}</strong>?</p>
      <p className="tiny">Fingerprint <span className="mono">{found.fingerprint}</span>{found.verified?" · signature checked on this device":" · unsigned record"}</p>
      {found.warning?<p className="field err" role="alert">{found.warning}</p>:<p className="tiny">Check it&apos;s the right person before paying.</p>}
      <button className="btn block" onClick={confirm}>{found.pin.status==="changed"?"Yes, pay the new address":"Yes, get payment link"}</button></div>}
    {payUrl&&<ShareCopy value={payUrl} label="Share payment link" shareTitle="Pay privately on Batin" toast={say} copyWarning="Copied payment link."/>}
    {err?<p className="field err" role="alert">{err}</p>:null}
    <p className="tiny">Off until SMS checks are ready. Honest limit: to look a number up, this device sends a hash of it. The directory stores that hash scrambled with a server key, so a leaked copy does not reveal numbers, but Batin&apos;s server could test guesses against its own key, and anyone can ask the lookup whether a number is registered (rate-limited). Registering links your number to your Batin address for anyone who already knows the number.</p>
    {toast}
  </div></main></div></div>;
}
