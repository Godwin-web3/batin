import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteChrome";

export const metadata: Metadata = {
  title: "Security & audits",
  description: "Batin's independent security reviews by Dave and Duke, the in-house audit record, what was fixed, and the gates that remain before mainnet.",
};

const REVIEWS = [
  {
    who: "Duke — external security review",
    when: "23 Dec 2026 · reviewed commit 86ee0b1",
    verdict: "No pool drain. No circuit break.",
    body: "One Medium (BatinNames registry could misdirect name payments) and three Lows (disclosure duplicates, solver quote polling, 100k-event sync cap). All four fixed and merged to production testnet in PR #20. No finding needed a circuit change.",
    status: "Fixed & merged",
  },
  {
    who: "Dave — external security review",
    when: "21 Dec 2026 · reviewed commit 806fb90",
    verdict: "No unauthenticated pool drain. No circuit soundness Critical or High.",
    body: "Top findings were proven with executed PoCs: an SDK scan cache that could leak notes across wallets in multi-wallet processes, replayable name-move signatures, wrapper fund lock-in, and a shield-shaped proof that could strand a real note. Fixes landed with regression tests and merged; Dave's re-test of the merged code is still pending.",
    status: "Fixed · re-test pending",
  },
  {
    who: "In-house audit",
    when: "21–24 Dec 2026 · continuous",
    verdict: "Serious breaks were around the pool, not in it — found, proven, fixed.",
    body: "Escrow fee-drain loop (proven: 50 sweep/refund rounds halved a receiver), ASP operator removed from the money path, non-upgradeable core, multi-asset conservation, solver key separation, archive hardening. Every finding is listed with severity, status and residual risk in the audit record.",
    status: "Ongoing record",
  },
];

const GATES = [
  ["Formal independent audit", "Not started. Dave and Duke are independent security researchers, not an audit firm. A formal audit of a frozen commit is scoped and still required before mainnet."],
  ["Trusted-setup ceremony", "The proving key is still single-operator on testnet. The multi-party ceremony on the final circuit must run before mainnet; any circuit change restarts it."],
  ["Dave re-test", "Fixes for Dave's findings are merged; his re-test on the merged code is awaited."],
  ["Mainnet beta caps", "First mainnet beta is capped and invite-only (Base + Robinhood), with a mandatory exit drill — not an open launch."],
];

export default function SecurityPage() {
  return (
    <>
      <SiteHeader current="security" />
      <main id="main">
        <section className="section">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Security &amp; audits</p>
                <h2>Reviewed by independent researchers. Fixed in the open.</h2>
              </div>
              <p>
                Batin has had independent security reviews by Dave and Duke, plus a continuous in-house audit.
                Their findings were fixed and merged, and the full record — every finding, severity, fix and
                residual risk — is public. To be exact: Batin has <strong>not</strong> had a formal audit by an
                independent firm yet, and it runs on testnet only. We will not call it audited until that audit
                and the trusted-setup ceremony are done.
              </p>
            </div>

            <div className="stats">
              {REVIEWS.map((r) => (
                <article className="stat" key={r.who}>
                  <p className="label">{r.when}</p>
                  <h3>{r.who}</h3>
                  <p><strong>{r.verdict}</strong></p>
                  <p>{r.body}</p>
                  <p className="health ok"><span aria-hidden="true" />{r.status}</p>
                </article>
              ))}
            </div>

            <h3 className="status-h">Read the full record</h3>
            <p className="status-note">
              The in-house audit listing consolidates Dave&apos;s findings (D1–D12), Duke&apos;s findings
              (B-01–B-04) and every in-house finding, each with severity, status, fix commit and residual risk:{" "}
              <Link href="/docs/security-reviews">Security reviews &amp; in-house audit</Link>. See also the{" "}
              <Link href="/docs/threat-model">threat model</Link> and <Link href="/docs/privacy-limits">privacy limits</Link>.
            </p>

            <h3 className="status-h">Gates that remain before mainnet</h3>
            <dl className="status-kv">
              {GATES.map(([k, v]) => (
                <span key={k} style={{ display: "contents" }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </span>
              ))}
            </dl>

            <p className="fine" style={{ marginTop: "var(--s6)" }}>
              Found something? Security reports are welcome — see the audit record for scope and how findings
              are tracked. Testnet only; use test funds.
            </p>
          </div>
        </section>
      </main>
    </>
  );
}
