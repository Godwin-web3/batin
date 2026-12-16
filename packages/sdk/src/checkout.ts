// Hosted checkout: any app/shop links or embeds Batin checkout. Payer pays
// normal USDC (connect wallet or manual) or privately from Batin; receiver
// gets private balance. Session is stateless in URL; status/webhook via API.
export interface CheckoutParams { amount?: string; name?: string; purpose?: string; reference?: string; successUrl?: string; cancelUrl?: string; }
const clean=(s?:string,max=64)=>s?.normalize("NFKC").trim().replace(/[\u0000-\u001F\u007F]/g,"").slice(0,max)||undefined;
export function checkoutUrl(origin:string,p:CheckoutParams={}):string{
  const u=new URL("/checkout",origin);
  if(p.amount){ if(!/^\d+(\.\d{1,6})?$/.test(p.amount)||Number(p.amount)<=0) throw new TypeError("bad amount"); u.searchParams.set("amount",p.amount); }
  for(const [k,v] of [["name",clean(p.name,32)],["purpose",clean(p.purpose)],["reference",clean(p.reference,24)]] as const) if(v) u.searchParams.set(k,v);
  for(const [k,v] of [["success",p.successUrl],["cancel",p.cancelUrl]] as const){ if(v){ const x=new URL(v); if(x.protocol!=="https:"&&x.hostname!=="localhost") throw new TypeError("return URL must be https"); u.searchParams.set(k,x.toString()); } }
  return u.toString();
}
export function checkoutEmbedSnippet(origin:string,p:CheckoutParams={}):string{
  const url=checkoutUrl(origin,p).replace(/"/g,"&quot;");
  return `<a href="${url}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#111;color:#fff;text-decoration:none;font:600 16px system-ui">Pay privately with Batin</a>`;
}
export function parseCheckoutParams(q:URLSearchParams):CheckoutParams{
  return {amount:q.get("amount")||undefined,name:clean(q.get("name")||undefined,32),purpose:clean(q.get("purpose")||undefined),reference:clean(q.get("reference")||undefined,24),successUrl:q.get("success")||undefined,cancelUrl:q.get("cancel")||undefined};
}
// Phone identity: number never on-chain/in link. Lookup id is domain-separated
// hash; directory stores hash -> batin address only after OTP verification.
export function normalizePhone(raw:string):string{
  const s=raw.replace(/[\s()-]/g,"");
  if(!/^\+[1-9]\d{7,14}$/.test(s)) throw new TypeError("Use international format, e.g. +2348012345678");
  return s;
}
export async function phoneLookupId(raw:string):Promise<string>{
  const phone=normalizePhone(raw);
  const buf=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(`batin-phone-v1:${phone}`));
  return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
