// Agent escrow v1 (pay-on-proof): funds stay in wallet, reserved under agent
// limits; release pays only when deliverable hash matches agreed proof hash.
// Honest limit: reservation is server-enforced, not on-chain escrow contract.
// An escrow is bound to the chain it was created on: a Sei escrow cannot be
// released by a server running on Celo, or the reverse. Escrows written
// before chainId existed were Sei Atlantic-2 (1328), the only chain then.
import { createHash, randomBytes } from "node:crypto";
export interface Escrow { id:string; agentId:string; to:string; asset:"SEI"|"USDC"; amount:string; proofHash:string; status:"held"|"released"|"cancelled"|"expired"; createdAt:string; expiresAt:string; tx?:string; chainId?:number; }
export const proofHash=(deliverable:string)=>createHash("sha256").update(deliverable).digest("hex");
export function createEscrow(list:Escrow[],o:{agentId:string;to:string;asset:"SEI"|"USDC";amount:string;proofHash:string;chainId:number;hours?:number;now?:Date}):Escrow{
  if(!/^batin1/.test(o.to)) throw new TypeError("bad recipient");
  if(!/^[0-9a-f]{64}$/.test(o.proofHash)) throw new TypeError("proofHash must be sha256 hex of agreed deliverable");
  if(o.hours!==undefined && (!Number.isFinite(o.hours) || o.hours<=0 || o.hours>24*30))
    throw new TypeError("hours must be between 0 and 720");
  const now=o.now??new Date();
  const e:Escrow={id:"esc_"+randomBytes(8).toString("hex"),...o,status:"held",createdAt:now.toISOString(),expiresAt:new Date(now.getTime()+(o.hours??24)*3600000).toISOString()};
  list.push(e); return e;
}
export function checkRelease(list:Escrow[],id:string,deliverable:string,chainId:number,now=new Date()):Escrow{
  const e=list.find(x=>x.id===id); if(!e) throw new Error("no such escrow");
  if(e.status!=="held") throw new Error(`escrow is ${e.status}`);
  // Chain check before expiry/proof, so a wrong-chain attempt neither pays
  // nor expires the escrow: it stays held for the chain it belongs to.
  const escrowChain=e.chainId??1328;
  if(escrowChain!==chainId) throw new Error(`escrow was created on chain ${escrowChain}; this server is on chain ${chainId}. Restart it on chain ${escrowChain} to release this escrow; nothing was paid.`);
  if(new Date(e.expiresAt)<now){ e.status="expired"; throw new Error("escrow expired, funds were never sent"); }
  if(proofHash(deliverable)!==e.proofHash) throw new Error("proof does not match agreed deliverable hash; not paying");
  return e;
}
