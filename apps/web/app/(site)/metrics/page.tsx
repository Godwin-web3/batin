import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteChrome";
import { NETWORK, addr } from "@/lib/config";
import { POOL } from "@/lib/server/chain";
import { PROOF_COST_WEI, readMetrics, sponsorState } from "@/lib/server/metrics";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Pool",
  description: "Public counts for the Batin Sei testnet pool. No senders, no amounts.",
};

function sei(wei: bigint): string {
  const whole = wei / 10n ** 18n;
  const frac = (wei % 10n ** 18n) / 10n ** 15n;
  return `${whole}.${frac.toString().padStart(3, "0")}`;
}

export default async function MetricsPage() {
  let m;
  let failed = false;
  try { m = await readMetrics(); }
  catch { failed = true; }

  const balance = m?.sponsor ? BigInt(m.sponsor.balanceWei) : null;
  const state = balance === null ? null : sponsorState(balance);
  const left = balance === null ? null : Number(balance / PROOF_COST_WEI);

  return (
    <>
      <SiteHeader current="metrics" />
      <main id="main">
        <section className="section">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Sei testnet pool</p>
                <h2 id="metrics-h">What the chain can count.</h2>
              </div>
              <p>
                Deposits, private transactions and withdrawals on {NETWORK.name}. A private transaction
                hides the sender, the recipient and the amount, so none of those are on this page.
                This is not a count of people.
              </p>
            </div>

            {failed || !m ? (
              <p className="callout" role="alert">The chain didn't answer. Reload in a moment.</p>
            ) : (
              <>
                {state === "empty" ? (
                  <p className="callout" role="status">The sponsor is out of SEI. Private payments and claims will fail until it is topped up. This is not the sender's gas.</p>
                ) : state === "low" ? (
                  <p className="callout" role="status">The sponsor is low. About {left} private payment{left === 1 ? "" : "s"} left at the recent gas price, then sends fail.</p>
                ) : null}

                <div className="stats">
                  <article className="stat">
                    <p className="label">Deposits</p>
                    <p className="stat-n">{m.deposits}</p>
                    {m.deposits > 0 ? (
                      <div className="stat-bar" role="img" aria-label={`${m.approved} approved, ${m.refunded} refunded, ${m.pending} pending`}>
                        <i className="ok" style={{ flexGrow: m.approved }} />
                        <i className="back" style={{ flexGrow: m.refunded }} />
                        <i className="wait" style={{ flexGrow: m.pending }} />
                      </div>
                    ) : null}
                    <ul className="stat-key">
                      <li><i className="ok" />{m.approved} approved</li>
                      <li><i className="back" />{m.refunded} refunded</li>
                      <li><i className="wait" />{m.pending} pending</li>
                    </ul>
                    <p>The amount of a deposit is public, and it is not listed here.</p>
                  </article>
                  <article className="stat">
                    <p className="label">Private transactions</p>
                    <p className="stat-n">{m.privateTxs}</p>
                    <p>A payment, a claim and a combine look the same. A claim is a second transaction for a payment already made.</p>
                  </article>
                  <article className="stat">
                    <p className="label">Withdrawals</p>
                    <p className="stat-n">{m.withdrawals}</p>
                    <p>The recipient and the amount are public on the transaction. They are not repeated here.</p>
                  </article>
                </div>

                <div className="sponsor">
                  <div>
                    <h3>Sponsor</h3>
                    <p>
                      Pays the gas for a private payment, a claim or a withdrawal. It learns nothing about the amount.
                      One payment has been costing about 0.07 SEI.
                    </p>
                  </div>
                  {m.sponsor && balance !== null ? (
                    <div className="sponsor-card">
                      <p className="label">Balance</p>
                      <p className="stat-n sm"><span className="mono-num">{sei(balance)}</span> <small>SEI</small></p>
                      <p><span className={state === "ok" ? "status ok" : "status wait"}>{state === "ok" ? "Funded" : state === "low" ? "Low" : "Empty"}</span>{left !== null && state !== "empty" ? <span className="fine"> About {left} payments of gas</span> : null}</p>
                      <p className="label" style={{ marginTop: "var(--s4)" }}>Address</p>
                      <p className="mono addr-wrap"><a href={addr(m.sponsor.address)}>{m.sponsor.address}</a></p>
                    </div>
                  ) : <p>The sponsor address is not configured on this server.</p>}
                </div>

                <p className="fine" style={{ marginTop: "var(--s6)" }}>
                  Read at block {m.block}. <a href={addr(POOL)}>The pool on Seiscan</a>. Counts refresh about once a minute.
                </p>
              </>
            )}
          </div>
        </section>
      </main>
    </>
  );
}
