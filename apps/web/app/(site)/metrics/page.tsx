import type { Metadata } from "next";
import { SiteHeader } from "@/components/SiteChrome";
import { NETWORK, addr } from "@/lib/config";
import { POOL } from "@/lib/server/chain";
import { PROOF_COST_WEI, readMetrics, sponsorState } from "@/lib/server/metrics";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Pool",
  description: "Public counts for the Batin testnet pool. No senders, no amounts.",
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
                <p className="label">Testnet pool</p>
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

                <div className="scroll-x">
                  <table className="plain">
                    <thead><tr><th scope="col">Count</th><th scope="col">What it is</th></tr></thead>
                    <tbody>
                      <tr>
                        <td className="mono">{m.deposits}</td>
                        <td>Deposits. {m.approved} approved, {m.refunded} refunded, {m.pending} still pending. The amount of a deposit is public, and it is not listed here.</td>
                      </tr>
                      <tr>
                        <td className="mono">{m.privateTxs}</td>
                        <td>Private transactions. A payment, a claim and a combine look the same. A claim is a second transaction for a payment already made.</td>
                      </tr>
                      <tr>
                        <td className="mono">{m.withdrawals}</td>
                        <td>Withdrawals. The recipient and the amount are public on the transaction. They are not repeated here.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <h3 style={{ marginTop: "var(--s7)" }}>Sponsor</h3>
                <p style={{ color: "var(--stone)", maxWidth: "36rem" }}>
                  Pays the gas for a private payment, a claim or a withdrawal. It learns nothing about the amount.
                  One payment has been costing about 0.07 SEI.
                </p>
                {m.sponsor && balance !== null ? (
                  <div className="scroll-x">
                    <table className="plain">
                      <tbody>
                        <tr>
                          <th scope="row">Balance</th>
                          <td>
                            <span className="mono">{sei(balance)} SEI</span>
                            {" "}
                            <span className={state === "ok" ? "status ok" : "status wait"}>{state === "ok" ? "Funded" : state === "low" ? "Low" : "Empty"}</span>
                          </td>
                        </tr>
                        <tr>
                          <th scope="row">Address</th>
                          <td className="mono"><a href={addr(m.sponsor.address)}>{m.sponsor.address}</a></td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                ) : <p>The sponsor address is not configured on this server.</p>}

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
