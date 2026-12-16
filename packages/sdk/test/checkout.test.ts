import { test } from "node:test"; import assert from "node:assert";
import { checkoutUrl, checkoutEmbedSnippet, normalizePhone, phoneLookupId } from "../src/checkout.ts";
test("checkout url+embed",()=>{ const u=checkoutUrl("https://batin.online",{amount:"2.5",reference:"INV-1"}); assert.match(u,/checkout\?amount=2.5/); assert.match(checkoutEmbedSnippet("https://batin.online",{amount:"1"}),/Pay privately/); assert.throws(()=>checkoutUrl("https://x",{amount:"-1"})); });
test("phone normalize+hash",async()=>{ assert.equal(normalizePhone("+234 801 234 5678"),"+2348012345678"); assert.throws(()=>normalizePhone("08012345678")); const id=await phoneLookupId("+2348012345678"); assert.match(id,/^[0-9a-f]{64}$/); assert.equal(id,await phoneLookupId("+234 8012345678")); });
