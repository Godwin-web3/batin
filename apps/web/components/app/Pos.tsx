"use client";
// Merchant POS: phone till. Keypad amount -> payment QR (request) -> paid
// confirmation from ask matching on sync. Payer needs no Batin account.
import { useState } from "react";
import Link from "next/link";
import { useWallet } from "./WalletProvider";
import { MerchantRequestCard, RequestList } from "./Merchant";
import { Top, Busy } from "./chrome";
import { Seen } from "./ui";
import { Unlock } from "./Onboarding";
export function Pos({ back }: { back?: () => void } = {}){
  const w=useWallet(); const [amt,setAmt]=useState(""); const [charge,setCharge]=useState<string|null>(null);
  if(w.phase==="loading") return <div className="app"><Top title="Till" onBack={back} /><div className="app-col"><main><Busy text="Opening the till…"/></main></div></div>;
  if(w.phase!=="ready") return <div className="app"><Unlock onRestoreDifferent={()=>{}}/></div>;
  const key=(k:string)=>setAmt(a=>k==="⌫"?a.slice(0,-1):k==="."?(a.includes(".")?a:a+"."):(a+k).replace(/^0+(?=\d)/,"").slice(0,12));
  return <div className="app"><Top title="Till" onBack={back} /><div className="app-col"><main id="main"><div className="screen">
    {!charge?(<>
      <h2>Charge at the till.</h2>
      <p className="intro">Type an amount, show the QR. Customers pay from any wallet; the sale settles in your private balance.</p>
      <div className="slip till">
        <p className="till-amt" aria-live="polite">{amt||"0"} <small>USDC</small></p>
        <div className="till-keys" role="group" aria-label="Keypad">{["1","2","3","4","5","6","7","8","9",".","0","⌫"].map(k=><button key={k} type="button" aria-label={k==="⌫"?"Delete":k==="."?"Decimal point":undefined} onClick={()=>key(k)}>{k}</button>)}</div>
      </div>
      <button className="btn block" disabled={!amt||Number(amt)<=0} onClick={()=>setCharge(amt)}>Show the QR</button>
    </>):(<>
      <MerchantRequestCard initial={{amount:charge,purpose:"Till",expirySecs:3600}} autoCreate/>
      <button className="btn ghost block" onClick={()=>{setCharge(null);setAmt("");}}>New sale</button>
    </>)}
    <Seen compact chain="A payment into your address, its amount and time." you="Your takings and your balance." />
    <RequestList/>
    <p className="tiny">Testnet only. A sale shows as paid on the next sync after the money arrives.</p>
  </div></main></div></div>;
}
