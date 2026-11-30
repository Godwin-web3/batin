// Minimal HTTP relayer/sponsor (node:http). TESTNET ONLY.
//   GET  /v1/info      -> relayer address, chain, pool, fees, limits
//   POST /v1/transact  -> { hash } | { error, code }
import { createServer, type Server } from "node:http";
import { provedTxFromJSON } from "../../sdk/src/client.ts";
import type { ProvedTx } from "../../sdk/src/tx.ts";
import { checkPolicy, RateLimiter, DailyBudget, SPONSORED_GAS_HOLD_WEI, type RelayerConfig } from "./policy.ts";

/** Chain access, injectable for tests. */
export interface RelayerChain {
  isSpent(nf: bigint): Promise<boolean>;
  isKnownRoot(root: bigint): Promise<boolean>;
  /** eth_call; throws with the revert reason (e.g. NullifierSpent) if it would revert. */
  simulate(tx: ProvedTx): Promise<void>;
  /** Sends and waits; returns hash and the SEI (wei) the relayer paid. */
  send(tx: ProvedTx): Promise<{ hash: string; costWei: bigint }>;
}

export interface RelayerDeps {
  cfg: RelayerConfig;
  chain: RelayerChain;
  now?: () => number;
  log?: (msg: string) => void;
}

export function createRelayer(d: RelayerDeps): { server: Server; stats: () => any } {
  const now = d.now ?? Date.now;
  const log = d.log ?? (() => {});
  const sponsoredRL = new RateLimiter(d.cfg.sponsoredPerClientPerHour, 3_600_000, now);
  const paidRL = new RateLimiter(d.cfg.paidPerClientPerHour, 3_600_000, now);
  const budget = new DailyBudget(now);
  const inFlight = new Set<bigint>();
  let submitted = 0;
  let refused = 0;

  async function handle(body: any, client: string): Promise<{ status: number; json: any }> {
    const fail = (status: number, code: string, error: string) => (refused++, log(`refuse ${code} from ${client}`), { status, json: { code, error } });
    let tx: ProvedTx;
    try {
      tx = provedTxFromJSON(body);
    } catch {
      return fail(400, "BadRequest", "malformed tx");
    }
    const pol = checkPolicy(tx, d.cfg);
    if (!pol.ok) return fail(400, pol.code, pol.error);
    const sponsored = pol.mode === "sponsored";
    if (sponsored) {
      if (!budget.reserve(d.cfg.sponsoredPerDay, d.cfg.gasBudgetWeiPerDay, SPONSORED_GAS_HOLD_WEI)) return fail(429, "DailyBudget", "sponsor budget exhausted for today");
      if (!sponsoredRL.take(client)) {
        budget.release(SPONSORED_GAS_HOLD_WEI);
        return fail(429, "RateLimited", "too many sponsored transfers; try later");
      }
    } else if (!paidRL.take(client)) return fail(429, "RateLimited", "too many requests; try later");
    // Reserve both nullifiers before the first await. Two concurrent requests otherwise
    // both pass the in-flight check, then both pay to submit.
    if (tx.nullifiers.some((n) => inFlight.has(n))) {
      if (sponsored) budget.release(SPONSORED_GAS_HOLD_WEI);
      (sponsored ? sponsoredRL : paidRL).putBack(client);
      return fail(409, "NullifierSpent", "nullifier already in flight");
    }
    tx.nullifiers.forEach((n) => inFlight.add(n));
    let sent = false;
    try {
      for (const n of tx.nullifiers) if (await d.chain.isSpent(n)) return fail(409, "NullifierSpent", "nullifier already spent (already claimed?)");
      if (!(await d.chain.isKnownRoot(tx.publicSignals[0]))) return fail(400, "UnknownRoot", "root not known on-chain");
      try {
        await d.chain.simulate(tx);
      } catch (e: any) {
        const m = String(e?.shortMessage ?? e?.message ?? e);
        const code = /NullifierSpent/.test(m) ? "NullifierSpent" : "SimulationFailed";
        return fail(code === "NullifierSpent" ? 409 : 400, code, m.slice(0, 300));
      }
      const { hash, costWei } = await d.chain.send(tx);
      sent = true;
      if (sponsored) budget.settle(SPONSORED_GAS_HOLD_WEI, costWei);
      submitted++;
      log(`sent ${pol.mode} ${tx.kind} ${hash}`);
      return { status: 200, json: { hash, mode: pol.mode } };
    } finally {
      tx.nullifiers.forEach((n) => inFlight.delete(n));
      if (!sent) {
        if (sponsored) budget.release(SPONSORED_GAS_HOLD_WEI);
        (sponsored ? sponsoredRL : paidRL).putBack(client);
      }
    }
  }

  const server = createServer((req, res) => {
    const send = (status: number, json: any) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(json));
    };
    if (req.method === "GET" && req.url === "/v1/info") {
      return send(200, {
        relayer: d.cfg.relayer, chainId: d.cfg.chainId.toString(), pool: d.cfg.pool,
        minUnshieldFee: Object.fromEntries(Object.entries(d.cfg.minUnshieldFee).map(([k, v]) => [k, v.toString()])),
        limits: { sponsoredPerClientPerHour: d.cfg.sponsoredPerClientPerHour, paidPerClientPerHour: d.cfg.paidPerClientPerHour, sponsoredPerDay: d.cfg.sponsoredPerDay },
        testnetOnly: true,
      });
    }
    if (req.method !== "POST" || req.url !== "/v1/transact") return send(404, { error: "not found" });
    let raw = "";
    let tooBig = false;
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 32_768) tooBig = true;
    });
    req.on("end", async () => {
      if (tooBig) return send(413, { code: "TooLarge", error: "body too large" });
      let body: any;
      try {
        body = JSON.parse(raw);
      } catch {
        return send(400, { code: "BadRequest", error: "invalid JSON" });
      }
      try {
        const r = await handle(body, req.socket.remoteAddress ?? "unknown");
        send(r.status, r.json);
      } catch (e: any) {
        send(500, { code: "Internal", error: String(e?.shortMessage ?? e?.message ?? e).slice(0, 300) });
      }
    });
  });
  return { server, stats: () => ({ submitted, refused, sponsoredToday: budget.count, sponsoredWeiToday: budget.wei.toString() }) };
}
