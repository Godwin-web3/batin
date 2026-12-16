"use client";
// Merchant POS: phone till. Keypad amount -> payment QR (request) -> paid
// confirmation from ask matching on sync. Payer needs no Batin account.
import { useState } from "react";
import Link from "next/link";
import { useWallet } from "./WalletProvider";
import { MerchantRequestCard, RequestList } from "./Merchant";
import { Top, Busy } from "./chrome";
import { Unlock } from "./Onboarding";
export function Pos(){
  const w=useWallet(); const [amt,setAmt]=useState(""); const [charge,setCharge]=useState<string|null>(null);
  if(w.phase==="loading") return <div className="app"><Top title="Point of sale"/><div className="app-col"><main><Busy text="Opening…"/></main></div></div>;
  if(w.phase!=="ready") return <div className="app"><Unlock onRestoreDifferent={()=>{}}/></div>;
  const key=(k:string)=>setAmt(a=>k==="⌫"?a.slice(0,-1):k==="."?(a.includes(".")?a:a+"."):(a+k).replace(/^0+(?=\d)/,"").slice(0,12));
  return <div className="app"><Top title="Point of sale"/><div className="app-col"><main id="main"><div className="screen">
    <h2>Charge privately</h2><p className="intro">Enter amount, show QR. Customer pays normal USDC from any wallet or privately from Batin. Money lands in your private balance.</p>
    {!charge?(<>
      <div style={{textAlign:"center",fontSize:44,fontWeight:700}}>{amt||"0"} <small>USDC</small></div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,1fr)",gap:8}}>{["1","2","3","4","5","6","7","8","9",".","0","⌫"].map(k=><button key={k} className="btn ghost" style={{fontSize:22,padding:16}} onClick={()=>key(k)}>{k}</button>)}</div>
      <button className="btn block" disabled={!amt||Number(amt)<=0} onClick={()=>setCharge(amt)}>Show payment QR</button>
    </>):(<>
      <MerchantRequestCard initial={{amount:charge,purpose:"Point of sale",expirySecs:3600}} autoCreate/>
      <button className="btn ghost block" onClick={()=>{setCharge(null);setAmt("");}}>New sale</button>
    </>)}
    <RequestList/>
    <Link href="/app" className="btn ghost block">Open wallet</Link>
    <p className="tiny">Testnet only. Paid status marks on sync when matching payment arrives.</p>
  </div></main></div></div>;
}
