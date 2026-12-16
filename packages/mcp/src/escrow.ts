// Agent escrow v1 (pay-on-proof): funds stay in wallet, reserved under agent
// limits; release pays only when deliverable hash matches agreed proof hash.
// Honest limit: reservation is server-enforced, not on-chain escrow contract.
import { createHash, randomBytes } from "node:crypto";
export interface Escrow { id:string; agentId:string; to:string; asset:"SEI"|"USDC"; amount:string; proofHash:string; status:"held"|"released"|"cancelled"|"expired"; createdAt:string; expiresAt:string; tx?:string; }
export const proofHash=(deliverable:string)=>createHash("sha256").update(deliverable).digest("hex");
export function createEscrow(list:Escrow[],o:{agentId:string;to:string;asset:"SEI"|"USDC";amount:string;proofHash:string;hours?:number;now?:Date}):Escrow{
  if(!/^batin1/.test(o.to)) throw new TypeError("bad recipient");
  if(!/^[0-9a-f]{64}$/.test(o.proofHash)) throw new TypeError("proofHash must be sha256 hex of agreed deliverable");
  const now=o.now??new Date();
  const e:Escrow={id:"esc_"+randomBytes(8).toString("hex"),...o,status:"held",createdAt:now.toISOString(),expiresAt:new Date(now.getTime()+(o.hours??24)*3600000).toISOString()};
  list.push(e); return e;
}
export function checkRelease(list:Escrow[],id:string,deliverable:string,now=new Date()):Escrow{
  const e=list.find(x=>x.id===id); if(!e) throw new Error("no such escrow");
  if(e.status!=="held") throw new Error(`escrow is ${e.status}`);
  if(new Date(e.expiresAt)<now){ e.status="expired"; throw new Error("escrow expired, funds were never sent"); }
  if(proofHash(deliverable)!==e.proofHash) throw new Error("proof does not match agreed deliverable hash; not paying");
  return e;
}
