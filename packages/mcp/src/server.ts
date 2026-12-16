// MCP tools. Every call re-reads the agent file, so a revoked or expired key stops working at once.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { agentForKey, type Agent } from "./policy.ts";
import { balances, pay, createLink, invoice, report, paidFetch, escrowCreate, escrowRelease, escrowList, type Deps } from "./service.ts";

export const VERSION = "0.1.1";
const asset = z.enum(["SEI", "USDC"]).describe("SEI or USDC");
const amount = z.string().regex(/^\d+(\.\d+)?$/).describe('Decimal amount, for example "2.5"');

const ok = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: String((e as any)?.message ?? e) }] });

export function buildServer(deps: Deps, agentKey: () => string | undefined): McpServer {
  const server = new McpServer({ name: "batin", version: VERSION });
  const who = (): Agent => {
    const r = agentForKey(deps.policy(), agentKey());
    if ("error" in r) throw new Error(r.error);
    return r.agent;
  };
  const tool = (name: string, description: string, inputSchema: Record<string, z.ZodTypeAny>, run: (a: any, agent: Agent) => Promise<unknown> | unknown) =>
    server.registerTool(name, { description, inputSchema }, (async (a: any) => { try { return ok(await run(a, who())); } catch (e) { return fail(e); } }) as any);

  tool("batin_balance", "Hidden balance of this Batin wallet (Sei Atlantic-2 testnet) and its receiving address.", {}, () => balances(deps));
  tool("batin_spending", "This agent's limits, what it has spent today, and its recent payments.", {}, (_a, ag) => report(deps, ag));
  tool("batin_pay", "Pay a batin1 address privately from the hidden balance. Only allowlisted recipients, within this agent's limits.",
    { to: z.string().startsWith("batin1").describe("Recipient's batin1 address"), asset, amount },
    async (a, ag) => ({ paid: `${a.amount} ${a.asset}`, tx: (await pay(deps, ag, a)).hash }));
  tool("batin_create_link", "Fund a one-time claim link. Whoever opens the link first gets the money; share it only with the payee.",
    { asset, amount },
    async (a, ag) => { const r = await createLink(deps, ag, a); return { link: r.url, tx: r.hash }; });
  tool("batin_request", "Make a payment request or invoice link that pays this wallet. Moves no money.",
    { asset, amount, ref: z.string().optional().describe("Invoice reference, e.g. INV-0042"), due: z.string().optional().describe("Due date YYYY-MM-DD") },
    (a) => (a.ref ? invoice(deps, { ref: a.ref, asset: a.asset, amount: a.amount, due: a.due }) : invoice(deps, { ref: "REQ-" + Date.now().toString(36), asset: a.asset, amount: a.amount })));
  tool("batin_paid_fetch", "Fetch an https URL. If it answers 402 asking for a Batin payment, pay it privately (allowlisted hosts, within limits) and fetch again.",
    { url: z.string().url(), method: z.enum(["GET", "POST"]).optional(), body: z.string().max(20_000).optional(), maxAmount: amount.optional().describe("Most you will pay for this call") },
    (a, ag) => paidFetch(deps, ag, a));
  tool("batin_escrow_create","Reserve payment under your limits, released only when deliverable matches agreed sha256 proof hash.",{to:z.string().startsWith("batin1"),asset,amount,proofHash:z.string().regex(/^[0-9a-f]{64}$/),hours:z.number().optional()},(a,ag)=>escrowCreate(deps,ag,a));
  tool("batin_escrow_release","Release escrow by presenting deliverable; pays only if its sha256 matches.",{id:z.string(),deliverable:z.string().max(20000)},(a,ag)=>escrowRelease(deps,ag,a));
  tool("batin_escrow_list","Your escrows and status.",{},(_a,ag)=>escrowList(ag));
  return server;
}
