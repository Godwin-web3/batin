import { NextResponse } from "next/server";
import { createHash, randomBytes, createHmac } from "node:crypto";
import { checkoutStore } from "@/lib/server/backup-store";
import { limits, clientKey } from "@/lib/server/limits";
export const dynamic="force-dynamic";
const j=(s:number,b:any)=>NextResponse.json(b,{status:s,headers:{"cache-control":"no-store"}});
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
// Checkout sessions: merchant creates session (amount/reference/webhook),
// receiver checkout page pays via request; merchant marks/queries status.
// Paid detection: status checks solver shield-sweep receipts (on-chain
// shield deposit for receiver, amount match) and fires webhook itself.
// mark_paid remains authenticated fallback. See docs/checkout.md.
export async function POST(req:Request){
  const store=checkoutStore(); if(!store) return j(503,{error:"checkout not configured"});
  if(!limits.backupWrite.take(clientKey(req))) return j(429,{error:"try later"});
  const b=await req.json().catch(()=>null); if(!b) return j(400,{error:"bad body"});
  if(b.action==="create"){
    if(b.amount&&!/^\d+(\.\d{1,6})?$/.test(b.amount)) return j(400,{error:"bad amount"});
    if(b.webhookUrl){ try{ const u=new URL(b.webhookUrl); if(u.protocol!=="https:") throw 0; }catch{ return j(400,{error:"webhook must be https"}); } }
    const id="cs_"+randomBytes(12).toString("hex"); const secret="whsec_"+randomBytes(24).toString("base64url");
    const origin=new URL(req.url).origin;
    const q=new URLSearchParams(); if(b.amount)q.set("amount",b.amount); if(b.name)q.set("name",String(b.name).slice(0,32));
    if(b.purpose)q.set("purpose",String(b.purpose).slice(0,64)); if(b.reference)q.set("reference",String(b.reference).slice(0,24));
    await store.put(id,{blob:{status:"open",amount:b.amount||null,reference:b.reference||null,webhookUrl:b.webhookUrl||null,receiver:/^batin1[A-Za-z0-9_-]+$/.test(b.receiver||"")?b.receiver:null,createdAt:new Date().toISOString()},writeTokenHash:hash(secret),updatedAt:new Date().toISOString()});
    return j(201,{id,status:"open",checkoutUrl:`${origin}/checkout?${q}`,webhookSecret:secret});
  }
  if(b.action==="status"||b.action==="mark_paid"){
    if(!/^cs_[0-9a-f]{24}$/.test(b.id||"")) return j(400,{error:"bad session id"});
    const rec:any=await store.get(b.id).catch(()=>null); if(!rec) return j(404,{error:"no such session"});
    if(b.action==="status"){
      if(rec.blob.status==="open"&&rec.blob.receiver&&rec.blob.amount){
        try{
          const origin=(process.env.SOLVER_URL||process.env.NEXT_PUBLIC_SOLVER_URL||"").replace(/\/$/,"");
          if(origin){
            const r=await fetch(origin+"/shield-receipts",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({receiver:rec.blob.receiver,since:rec.blob.createdAt})});
            const data:any=await r.json().catch(()=>({}));
            const want=BigInt(Math.round(Number(rec.blob.amount)*1e6));
            const hit=(data.receipts||[]).find((x:any)=>BigInt(x.amount)>=want);
            if(hit){
              rec.blob.status="paid"; rec.blob.paidAt=hit.at; rec.blob.paidTx=hit.tx; rec.blob.paidChain=hit.chain; rec.updatedAt=hit.at;
              await store.put(b.id,rec);
              if(rec.blob.webhookUrl){
                const payload=JSON.stringify({id:b.id,status:"paid",amount:rec.blob.amount,reference:rec.blob.reference,paidAt:hit.at,tx:hit.tx,chain:hit.chain});
                // Signed with session secret hash key material available server-side only via stored hash is not reversible;
                // detection webhook carries tx proof merchant can verify on-chain.
                fetch(rec.blob.webhookUrl,{method:"POST",headers:{"content-type":"application/json","x-batin-event":"checkout.paid"},body:payload}).catch((e)=>console.error("checkout webhook failed",b.id,e?.message));
              }
            }
          }
        }catch(e:any){console.error("checkout receipt check failed",b.id,e?.message);}
      }
      const {receiver,...pub}=rec.blob; return j(200,{id:b.id,...pub});
    }
    if(hash(String(b.secret||""))!==rec.writeTokenHash) return j(403,{error:"bad secret"});
    rec.blob.status="paid"; rec.blob.paidAt=new Date().toISOString(); rec.updatedAt=rec.blob.paidAt;
    await store.put(b.id,rec);
    if(rec.blob.webhookUrl){
      const payload=JSON.stringify({id:b.id,status:"paid",amount:rec.blob.amount,reference:rec.blob.reference,paidAt:rec.blob.paidAt});
      const sig=createHmac("sha256",String(b.secret)).update(payload).digest("hex");
      fetch(rec.blob.webhookUrl,{method:"POST",headers:{"content-type":"application/json","x-batin-signature":sig},body:payload}).catch(()=>{});
    }
    return j(200,{id:b.id,status:"paid"});
  }
  return j(400,{error:"bad action"});
}
