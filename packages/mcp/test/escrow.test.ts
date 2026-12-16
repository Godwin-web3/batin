import { test } from "node:test"; import assert from "node:assert";
import { createEscrow, checkRelease, proofHash, type Escrow } from "../src/escrow.ts";
test("escrow proof gate",()=>{ const list:Escrow[]=[]; const e=createEscrow(list,{agentId:"a",to:"batin1x",asset:"USDC",amount:"1",proofHash:proofHash("delivered")});
 assert.throws(()=>checkRelease(list,e.id,"wrong"),/does not match/); assert.equal(checkRelease(list,e.id,"delivered").id,e.id); });
