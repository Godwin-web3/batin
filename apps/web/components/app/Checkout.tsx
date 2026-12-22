"use client";
// Hosted checkout for apps/shops: /checkout?amount=&name=&reference=&success=
// Receiver passkey-creates claim identity if needed; payer pays via request QR/link.
// URL params are attacker-controlled: nothing is created until the receiver
// sees the prefilled terms and taps create, and return links are labelled
// with the exact origin they leave Batin for.
import { useEffect,useState } from "react";
import { parseCheckoutParams } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { MerchantRequestCard, RequestList } from "./Merchant";
import { StartFlow } from "./Start";
import { Top, Busy } from "./chrome";
import { Unlock } from "./Onboarding";
export function Checkout({ back }: { back?: () => void } = {}){
  const w=useWallet(); const [p,setP]=useState<any>(null); const [bad,setBad]=useState<string|null>(null);
  useEffect(()=>{ try{ setP(parseCheckoutParams(new URLSearchParams(location.search))); }
    catch{ setBad("This checkout link has an invalid amount or asset. Nothing was created. Ask the shop for a fresh link."); } },[]);
  if(bad) return <div className="app"><Top title="Checkout" onBack={back} /><div className="app-col"><main><div className="screen">
    <div className="notice rubric" role="alert"><p>{bad}</p></div>
    <a className="btn ghost block" href="/app">Open Batin</a></div></main></div></div>;
  if(!p||w.phase==="loading") return <div className="app"><Top title="Checkout" onBack={back} /><div className="app-col"><main><Busy text="Opening…"/></main></div></div>;
  if(w.phase==="locked") return <div className="app"><Unlock onRestoreDifferent={()=>{}}/></div>;
  if(w.phase!=="ready") return <div className="app"><Top title="Checkout" onBack={back} /><div className="app-col"><main><div className="screen">
    <StartFlow context="checkout" onWallet={(how:any)=>w.create(how)} onRestore={()=>{}}/></div></main></div></div>;
  const sym=p.asset===3?"USDG":p.asset===4?"cNGN":"USDC";
  const originOf=(u?:string)=>{ try{ return u?new URL(u).origin:null; }catch{ return null; } };
  const successOrigin=originOf(p.successUrl); const cancelOrigin=originOf(p.cancelUrl);
  return <div className="app"><Top title="Checkout" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>{p.amount?`${p.amount} ${sym}`:"Checkout"}</h2><p className="intro">Share the link, or show its QR at the counter. Shoppers pay from any wallet; sales settle privately.</p>
    {(p.amount||p.name||p.reference)?<div className="notice"><p><strong>Check these terms before creating.</strong> They came from the checkout link, not from you.</p>
      <dl className="kv">
        {p.amount?<><dt>Amount</dt><dd>{p.amount} {sym}</dd></>:null}
        {p.name?<><dt>Name shown</dt><dd>{p.name}</dd></>:null}
        {p.purpose?<><dt>Purpose</dt><dd>{p.purpose}</dd></>:null}
        {p.reference?<><dt>Reference</dt><dd className="mono">{p.reference}</dd></>:null}
      </dl>
      <p className="tiny">Edit anything wrong below, then tap create. Nothing exists until you do.</p></div>:null}
    <MerchantRequestCard initial={{amount:p.amount||"",name:p.name||"",purpose:p.purpose||"",reference:p.reference||"",expirySecs:86400,assetId:p.asset??2}} linkFirst/>
    <RequestList/>
    {p.successUrl&&successOrigin?<a className="btn ghost block" href={p.successUrl} rel="noreferrer">Return to shop at {successOrigin} (leaves Batin)</a>:null}
    {p.cancelUrl&&cancelOrigin?<a className="btn ghost block" href={p.cancelUrl} rel="noreferrer">Cancel and return to {cancelOrigin} (leaves Batin)</a>:null}
    <p className="tiny">Testnet only. Not audited. Developers can track status and webhooks with /api/checkout/v1. <a href="/docs/checkout">Checkout docs</a></p>
  </div></main></div></div>;
}
