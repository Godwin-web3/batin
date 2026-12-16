import { NextResponse } from "next/server";
import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { phoneStore } from "@/lib/server/backup-store";
import { limits, clientKey } from "@/lib/server/limits";
export const dynamic="force-dynamic";
const j=(s:number,b:any)=>NextResponse.json(b,{status:s,headers:{"cache-control":"no-store"}});
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
export async function POST(req:Request){
  const store=phoneStore(); if(!store) return j(503,{error:"phone directory not configured"});
  if(!limits.backupWrite.take(clientKey(req))) return j(429,{error:"try later"});
  const b=await req.json().catch(()=>null);
  if(!b||!/^[0-9a-f]{64}$/.test(b.id||"")) return j(400,{error:"bad phone id"});
  const existing:any=await store.get(b.id).catch(()=>null);
  if(b.action==="lookup"){
    if(!existing?.blob?.address) return j(404,{error:"That number is not registered on Batin yet. Send them a claim link instead."});
    return j(200,{address:existing.blob.address});
  }
  if(b.action==="start"){
    if(!/^batin1[A-Za-z0-9_-]+$/.test(b.address||"")) return j(400,{error:"bad batin address"});
    const code=String(randomInt(0,1000000)).padStart(6,"0");
    await store.put(b.id,{blob:{address:b.address,pending:true,codeHash:hash(code),exp:Date.now()+600000},writeTokenHash:hash(b.address),updatedAt:new Date().toISOString()});
    // Testnet only: no SMS provider yet, code returned so flow is testable.
    // Mainnet must send via SMS and never return it.
    return j(200,{ok:true,devCode:process.env.BATIN_SMS_PROVIDER?undefined:code});
  }
  if(b.action==="verify"){
    const rec=existing?.blob;
    if(!rec?.pending||rec.exp<Date.now()) return j(400,{error:"code expired, request a new one"});
    const a=Buffer.from(hash(String(b.code||""))),c=Buffer.from(rec.codeHash);
    if(a.length!==c.length||!timingSafeEqual(a,c)) return j(400,{error:"wrong code"});
    await store.put(b.id,{blob:{address:rec.address},writeTokenHash:hash(rec.address),updatedAt:new Date().toISOString()});
    return j(200,{ok:true});
  }
  return j(400,{error:"bad action"});
}
