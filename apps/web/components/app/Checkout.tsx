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
  if(!p||w.phase==="loading") return <div className="app"><Top title="Batin checkout" onBack={back} /><div className="app-col"><main><Busy text="Opening…"/></main></div></div>;
  if(w.phase==="locked") return <div className="app"><Unlock onRestoreDifferent={()=>{}}/></div>;
  if(w.phase!=="ready") return <div className="app"><Top title="Batin checkout" onBack={back} /><div className="app-col"><main><div className="screen">
    <h2>{p.amount?`${p.amount} USDC`:"Get paid privately"}</h2>
    <p className="intro">One passkey tap creates your claim identity. Your checkout QR appears right after; payment lands in your private balance.</p>
    <StartFlow lead={<></>} onWallet={(how:any)=>w.create(how)} onRestore={()=>{}}/>
  </div></main></div></div>;
  return <div className="app"><Top title="Batin checkout" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    <h2>Checkout</h2><p className="intro">Show QR or share link. Payer connects any wallet and pays normal USDC, or pays privately from Batin. It shields into your private balance automatically.</p>
    <MerchantRequestCard initial={{amount:p.amount||"",name:p.name||"",purpose:p.purpose||"",reference:p.reference||"",expirySecs:86400}} autoCreate={!!p.amount}/>
    <RequestList/>
    {p.successUrl?<a className="btn ghost block" href={p.successUrl}>Return to shop</a>:null}
    <p className="tiny">Testnet only, unaudited. Developers: status/webhook API at /api/checkout/v1 — see docs.</p>
  </div></main></div></div>;
}
