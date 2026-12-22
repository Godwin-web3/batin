// Hosted checkout: any app/shop links or embeds Batin checkout. Payer pays
// normal USDC (connect wallet or manual) or privately from Batin; receiver
// gets private balance. Session is stateless in URL; status/webhook via API.
export interface CheckoutParams { amount?: string; /** Asset id: 2 USDC (default), 3 USDG, 4 cNGN. Amount is in that asset. */ asset?: 2 | 3 | 4; name?: string; purpose?: string; reference?: string; successUrl?: string; cancelUrl?: string; }
const clean=(s?:string,max=64)=>s?.normalize("NFKC").trim().replace(/[\u0000-\u001F\u007F]/g,"").slice(0,max)||undefined;
/** Return URLs are rendered as links on the checkout page, so only an allowlist
 *  of schemes may ever reach an href: https anywhere, http only on loopback
 *  (local dev shops), and the batin: app scheme for native-app return. Anything
 *  else (javascript:, data:, vbscript:, file:, protocol-relative, embedded
 *  credentials) is refused. The old check `protocol!=="https:" &&
 *  hostname!=="localhost"` let `javascript://localhost/...` through. */
export function validateReturnUrl(v:string):string{
  if(typeof v!=="string"||v.length>2048) throw new TypeError("return URL must be https");
  let x:URL; try{ x=new URL(v); }catch{ throw new TypeError("return URL must be https"); }
  if(x.username||x.password) throw new TypeError("return URL must not embed credentials");
  const loopback=x.hostname==="localhost"||x.hostname==="127.0.0.1"||x.hostname==="[::1]";
  if(x.protocol==="https:"&&x.hostname) return x.toString();
  if(x.protocol==="http:"&&loopback) return x.toString();
  if(x.protocol==="batin:") return x.toString();
  throw new TypeError("return URL must be https (http only on localhost, or batin: for apps)");
}
const returnUrlOrUndefined=(v:string|null):string|undefined=>{
  if(!v) return undefined;
  try{ return validateReturnUrl(v); }catch{ return undefined; }
};
export function checkoutUrl(origin:string,p:CheckoutParams={}):string{
  const u=new URL("/checkout",origin);
  if(p.amount){ if(!/^\d+(\.\d{1,6})?$/.test(p.amount)||Number(p.amount)<=0) throw new TypeError("bad amount"); u.searchParams.set("amount",p.amount); }
  if(p.asset!==undefined){ if(p.asset!==2&&p.asset!==3&&p.asset!==4) throw new TypeError("asset must be 2 (USDC), 3 (USDG) or 4 (cNGN)"); if(p.asset!==2) u.searchParams.set("asset",String(p.asset)); }
  for(const [k,v] of [["name",clean(p.name,32)],["purpose",clean(p.purpose)],["reference",clean(p.reference,24)]] as const) if(v) u.searchParams.set(k,v);
  for(const [k,v] of [["success",p.successUrl],["cancel",p.cancelUrl]] as const){ if(v) u.searchParams.set(k,validateReturnUrl(v)); }
  return u.toString();
}
export function checkoutEmbedSnippet(origin:string,p:CheckoutParams={}):string{
  const url=checkoutUrl(origin,p).replace(/"/g,"&quot;");
  return `<a href="${url}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#111;color:#fff;text-decoration:none;font:600 16px system-ui">Pay privately with Batin</a>`;
}
export function parseCheckoutParams(q:URLSearchParams):CheckoutParams{
  const assetRaw=q.get("asset"); const asset=assetRaw==="3"?3:assetRaw==="4"?4:assetRaw===null||assetRaw==="2"?undefined:(()=>{throw new TypeError("asset must be 2 (USDC), 3 (USDG) or 4 (cNGN)");})();
  const amountRaw=q.get("amount")||undefined;
  if(amountRaw!==undefined&&(!/^\d+(\.\d{1,6})?$/.test(amountRaw)||Number(amountRaw)<=0||Number(amountRaw)>1_000_000)) throw new TypeError("bad amount");
  return {amount:amountRaw,asset,name:clean(q.get("name")||undefined,32),purpose:clean(q.get("purpose")||undefined),reference:clean(q.get("reference")||undefined,24),successUrl:returnUrlOrUndefined(q.get("success")),cancelUrl:returnUrlOrUndefined(q.get("cancel"))};
}
// Phone identity: number never on-chain/in link. Lookup id is a domain-separated
// hash; directory stores hash -> batin address only after OTP verification.
// LIMIT: this id is an unsalted hash of a low-entropy input (a phone number),
// so anyone holding a copy of the directory could enumerate numbers offline.
// The server therefore never stores this id directly: it stores
// HMAC-SHA256(serverKey, id) (see apps/web/lib/server/phone-core.ts), which
// keeps a leaked store non-enumerable without the key. Online enumeration via
// the lookup endpoint is rate-limited per client but not impossible; closing
// that needs an OPRF/blind lookup protocol change, not done here.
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
