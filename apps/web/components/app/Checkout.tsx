"use client";
// Hosted checkout for apps/shops: /checkout?amount=&name=&reference=&success=
// Receiver passkey-creates claim identity if needed; payer pays via request QR/link.
import { useEffect,useState } from "react";
import { parseCheckoutParams } from "@batin/sdk";
import { useWallet } from "./WalletProvider";
import { MerchantRequestCard, RequestList } from "./Merchant";
import { StartFlow } from "./Start";
import { Top, Busy } from "./chrome";
import { Unlock } from "./Onboarding";
export function Checkout({ back }: { back?: () => void } = {}){
  const w=useWallet(); const [p,setP]=useState<any>(null);
  useEffect(()=>{ setP(parseCheckoutParams(new URLSearchParams(location.search))); },[]);
  if(!p||w.phase==="loading") return <div className="app"><Top title="Checkout" onBack={back} /><div className="app-col"><main><Busy text="Opening…"/></main></div></div>;
  if(w.phase==="locked") return <div className="app"><Unlock onRestoreDifferent={()=>{}}/></div>;
  if(w.phase!=="ready") return <div className="app"><Top title="Checkout" onBack={back} /><div className="app-col"><main><div className="screen">
    <StartFlow context="checkout" onWallet={(how:any)=>w.create(how)} onRestore={()=>{}}/>
  </div></main></div></div>;
  return <div className="app"><Top title="Checkout" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>{p.amount?`${p.amount} ${p.asset===3?"USDG":p.asset===4?"cNGN":"USDC"}`:"Checkout"}</h2><p className="intro">Share the link, or show its QR at the counter. Shoppers pay from any wallet; sales settle privately.</p>
    <MerchantRequestCard initial={{amount:p.amount||"",name:p.name||"",purpose:p.purpose||"",reference:p.reference||"",expirySecs:86400,assetId:p.asset??2}} autoCreate={!!p.amount} linkFirst/>
    <RequestList/>
    {p.successUrl?<a className="btn ghost block" href={p.successUrl}>Return to shop</a>:null}
    <p className="tiny">Testnet only. Not audited. Developers can track status and webhooks with /api/checkout/v1. <a href="/docs/checkout">Checkout docs</a></p>
  </div></main></div></div>;
}
