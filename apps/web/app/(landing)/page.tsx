import Link from "next/link";
import type { ReactNode } from "react";
import { NPM_URL } from "@/components/nav-links";
import { Hero } from "@/components/landing/Hero";
import { Follow } from "@/components/landing/Follow";
import { WaveEdge } from "@/components/landing/WaveEdge";
import { LinkDemo } from "@/components/landing/LinkDemo";
import { Till } from "@/components/landing/Till";
import { CopyLine } from "@/components/landing/CopyLine";
import { Kick } from "@/components/landing/Kick";
import { Reveal } from "@/components/landing/Reveal";

const chains = [
  ["sei", "Sei", "USDC"], ["base", "Base", "USDC"], ["stellar", "Stellar", "USDC"],
  ["elysium", "Elysium", "USDC"], ["bnb", "BNB", "USDC"], ["celo", "Celo", "USDC"],
  ["robinhood", "Robinhood", "USDG"],
] as const;

const proof = [
  ["Shield address", "Paused on EVM chains: the old addresses can be drained, so they are no longer shared. Payment requests and the backup address work meanwhile; Stellar is unaffected."],
  ["Passkey wallet", "Face ID or fingerprint. No seed phrase to write down."],
  ["Payment links and QR", "Anyone can claim. The receiver picks the chain."],
  ["Business till / POS", "Customers pay from any wallet. Takings stay private."],
  ["Checkout SDK", "Hosted checkout and an embed for your own site."],
  ["Payroll and payslips", "Each person sees only their own pay."],
] as const;

const live = [
  "Seven testnet pools: Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood",
  "Depth-27 instant-shield pools on Base and Robinhood: deposits join at once, with no approval service (ASP). The other five pools are depth 20 and still ASP-approved",
  "Fixed shield addresses on Base and Robinhood, plus Stellar; old shield addresses on Sei, Elysium, BNB and Celo stay paused",
  "Payment links and QR cash, with take-back until claimed",
  "Payment requests anyone can pay, wallet or no wallet first",
  "Passkey wallet with encrypted backup and restore",
  "Till / POS, hosted checkout, payroll and payslips",
];

const notReady = [
  "Old shield addresses on Sei, Elysium, BNB and Celo: they can be drained before a payment becomes private, so do not send to a saved or shared old address. Fixed shield addresses are live on Base and Robinhood; rotating to another old address does not help",
  "Mainnet, and depth-27 pools on Sei, Stellar, Elysium, BNB and Celo: only Base and Robinhood run the deeper depth-27 pool today",
  "An audit, and a public setup ceremony. Neither has happened",
  "Real value on Elysium, BNB and Robinhood: Elysium and BNB use USDC and Robinhood uses USDG, all test tokens with no value",
  "Stellar shielding without an operator: today it is operator-swept",
  "Phone-number registration: it stays off until SMS is in place",
  "Fiat or local-currency cash-out: design only, no partner yet",
];

const trust = [
  ["The test setup", "One operator ran it, and could forge proofs and drain the pool. Mainnet needs a public ceremony."],
  ["The approval service", "On the depth-20 pools (Sei, Stellar, Elysium, BNB and Celo) it can refuse or delay a deposit. Base and Robinhood have none: deposits shield instantly. It can't move your money or block a refund."],
  ["The relayer and solver", "They see timing. When money changes chain, they see the amount and where it goes. They can delay or refuse."],
  ["The shield address service", "We run the watcher that moves arrivals into your private balance. Old shield addresses on Sei, Elysium, BNB and Celo are paused because they can be drained; do not reuse one. Fixed ones work on Base and Robinhood."],
  ["Circle", "It can freeze the USDC a pool holds."],
  ["Your phone", "Malware on an unlocked phone can spend."],
];

const foot = [
  ["/docs", "Docs"], ["/docs/sdk-quickstart", "SDK"], ["/docs/contracts", "Contracts"], ["/docs/threat-model", "Threat model"], ["/docs/privacy-limits", "Privacy limits"],
  ["/metrics", "Metrics"], ["/status", "Status"], ["/security", "Security & audits"], ["/docs/spec", "Spec"], ["/docs/licences", "Licences"], ["/brand", "Brand"],
];

function Device({ children }: { children: ReactNode }) {
  return (
    <div className="sf-device" aria-hidden="true">
      <div className="sf-screen">
        <div className="sf-statusbar">
          <span className="sf-status-time">19:59</span>
          <span className="sf-camera" />
          <span className="sf-status-icons">
            <svg viewBox="0 0 18 12" width="17" height="11"><path d="M1 11h2.6V7H1v4Zm4.4 0H8V5H5.4v6Zm4.4 0h2.6V3H9.8v8Zm4.4 0H17V1h-2.8v10Z" fill="currentColor"/></svg>
            <svg viewBox="0 0 16 12" width="15" height="11"><path d="M8 10.6 1.2 4.1a10 10 0 0 1 13.6 0L8 10.6Zm0-3.1a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z" fill="currentColor" transform="translate(0 -1.4)"/></svg>
            <span className="sf-battery"><i /></span>
          </span>
        </div>
        {children}
        <div className="sf-gesture" />
      </div>
    </div>
  );
}

function Screens() {
  return (
    <div className="sf-screens">
      <figure>
        <Device><div className="sf-phone">
          <div className="sf-phone-top"><span>batin</span><span>Testnet</span></div>
          <div className="sf-phone-body">
            <p className="sf-phone-h">Paid in the open. Kept out of sight.</p>
            <p>Share one address and get paid from any wallet. The chain sees money arrive. Only you see what you hold and who you pay.</p>
            <p className="sf-phone-fine">Stablecoins on seven testnets: Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood. USDC on Elysium and BNB, USDG on Robinhood. SEI is gas only, not a balance.</p>
          </div>
          <div className="sf-phone-acts"><span className="sf-phone-btn">Start</span><span className="sf-phone-btn ghost">Restore a wallet</span></div>
        </div></Device>
        <figcaption><b>Welcome.</b> One tap and a passkey makes the wallet.</figcaption>
      </figure>
      <figure>
        <Device><div className="sf-phone">
          <div className="sf-phone-top"><span>batin</span><span>Testnet</span></div>
          <div className="sf-phone-body">
            <div className="sf-vault">
              <p>Private balance <span>Only you</span></p>
              <p className="sf-hidden-amt">•••• <small>USDC</small></p>
            </div>
            <div className="sf-phone-row"><span className="sf-phone-btn">Add money</span><span className="sf-phone-btn ghost">Withdraw</span></div>
            <div className="sf-phone-actions"><span>Pay</span><span>Receive</span><span>Request</span><span>Scan</span></div>
            <p className="sf-phone-label">By network</p>
            <ul className="sf-phone-nets">
              {chains.slice(0, 3).map(([id, n]) => (
                <li key={id}><img src={`/chains/${id}.svg`} alt="" width={22} height={22} /><span>USDC · {n}<small>Private balance</small></span><em>Hidden</em></li>
              ))}
            </ul>
          </div>
        </div></Device>
        <figcaption><b>Home.</b> One private balance, broken down by network.</figcaption>
      </figure>
      <figure>
        <Device><div className="sf-phone">
          <div className="sf-phone-top"><span>batin</span><span>Testnet</span></div>
          <div className="sf-phone-body">
            <p className="sf-phone-h sm">Receive</p>
            <div className="sf-phone-tabs"><span data-on="true">Any wallet</span><span>Batin</span><span>Request</span></div>
            <p>From any wallet: use the fixed shield address on Base, Robinhood or Stellar, or a payment request. Old shield addresses on the other chains stay paused.</p>
            <div className="sf-phone-nets pick">
              {chains.map(([id, n]) => <span key={id}><img src={`/chains/${id}.svg`} alt="" width={22} height={22} />{n}</span>)}
            </div>
            <div className="sf-phone-addr"><span>Your backup address</span><b>Copy</b></div>
          </div>
        </div></Device>
        <figcaption><b>Receive.</b> The address to share on their network; fixed shield addresses on Base, Robinhood and Stellar.</figcaption>
      </figure>
    </div>
  );
}

export default function Home() {
  return (
    <main id="main">
      <Reveal />
      <Hero />

      <section className="sf-proof" data-ground="dark" aria-labelledby="proof-h">
        <div className="sf-reveal">
          <Kick>What Batin does</Kick>
          <h2 id="proof-h">Money moves publicly. Batin gives it a private destination.</h2>
          <p className="sf-proof-lede">Batin is a private payment and settlement layer for people, businesses, and applications.</p>
          <p className="sf-proof-live">Live across seven testnets.</p>
        </div>
        <ul className="sf-chains sf-reveal" aria-label="The seven testnet networks">
          {chains.map(([id, n, asset]) => (
            <li key={id}><img src={`/chains/${id}.svg`} alt="" width={34} height={34} /><span>{n}<small>{asset} · testnet</small></span></li>
          ))}
        </ul>
        <ul className="sf-proof-list sf-reveal">
          {proof.map(([t, p]) => <li key={t}><b>{t}</b><span>{p}</span></li>)}
        </ul>
        <div className="sf-reveal">
          <Screens />
          <p className="sf-fine">The real welcome, home and receive screens, redrawn for this page. Balances are hidden, not invented, and no account is shown.</p>
          <div className="sf-proof-acts">
            <Link href="/app" className="sf-cta">Try the testnet app</Link>
            <Link href="#how" className="sf-hero-how">How it works</Link>
          </div>
        </div>
      </section>

      <Follow />

      <div className="sf-sky sf-rise" data-ground="light">
        <div className="sf-sky-bg" aria-hidden="true" />
        <WaveEdge to="#dfe9ec" />
        <section className="sf-sec" id="people" aria-labelledby="link-h">
          <div className="sf-head sf-reveal">
            <Kick>For people</Kick>
            <h2 id="link-h">Send a link. They pick where it lands.</h2>
            <p>Get paid from any wallet, pay privately, or send money as a link or QR code. Whoever opens it first claims it, on the chain they choose. Until then, you can take it back.</p>
          </div>
          <div className="sf-reveal"><LinkDemo /></div>
          <ul className="sf-points sf-reveal">
            <li><b>Get paid without exposing your balance.</b><span>Share a payment request or a fixed shield address (Base, Robinhood, Stellar). Do not reuse an old shield address.</span></li>
            <li><b>Pay without publishing your life.</b><span>The chain sees a private payment happened, not who paid whom, or how much.</span></li>
            <li><b>No wallet needed to receive.</b><span>A link or QR code is enough to claim. A passkey makes their wallet on the spot.</span></li>
          </ul>
        </section>

        <section className="sf-sec sf-dk" id="features" aria-labelledby="work-h">
          <div className="sf-head sf-reveal">
            <Kick mark>For businesses</Kick>
            <h2 id="work-h">Pay a team. Run a till.</h2>
            <p>Collect and pay out from one private balance: a phone till, hosted checkout, and payroll where nobody sees anyone else&apos;s pay.</p>
          </div>
          <div className="sf-work sf-reveal">
            <div className="sf-item">
            <div><h3>Payroll and payslips</h3><p>Each person sees only their own pay.</p></div>
            <div className="sf-hung"><dl className="sf-slip sf-pay">
              <div className="sf-sum"><dt>Net pay</dt><dd>Only they see it</dd></div>
              <div><dt>Paid to</dt><dd>Private balance</dd></div>
              <div><dt>Payslip</dt><dd>Theirs alone</dd></div>
              <div><dt>Everyone else</dt><dd>Sees nothing</dd></div>
            </dl></div>
            </div>
            <div className="sf-item">
            <div><h3>Till / POS</h3><p>Customers pay from any wallet.</p></div>
            <div className="sf-hung"><div className="sf-slip"><Till /></div></div>
            </div>
            <div className="sf-item">
            <div><h3>Checkout</h3><p>The sale lands in your private balance.</p></div>
            <div className="sf-hung"><dl className="sf-slip sf-pay">
              <div className="sf-sum"><dt>Order total</dt><dd>Kept private</dd></div>
              <div><dt>Pay with</dt><dd>Batin or any wallet</dd></div>
              <div><dt>Sales</dt><dd>Only you see them</dd></div>
            </dl></div>
            </div>
          </div>
          <p className="sf-fine">The till keypad is a demo; no money moves. <Link href="/pos">Open the real till</Link> or <Link href="/checkout">the real checkout</Link>.</p>
        </section>

        <section className="sf-sec sf-dev" id="developers" aria-labelledby="dev-h">
          <div className="sf-reveal">
            <Kick>For developers</Kick>
            <h2 id="dev-h">Add private settlement to your app.</h2>
            <p>The TypeScript library behind Batin: payment links, payment requests and checkout on the same seven testnets. You bring the prover.</p>
            <CopyLine text="npm install batin-sdk" />
            <p className="sf-links"><Link href="/docs/sdk-quickstart">Read the quickstart</Link><a href={NPM_URL} rel="noreferrer">View on npm</a><Link href="/docs/contracts">Contracts</Link><Link href="/status">Live status</Link></p>
          </div>
          <pre className="sf-reveal" tabIndex={0} aria-label="Example code: make a payment link"><code>{`const wallet = new BatinWallet(
  deriveKeys(generateSeed()),
  { client: publicClient(), prover },
);

await wallet.sync();

`}<i>{`// a payment link, held by whoever opens it`}</i>{`
const { url, tx } = await wallet.createPaymentLink(
  2n, amount, relayer, "https://batin.online",
);
await batinSubmitter()(tx);`}</code></pre>
        </section>

        <section className="sf-sec sf-limits sf-dk" id="security" aria-labelledby="sec-h">
          <div className="sf-reveal">
            <Kick>Honest limits</Kick>
            <h2 id="sec-h">Live today on testnet. Not ready for real money.</h2>
            <p>Everything below is testnet only. Use test funds.</p>
            <p className="sf-links"><Link href="/security">Security reviews &amp; audits</Link><Link href="/docs/threat-model">Read the threat model</Link><Link href="/status">See live status</Link></p>
          </div>
          <div className="sf-live-not sf-reveal">
            <div>
              <h3>Live today on testnet</h3>
              <ul>{live.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
            <div>
              <h3>Not ready yet</h3>
              <ul>{notReady.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          </div>
          <div className="sf-trust sf-reveal">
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
          <div className="sf-proof-acts">
            <Link href="/app" className="sf-cta">Try the testnet app</Link>
            <Link href="#how" className="sf-hero-how">How it works</Link>
          </div>
          <ul>{foot.map(([h, t]) => <li key={h}><Link href={h}>{t}</Link></li>)}<li><a href="https://github.com/Godwin-web3/batin" rel="noreferrer">GitHub</a></li></ul>
        </div>
        <p className="sf-fine">Testnet only. Use test funds. Elysium and BNB use USDC; Robinhood uses USDG. The SDK is Apache-2.0.</p>
      </footer>
    </main>
  );
}
