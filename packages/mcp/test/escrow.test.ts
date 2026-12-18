import { test } from "node:test"; import assert from "node:assert";
import { createEscrow, checkRelease, proofHash, type Escrow } from "../src/escrow.ts";
test("escrow proof gate",()=>{ const list:Escrow[]=[]; const e=createEscrow(list,{agentId:"a",to:"batin1x",asset:"USDC",amount:"1",proofHash:proofHash("delivered"),chainId:1328});
 assert.throws(()=>checkRelease(list,e.id,"wrong",1328),/does not match/); assert.equal(checkRelease(list,e.id,"delivered",1328).id,e.id); });
test("escrow is bound to its chain: Sei escrow cannot release on Celo, or the reverse",()=>{
 const list:Escrow[]=[];
 const sei=createEscrow(list,{agentId:"a",to:"batin1x",asset:"USDC",amount:"1",proofHash:proofHash("delivered"),chainId:1328});
 assert.throws(()=>checkRelease(list,sei.id,"delivered",11142220),/created on chain 1328.*this server is on chain 11142220/);
 assert.equal(sei.status,"held","wrong-chain attempt neither pays nor expires it");
 assert.equal(checkRelease(list,sei.id,"delivered",1328).id,sei.id,"still releasable on its own chain");
 const celo=createEscrow(list,{agentId:"a",to:"batin1x",asset:"USDC",amount:"2",proofHash:proofHash("shipped"),chainId:11142220});
 assert.throws(()=>checkRelease(list,celo.id,"shipped",1328),/created on chain 11142220/);
 assert.equal(checkRelease(list,celo.id,"shipped",11142220).id,celo.id);
});
test("legacy escrow without chainId is Sei and cannot release on Celo",()=>{
 const list:Escrow[]=[{id:"esc_old",agentId:"a",to:"batin1x",asset:"USDC",amount:"1",proofHash:proofHash("delivered"),status:"held",createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString()}];
 assert.throws(()=>checkRelease(list,"esc_old","delivered",11142220),/created on chain 1328/);
 assert.equal(checkRelease(list,"esc_old","delivered",1328).id,"esc_old");
});
