import Link from "next/link";
import { SiteHeader } from "@/components/SiteChrome";
import { ClaimDemo } from "@/components/ClaimDemo";
import { CONTRACTS, addr } from "@/lib/config";
import { NPM_URL } from "@/components/nav-links";

const steps = [
  { t: "Make a link", p: "Choose an amount from your private balance. Send the link in any chat, or print it as a QR note." },
  { t: "They choose the chain", p: "The receiver opens it and picks where it lands. They don't need a wallet beforehand." },
  { t: "Or you take it back", p: "Changed your mind, or sent it to the wrong person? Reclaim it any time before they claim." },
];

const ledger = [
  { t: "Receive", pub: "Your address, the asset, the exact amount, the time", hid: "Which note you now own" },
  { t: "Hold", pub: "Two new hashes in the note tree", hid: "Amounts, asset, owner, your total" },
  { t: "Pay", pub: "Two spent-note tags, two new hashes, two ciphertexts, the time", hid: "Sender, recipient and amount" },
  { t: "Claim", pub: "The same as a payment", hid: "Who opened the link, and what it held" },
  { t: "Withdraw", pub: "Recipient, asset, exact amount, relayer fee, the time", hid: "Which notes paid for it" },
];

const features = [
  { t: "Shield address", p: "USDC sent from an exchange or wallet becomes private on arrival. The arrival amount stays public." },
  { t: "Payment requests", p: "Ask for an exact amount by QR or link. The payer can use Batin or an ordinary wallet." },
  { t: "Passkey wallet", p: "Face ID or a fingerprint opens it. No seed phrase to copy down." },
  { t: "Payroll", p: "Pay a team privately, with a payslip for each person." },
  { t: "Point of sale", p: "Your phone is the till. Charge by QR." },
  { t: "Checkout", p: "Add hosted checkout to a shop or app." },
];

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <section className="lp-hero">
          <div className="wrap lp-hero-grid">
            <div>
              <h1>Send a link. They choose where it lands.</h1>
              <p className="lp-lead">Private USDC payments across six testnets. Take the money back any time before it is claimed.</p>
              <div className="ctas">
                <Link href="/app" className="btn">Open the testnet app</Link>
                <Link href="#how" className="btn ghost">How privacy works</Link>
              </div>
              <p className="lp-fine">Runs in your phone browser. Testnet only, not audited.</p>
            </div>
            <ClaimDemo />
          </div>
        </section>

        <section className="section tinted" aria-labelledby="steps-h">
          <div className="wrap">
            <h2 id="steps-h" className="lp-h2">A payment you can still undo.</h2>
            <ol className="lp-steps">
              {steps.map((s) => (
                <li key={s.t}><h3>{s.t}</h3><p>{s.p}</p></li>
              ))}
            </ol>
          </div>
        </section>

        <section className="section" id="how" aria-labelledby="how-h">
          <div className="wrap">
            <h2 id="how-h" className="lp-h2">What the chain sees.</h2>
            <p className="lp-sub">Deposits and withdrawals are public. Payments inside the pool are not.</p>
            <div className="scroll-x">
              <table className="lp-ledger">
                <thead><tr><th scope="col">Step</th><th scope="col">Public</th><th scope="col">Hidden</th></tr></thead>
                <tbody>
                  {ledger.map((r) => (
                    <tr key={r.t}><th scope="row">{r.t}</th><td data-k="Public">{r.pub}</td><td data-k="Hidden" className="hid">{r.hid}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="section tinted" id="features" aria-labelledby="feat-h">
          <div className="wrap">
            <h2 id="feat-h" className="lp-h2">Get paid, pay a team, run a till.</h2>
            <ul className="lp-features">
              {features.map((f) => (
                <li key={f.t}><h3>{f.t}</h3><p>{f.p}</p></li>
              ))}
            </ul>
          </div>
        </section>

        <section className="section" id="developers" aria-labelledby="dev-h">
          <div className="wrap dev-grid">
            <div>
              <p className="label">Developers</p>
              <h2 id="dev-h">Join the same pool from your own code.</h2>
              <p className="muted dev-p">
                <code>batin-sdk</code> is the TypeScript library the app runs on: keys, deposits, private transfers, payment links and recovery. You bring the prover.
              </p>
              <div className="ctas">
                <Link href="/docs/sdk-quickstart" className="btn">SDK quickstart</Link>
                <a href={NPM_URL} className="btn ghost" rel="noreferrer">View on npm</a>
              </div>
            </div>
            <div className="code-card">
              <div className="code-top"><span>terminal</span></div>
              <pre><code><span className="c-mute">$</span> npm install batin-sdk</code></pre>
              <div className="code-top"><span>pay.ts</span></div>
              <pre><code>{`import { BatinWallet, deriveKeys, generateSeed,
  publicClient, batinSubmitter } from "batin-sdk";

const wallet = new BatinWallet(deriveKeys(generateSeed()),
  { client: publicClient(), prover });

await wallet.sync();
const { url, tx } = await wallet.createPaymentLink(
  1n, 5n * 10n ** 16n, relayer, "https://batin.online");
await batinSubmitter()(tx);   // share the url`}</code></pre>
            </div>
          </div>
        </section>

        <section className="section tinted" id="security" aria-labelledby="trust-h">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Security and status</p>
                <h2 id="trust-h">Know the limits.</h2>
              </div>
              <p>
                Nothing runs on mainnet until an independent audit and a public setup ceremony. The{" "}
                <Link href="/docs/threat-model" className="textlink">threat model</Link> has the full list.
              </p>
            </div>
            <div className="three">
              <section aria-labelledby="t1">
                <h3 id="t1">Stays private</h3>
                <ul className="ticks">
                  <li>The amount and the asset of every payment inside the pool.</li>
                  <li>Who paid whom.</li>
                  <li>Your balance and how many notes make it up.</li>
                  <li>Which deposit funded which withdrawal.</li>
                </ul>
              </section>
              <section aria-labelledby="t2">
                <h3 id="t2">Is public</h3>
                <ul className="ticks ink">
                  <li>Deposits: address, asset, exact amount, time.</li>
                  <li>Withdrawals: recipient, asset, exact amount, fee, time.</li>
                  <li>That a private payment happened, and when.</li>
                  <li>Matching amounts. The same unusual amount going in and coming out is easy to link. Use round amounts and wait between steps.</li>
                </ul>
              </section>
              <section aria-labelledby="t3">
                <h3 id="t3">You trust</h3>
                <ul className="ticks hollow">
                  <li><strong>The test setup.</strong> One operator ran it, and that operator could forge proofs. Mainnet needs a public ceremony.</li>
                  <li><strong>The approval service.</strong> It can refuse or delay a deposit. It can&apos;t move funds or block your refund.</li>
                  <li><strong>The relayer and solver.</strong> They see timing and, for cross-chain legs, amount and destination. They can delay or refuse; cross-chain completion is solver-carried on testnet, not trustless.</li>
                  <li><strong>The shield-address operator.</strong> On testnet a Batin-operated watcher sweeps shield-address arrivals into your private note. A bonded sweeper is the mainnet shape.</li>
                  <li><strong>Circle,</strong> which can freeze USDC held by a pool.</li>
                  <li><strong>Your phone.</strong> Malware on an unlocked phone can spend.</li>
                </ul>
              </section>
            </div>
            <div className="scroll-x status-table">
              <table className="plain">
                <thead><tr><th scope="col">Part</th><th scope="col">State</th><th scope="col">Evidence</th></tr></thead>
                <tbody>
                  <tr><td>Join-split circuit</td><td><span className="status ok">Passing</span></td><td>12,606 constraints, Groth16 on BN254, 11 public inputs</td></tr>
                  <tr><td>Vault contracts</td><td><span className="status ok">On testnet</span></td><td><a href={addr(CONTRACTS.pool)} rel="noreferrer">Sei BatinPool · verified</a>; <Link href="/docs/contracts">all six pools</Link></td></tr>
                  <tr><td>SDK and relayer</td><td><span className="status ok">On testnet</span></td><td><a href={NPM_URL} rel="noreferrer">batin-sdk</a> on npm</td></tr>
                  <tr><td>Protocol spec v2.1</td><td><span className="status wait">Draft</span></td><td><Link href="/docs/spec">Read the spec</Link></td></tr>
                  <tr><td>Shield address + requests</td><td><span className="status ok">On testnet</span></td><td>All six chains, receiver offline; request connect-wallet proven</td></tr>
                  <tr><td>Batin token</td><td><span className="status wait">Not launched</span></td><td>No official token exists. Anything trading under the name is not Batin.</td></tr>
                  <tr><td>Independent audit</td><td><span className="status no">Not started</span></td><td>Required before mainnet</td></tr>
                  <tr><td>Public setup ceremony</td><td><span className="status no">Not started</span></td><td>Required before mainnet</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="wrap" aria-labelledby="end-h">
          <div className="cta-band">
            <div>
              <h2 id="end-h">Try it with test money.</h2>
              <p>Open the app, tap Start, and send testnet USDC to your shield address.</p>
            </div>
            <div className="ctas">
              <Link href="/app" className="btn inv">Open the testnet app</Link>
              <Link href="/docs/quickstart" className="btn ghost inv">Read the quickstart</Link>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
