// Pay-per-call demo (x402 style, scheme "batin-link"). Without a payment: 402 and the price.
// With X-PAYMENT: the server claims the link into its own hidden balance, then answers.
// The answer is a live pool snapshot read from the chain. The server learns the price, not the payer.
import { NextResponse } from "next/server";
import { paymentRequired, settlePayment, PAYMENT_HEADER, PAYMENT_RESPONSE_HEADER, BATIN_POOL_ABI } from "@batin/sdk";
import { client, POOL } from "@/lib/server/chain";
import { PRICE, seller, saveSellerCache, sellerSubmitter, sellerConfigured, exclusive } from "@/lib/server/x402";
import { limits, clientKey } from "@/lib/server/limits";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const H = { "cache-control": "no-store", "access-control-allow-origin": "*", "access-control-expose-headers": PAYMENT_RESPONSE_HEADER };

export async function GET(req: Request) {
  const url = new URL(req.url);
  const origin = url.origin;
  const header = req.headers.get(PAYMENT_HEADER);
  if (!header) {
    return NextResponse.json(paymentRequired({ ...PRICE, resource: origin + url.pathname, description: "A live Batin pool snapshot, paid privately. Testnet.", mimeType: "application/json" }), { status: 402, headers: H });
  }
  if (!sellerConfigured()) return NextResponse.json({ error: "demo seller not configured" }, { status: 503, headers: H });
  if (!limits.asp.take("x402:" + clientKey(req))) return NextResponse.json({ error: "too many requests; try later" }, { status: 429, headers: H });
  try {
    const result = await exclusive(async () => {
      const w = await seller(origin);
      const r = await settlePayment(w, sellerSubmitter(origin), header, PRICE);
      saveSellerCache(w);
      return r;
    });
    if (!result.ok) return NextResponse.json({ error: result.reason }, { status: 402, headers: H });
    const c = client();
    const [block, root, leaves] = await Promise.all([
      c.getBlockNumber(),
      c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "currentRoot" }) as Promise<unknown>,
      c.readContract({ address: POOL, abi: BATIN_POOL_ABI, functionName: "nextIndex" }) as Promise<unknown>,
    ]);
    const receipt = Buffer.from(JSON.stringify({ success: true, network: "sei-atlantic-2", transaction: result.hash })).toString("base64");
    return NextResponse.json({
      snapshot: { block: block.toString(), root: "0x" + BigInt(root as any).toString(16).padStart(64, "0"), leaves: String(leaves), readAt: new Date().toISOString() },
      paid: { asset: "USDC", amount: "0.01", claimTx: result.hash },
      note: "This server claimed your link into its hidden balance. It knows the price, not who paid.",
    }, { status: 200, headers: { ...H, [PAYMENT_RESPONSE_HEADER]: receipt } });
  } catch (e: any) {
    const m = String(e?.message ?? e);
    const archive = /earliest available block|event index is behind/i.test(m);
    return NextResponse.json({ error: archive ? "the seller can't read the pool's full history yet (event archive not ready); your link is unclaimed, so you can reclaim it" : m.slice(0, 200) }, { status: 503, headers: H });
  }
}
