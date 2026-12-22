import { test } from "node:test"; import assert from "node:assert";
import { checkoutUrl, checkoutEmbedSnippet, normalizePhone, phoneLookupId } from "../src/checkout.ts";
test("checkout url+embed",()=>{ const u=checkoutUrl("https://batin.online",{amount:"2.5",reference:"INV-1"}); assert.match(u,/checkout\?amount=2.5/); assert.match(checkoutEmbedSnippet("https://batin.online",{amount:"1"}),/Pay privately/); assert.throws(()=>checkoutUrl("https://x",{amount:"-1"})); });
test("phone normalize+hash",async()=>{ assert.equal(normalizePhone("+234 801 234 5678"),"+2348012345678"); assert.throws(()=>normalizePhone("08012345678")); const id=await phoneLookupId("+2348012345678"); assert.match(id,/^[0-9a-f]{64}$/); assert.equal(id,await phoneLookupId("+234 8012345678")); });
import { parseCheckoutParams, validateReturnUrl } from "../src/checkout.ts";
test("return URL allowlist: https + batin: + loopback http only (Dave 9)",()=>{
  for(const ok of ["https://shop.example/thanks","http://localhost:3000/done","http://127.0.0.1:8080/x","batin://checkout/done"])
    assert.equal(validateReturnUrl(ok),new URL(ok).toString());
  for(const bad of ["javascript://localhost/alert(1)","javascript:alert(1)","data:text/html,x","vbscript:x",
    "http://shop.example/thanks","https://user:pass@shop.example/","//shop.example/x","file:///etc/passwd",""])
    assert.throws(()=>validateReturnUrl(bad),TypeError,bad);
  assert.throws(()=>checkoutUrl("https://batin.online",{successUrl:"javascript://localhost/alert(1)"}));
  // Parse side drops a hostile return URL instead of rendering it as an href.
  const p=parseCheckoutParams(new URLSearchParams("success=javascript%3A%2F%2Flocalhost%2Falert(1)&cancel=https%3A%2F%2Fshop.example%2Fno"));
  assert.equal(p.successUrl,undefined);
  assert.equal(p.cancelUrl,"https://shop.example/no");
});
