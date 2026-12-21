"use client";
// Phone-number identity: register number -> batin address (OTP verified,
// number hashed, never on-chain). Payer looks up number, gets payment link.
import { useState } from "react";
import { phoneLookupId, normalizePhone, merchantRequestFor, formatMerchantRequest } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { Top } from "./chrome";
import { ShareCopy, useToast } from "./ui";
export function PhoneClaim({ back }: { back?: () => void } = {}){
  const w=useWallet(); const [toast,say]=useToast();
  const [phone,setPhone]=useState(""); const [code,setCode]=useState(""); const [step,setStep]=useState<"idle"|"otp"|"done">("idle");
  const [err,setErr]=useState(""); const [payUrl,setPayUrl]=useState(""); const [lookup,setLookup]=useState("");
  const call=async(body:any)=>{ const r=await fetch("/api/phone/v1",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}); const j=await r.json().catch(()=>({})); if(!r.ok) throw new Error(j.error||"failed"); return j; };
  const start=async()=>{ setErr(""); try{ if(!w.address) throw new Error("Unlock/create your Batin wallet first (open /app)."); const id=await phoneLookupId(phone); const j=await call({action:"start",id,address:w.address}); setStep("otp"); if(j.devCode) say(`Testnet OTP: ${j.devCode}`); }catch(e:any){setErr(e.message);} };
  const verify=async()=>{ setErr(""); try{ const id=await phoneLookupId(phone); await call({action:"verify",id,code,address:w.address}); setStep("done"); }catch(e:any){setErr(e.message);} };
  const find=async()=>{ setErr(""); setPayUrl(""); try{ const id=await phoneLookupId(lookup); const j=await call({action:"lookup",id}); const req=merchantRequestFor(j.address,{purpose:"Phone payment"}); setPayUrl(formatMerchantRequest(req,location.origin)); }catch(e:any){setErr(e.message);} };
  return <div className="app"><Top title="Pay by phone number" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>Phone-number payments</h2>
    <p className="intro">Register your number once. People pay your number; money lands in your private balance. Your number is hashed, never on-chain and never in the payment link.</p>
    <div className="field"><label htmlFor="ph-1">Your phone number, international format</label><input id="ph-1" className="input" placeholder="+2348012345678" value={phone} onChange={e=>setPhone(e.target.value)}/></div>
    {step==="idle"&&<button className="btn block" onClick={start}>Send verification code</button>}
    {step==="otp"&&(<> <div className="field"><label htmlFor="ph-2">Verification code</label><input id="ph-2" className="input" inputMode="numeric" value={code} onChange={e=>setCode(e.target.value)}/></div>
      <button className="btn block" onClick={verify}>Verify and register</button></>)}
    {step==="done"&&<p className="intro">Registered. Anyone can now pay {normalizePhone(phone)} privately.</p>}
    <hr/>
    <div className="field"><label htmlFor="ph-3">Pay someone by number</label><input id="ph-3" className="input" placeholder="+2348012345678" value={lookup} onChange={e=>setLookup(e.target.value)}/></div>
    <button className="btn block" onClick={find}>Get payment link</button>
    {payUrl&&<ShareCopy value={payUrl} label="Share payment link" shareTitle="Pay privately on Batin" toast={say} copyWarning="Copied payment link."/>}
    {err?<p className="field err" role="alert">{err}</p>:null}
    <p className="tiny">Registration is off until SMS verification is available. Directory stores only a hashed number and your batin address. Lookup is rate-limited.</p>
    {toast}
  </div></main></div></div>;
}
