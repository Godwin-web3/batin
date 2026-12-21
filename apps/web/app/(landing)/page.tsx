import Link from "next/link";
import { NPM_URL } from "@/components/nav-links";
import { Hero } from "@/components/landing/Hero";
import { Follow } from "@/components/landing/Follow";
import { WaveEdge } from "@/components/landing/WaveEdge";
import { LinkDemo } from "@/components/landing/LinkDemo";
import { Till } from "@/components/landing/Till";
import { CopyLine } from "@/components/landing/CopyLine";
import { Kick } from "@/components/landing/Kick";
import { Reveal } from "@/components/landing/Reveal";

const trust = [
  ["The test setup", "One operator ran it, and could forge proofs and drain the pool. Mainnet needs a public ceremony."],
  ["The approval service", "It can refuse or delay a deposit. It can't move your money or block a refund."],
  ["The relayer and solver", "They see timing. When money changes chain, they see the amount and where it goes. They can delay or refuse."],
  ["The shield address service", "We run the watcher that moves arrivals into your private balance."],
  ["Circle", "It can freeze the USDC a pool holds."],
  ["Your phone", "Malware on an unlocked phone can spend."],
];

const foot = [
  ["/docs", "Docs"], ["/docs/sdk-quickstart", "SDK"], ["/docs/contracts", "Contracts"], ["/docs/threat-model", "Threat model"], ["/docs/privacy-limits", "Privacy limits"],
  ["/metrics", "Metrics"], ["/status", "Status"], ["/docs/spec", "Spec"], ["/docs/licences", "Licences"], ["/brand", "Brand"],
];

export default function Home() {
  return (
    <main id="main">
      <Reveal />
      <Hero />
      <Follow />

      <div className="sf-sky sf-rise" data-ground="light">
        <div className="sf-sky-bg" aria-hidden="true" />
        <WaveEdge to="#dfe9ec" />
        <section className="sf-sec" aria-labelledby="link-h">
          <div className="sf-head sf-reveal">
            <Kick>Links</Kick>
            <h2 id="link-h">Send a link. They pick where it lands.</h2>
            <p>A link is cash. Whoever opens it first claims it.</p>
          </div>
          <div className="sf-reveal"><LinkDemo /></div>
        </section>

        <section className="sf-sec sf-dk" id="features" aria-labelledby="work-h">
          <div className="sf-head sf-reveal">
            <Kick mark>Business</Kick>
            <h2 id="work-h">Pay a team. Run a till.</h2>
            <p>The same private balance, put to work.</p>
          </div>
          <div className="sf-work sf-reveal">
            <div className="sf-item">
            <div><h3>Payslips</h3><p>Each person sees only their own pay.</p></div>
            <div className="sf-hung"><dl className="sf-slip sf-pay">
              <div className="sf-sum"><dt>Net pay</dt><dd>1,500.00 <small>USDC</small></dd></div>
              <div><dt>Employee</dt><dd>Ada Okafor</dd></div>
              <div><dt>Employer</dt><dd>Lantern Studio</dd></div>
              <div><dt>Period</dt><dd>December 2026</dd></div>
              <div className="sf-wide"><dt>Date</dt><dd>18 Dec 2026</dd></div>
              <div><dt>Status</dt><dd>Paid to private balance</dd></div>
            </dl></div>
            </div>
            <div className="sf-item">
            <div><h3>Till</h3><p>Customers pay from any wallet.</p></div>
            <div className="sf-hung"><div className="sf-slip"><Till /></div></div>
            </div>
            <div className="sf-item">
            <div><h3>Checkout</h3><p>The sale lands in your private balance.</p></div>
            <div className="sf-hung"><dl className="sf-slip sf-pay">
              <div className="sf-sum"><dt>Odeya Books</dt><dd>18.00 <small>USDC</small></dd></div>
              <div><dt>Order</dt><dd>INV-204</dd></div>
              <div><dt>Pay with</dt><dd>Batin or any wallet</dd></div>
            </dl></div>
            </div>
          </div>
          <p className="sf-fine">Names and amounts are examples.</p>
        </section>

        <section className="sf-sec sf-dev" id="developers" aria-labelledby="dev-h">
          <div className="sf-reveal">
            <Kick>Developers</Kick>
            <h2 id="dev-h">Build on the same pools.</h2>
            <p>The TypeScript library behind the app. You bring the prover.</p>
            <CopyLine text="npm install batin-sdk" />
            <p className="sf-links"><Link href="/docs/sdk-quickstart">Read the quickstart</Link><a href={NPM_URL} rel="noreferrer">View on npm</a></p>
          </div>
          <pre className="sf-reveal" tabIndex={0} aria-label="Example: make a payment link"><code>{`const wallet = new BatinWallet(
  deriveKeys(generateSeed()),
  { client: publicClient(), prover },
);

await wallet.sync();

`}<i>{`// 5 USDC, held by a link`}</i>{`
const { url, tx } = await wallet.createPaymentLink(
  2n, 5_000_000n, relayer, "https://batin.online",
);
await batinSubmitter()(tx);`}</code></pre>
        </section>

        <section className="sf-sec sf-limits sf-dk" id="security" aria-labelledby="sec-h">
          <div className="sf-reveal">
            <Kick>Limits</Kick>
            <h2 id="sec-h">Not ready for real money.</h2>
            <p>Testnet only, and nobody has audited it.</p>
            <p className="sf-links"><Link href="/docs/threat-model">Read the threat model</Link><Link href="/status">See live status</Link></p>
          </div>
          <div className="sf-reveal">
            <h3>Until then, you are trusting</h3>
            <dl>{trust.map(([t, p]) => <div key={t}><dt>{t}</dt><dd>{p}</dd></div>)}</dl>
            <p>There is no Batin token. Anything trading under the name isn&apos;t us.</p>
          </div>
        </section>

        <section className="sf-name sf-name-up" aria-label="The name">
          <p className="ar" lang="ar" dir="rtl">ظاهر</p>
          <p><b>zāhir</b> The side everyone sees.</p>
        </section>
      </div>

      <footer className="sf-foot sf-rise" data-ground="dark">
        <div className="sf-foot-bg" aria-hidden="true" />
        <WaveEdge to="#3a171a" />
        <div className="sf-name">
          <p className="ar" lang="ar" dir="rtl">باطن</p>
          <p><b>bātin</b> The side only you see.</p>
        </div>
        <div className="sf-end">
          <Link href="/app" className="sf-cta">Open the testnet app</Link>
          <ul>{foot.map(([h, t]) => <li key={h}><Link href={h}>{t}</Link></li>)}<li><a href="https://github.com/Godwin-web3/batin" rel="noreferrer">GitHub</a></li></ul>
        </div>
        <p className="sf-fine">Testnet only. Not audited. Use test funds. Elysium and BNB use MockUSDC. The SDK is Apache-2.0.</p>
      </footer>
    </main>
  );
}
