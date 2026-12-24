import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteChrome";
import { addr, LEGACY_POOL } from "@/lib/config";
import { readStatus, type Health } from "@/lib/server/status";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Status",
  description: "Live health of the Batin testnet deployment: pool, relayer, approval service, deposit caps and version.",
};

const LABEL: Record<Health, string> = { ok: "Working", low: "Running low", down: "Not working", off: "Not configured" };
const tone = (h: Health) => (h === "ok" ? "ok" : h === "low" ? "wait" : "bad");
const Pill = ({ t, children }: { t: string; children: React.ReactNode }) => <p className={`health ${t}`}><span aria-hidden="true" />{children}</p>;
const num = (s: string | null, max = 4) => (s === null ? "—" : Number(s).toLocaleString("en-US", { maximumFractionDigits: max }));

export default async function StatusPage() {
  const s = await readStatus();
  const all: Health[] = [s.chain.ok ? "ok" : "down", s.relayer.health, s.asp.health];
  const overall: Health = all.includes("down") || all.includes("off") ? "down" : all.includes("low") ? "low" : "ok";
  return (
    <>
      <SiteHeader current="status" />
      <main id="main">
        <section className="section">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Testnet status</p>
                <h2>{overall === "ok" ? "Everything is working." : overall === "low" ? "Working, with a warning." : "Something needs attention."}</h2>
              </div>
              <p>Read from Sei Atlantic-2 when you opened this page, at block {s.chain.head || "—"}. Batin also runs private pools on Base Sepolia, Stellar testnet, Elysium testnet, BNB testnet, Celo Sepolia and Robinhood Chain testnet; their health is checked in the app sync line, and this page details the Sei pool, relayer and approval service. Every EVM testnet runs a depth-27 pool where deposits shield instantly with no approval service (ASP); Stellar remains depth 20, and the ASP below only serves old exit-only pools. Testnet only. Independently reviewed by Dave and Duke, findings fixed; no formal firm audit yet. The proving key comes from a single-operator setup.</p>
            </div>

            <div className="stats">
              <article className="stat">
                <p className="label">Relayer and gas sponsor</p>
                <Pill t={tone(s.relayer.health)}>{LABEL[s.relayer.health]}</Pill>
                <p className="stat-n sm">{num(s.relayer.balanceSei, 3)} <small>SEI</small></p>
                <p>Pays gas for private transfers. Those hide the amount and the recipient. A withdrawal shows it the amount, the asset, the recipient and the fee.{s.relayer.address ? <> <a href={addr(s.relayer.address)}>Seiscan</a></> : null}</p>
              </article>
              <article className="stat">
                <p className="label">Approval service (ASP)</p>
                <Pill t={tone(s.asp.health)}>{LABEL[s.asp.health]}</Pill>
                <p className="stat-n sm">{num(s.asp.balanceSei, 3)} <small>SEI</small></p>
                <p>Legacy approval service for old exit-only pools only; the live Sei depth-27 pool needs no approval. On testnet it approves every valid legacy deposit{s.asp.pending !== null ? `; ${s.asp.pending} waiting now` : ""}. {s.asp.matches ? "Its key matches the poster set in the pool." : "Its key does not match the poster set in the pool."}</p>
              </article>
              <article className="stat">
                <p className="label">Sei Atlantic-2</p>
                <Pill t={s.chain.ok ? "ok" : "bad"}>{s.chain.ok ? "Reachable" : "Unreachable"}</Pill>
                <p className="stat-n sm">{s.chain.head ? Number(s.chain.head).toLocaleString("en-US") : "—"}</p>
                <p>Chain head{s.chain.headTime ? `, produced ${new Date(s.chain.headTime).toUTCString().replace(" GMT", " UTC")}` : ""}.</p>
              </article>
            </div>

            <h3 className="status-h">Pool</h3>
            <dl className="status-kv">
              <dt>Contract</dt><dd className="mono wrap-any"><a href={addr(s.pool.address)}>{s.pool.address}</a></dd>
              <dt>Notes in the tree</dt><dd>{num(s.pool.leaves)}</dd>
              <dt>Deposits made</dt><dd>{num(s.pool.deposits)}</dd>
              <dt>Held</dt><dd>{s.pool.assets.map((x) => `${num(x.held, x.asset === 1 ? 4 : 2)} ${x.symbol}`).join(" · ")}</dd>
              <dt>Latest root</dt><dd className="mono wrap-any">{s.pool.root ?? "—"}</dd>
            </dl>
            <p className="status-note">This pool went live on {"27 Nov 2026"}. The previous pool, <a className="mono" href={addr(LEGACY_POOL.pool)}>{LEGACY_POOL.pool.slice(0, 6)}…{LEGACY_POOL.pool.slice(-4)}</a>, still holds its users&apos; funds; nothing moved. <Link href="/docs/contracts#retired-pool-until-27-nov-2026">How to withdraw from it</Link>.</p>

            <h3 className="status-h">Assets in the pool</h3>
            <p className="status-note">One shared pool, one row per asset it holds. Caps are fixed in the pool contract when it was deployed; nobody can raise them, including us, and a deposit over a cap is refused on-chain. Each asset is counted in its own units — a naira asset is never added into a dollar figure.</p>
            <dl className="status-kv">
              {s.pool.assets.map((x) => (
                <span key={x.asset} style={{ display: "contents" }}>
                  <dt>{x.symbol}{x.asset === 4 ? " (naira)" : ""}</dt>
                  <dd>
                    Held {num(x.held, x.asset === 1 ? 4 : 2)} {x.symbol}
                    {x.backing !== null ? <> · backing {num(x.backing, 2)} {x.symbol}</> : null}
                    {x.perDepositCap !== null ? <> · at most {num(x.perDepositCap, x.asset === 1 ? 4 : 2)} per deposit</> : null}
                    {x.poolCap !== null ? <> · pool cap {num(x.poolCap, x.asset === 1 ? 4 : 2)}{x.usedPct !== null ? ` (${x.usedPct}% used)` : ""}</> : null}
                    {x.minDeposit !== null ? <> · minimum {num(x.minDeposit, 2)}</> : null}
                    {x.token ? <> · token <a className="mono" href={addr(x.token)}>{x.token.slice(0, 6)}…{x.token.slice(-4)}</a></> : null}
                    {x.tokenMatchesRegistry === false ? <> · <strong>warning: the pool registered a different token for this asset than Batin&apos;s registry pins — do not trust the {x.symbol} label</strong></> : null}
                    {x.held === null && x.perDepositCap === null ? <> · couldn&apos;t read this asset from the pool just now</> : null}
                  </dd>
                </span>
              ))}
            </dl>

            <h3 className="status-h">Trust</h3>
            <dl className="status-kv">
              <dt>Security reviews</dt><dd>Dave (21 Dec 2026) and Duke (23 Dec 2026), findings fixed &amp; merged; formal firm audit not started. <Link href="/security">Security &amp; audits</Link></dd>
              <dt>Trusted setup</dt><dd>Single operator, testnet only. <Link href="/docs/trusted-setup">How it was made</Link></dd>
              <dt>Phone test</dt><dd>Passkey wallet tested end to end on a real phone</dd>
            </dl>

            <h3 className="status-h">Version</h3>
            <dl className="status-kv">
              <dt>App</dt><dd>{s.version.app} · commit <span className="mono">{s.version.commit}</span></dd>
              <dt>Built</dt><dd>{s.version.builtAt === "unknown" ? "—" : new Date(s.version.builtAt).toUTCString().replace(" GMT", " UTC")}</dd>
            </dl>
            <p className="fine" style={{ marginTop: "var(--s6)" }}>The same data as JSON: <a href="/api/status">/api/status</a>. <Link href="/metrics">Pool counts</Link>.</p>
          </div>
        </section>
      </main>
    </>
  );
}
