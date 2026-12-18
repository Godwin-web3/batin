import Link from "next/link";
import { SiteHeader } from "@/components/SiteChrome";
import { CONTRACTS, NETWORK, addr } from "@/lib/config";
import { NPM_URL } from "@/components/nav-links";
import { IconIn, IconOut, IconSend, IconReceive } from "@/components/app/icons";

const steps = [
  {
    t: "Receive privately",
    p: "Share your shield address on Sei, Base, Stellar, Elysium, BNB or Celo. Anyone can send normal USDC to it from an exchange or public wallet — no Batin account, no wallet connection — and it shields into your private balance automatically, even while your app is closed. Elysium and BNB use MockUSDC on testnet.",
    pub: "Your address, the asset, the exact amount, the time.",
    hid: "Which note you now own.",
  },
  {
    t: "Hidden balance",
    p: "Once approved, your money is a set of notes. On-chain, each note is a 32-byte hash. The amount, the asset and the owner are sealed inside it.",
    pub: "Two new hashes in the note tree.",
    hid: "Amounts, asset, owner, your total.",
  },
  {
    t: "Pay",
    p: "Your phone proves the payment balances without revealing it, and a relayer submits the proof. Pay a batin1 address, pay a payment request, pay into a claim link, or hand over printable QR cash.",
    pub: "Two spent-note tags, two new hashes, two ciphertexts, the time.",
    hid: "Sender, recipient, amount and whether it was SEI or USDC.",
  },
  {
    t: "Claim",
    p: "Whoever opens a payment link chooses where it lands: privately on Sei, Base, Stellar, Elysium, BNB or Celo, or out to a public address. Until then, the sender can take it back. The secret sits in the part of the URL a browser never sends to a server.",
    pub: "The same as a payment: tags, hashes, ciphertexts.",
    hid: "Who opened the link, and what it held.",
  },
  {
    t: "Withdraw",
    p: "Leave the pool to a public address on the same chain, or claim a link onto another chain. The withdrawal is public by nature. Which deposit, payment or link it came from is not.",
    pub: "Recipient, asset, exact amount, relayer fee, the time.",
    hid: "Which notes paid for it.",
  },
];

const features = [
  { k: "01", t: "Private balances on six chains", p: "Sei, Base, Stellar, Elysium, BNB and Celo each have a shielded pool. A link sent from one chain can be claimed privately on another — no wallet needed first, no wrong-chain losses." },
  { k: "02", t: "Shield address: public in, private out", p: "Copy your shield address and share it like any address. Normal USDC sent from an exchange or public wallet shields itself into your private balance automatically, receiver offline. The arrival amount is public; after shielding, your balance and payments are private." },
  { k: "03", t: "Payment requests anyone can pay", p: "Ask for an exact amount with a QR or link. A Batin user pays privately, or a non-user connects their normal wallet and pays public USDC that shields straight to you. No Batin account needed to pay you." },
  { k: "04", t: "Claim links and QR cash, with recourse", p: "Put money behind a link or printable QR note. The receiver chooses where it lands, and you can take it back until it is claimed. Bearer cash: whoever holds it can claim it, first claim wins." },
  { k: "05", t: "Passkey self-custody and backup", p: "The seed is made on your phone and wrapped by a passkey, so Face ID or a fingerprint opens the wallet. Passkey cloud backup restores on another device; the encrypted backup file stays as a fallback." },
  { k: "06", t: "Address checks that block losses", p: "Wrong-format addresses are blocked before anything sends: an EVM address pasted into a Stellar field, a bad checksum, or a truncated address stops with a plain explanation. That exact mistake has cost people thousands elsewhere." },
];

function PhoneMock() {
  const Row = ({ dir, title, amt, asset }: { dir: "in" | "out"; title: string; amt: string; asset: string }) => (
    <li>
      <span className={`mock-ic ${dir}`}>{dir === "in" ? <IconIn width={14} height={14} /> : <IconOut width={14} height={14} />}</span>
      <span className="mock-t"><b>{title}</b><small>Private · Done</small></span>
      <i className={dir}>{dir === "in" ? "+" : "−"}{amt} <small>{asset}</small></i>
    </li>
  );
  return (
    <div className="mock" aria-hidden="true">
      <div className="mock-screen">
        <div className="mock-top"><span className="mock-burger" /><span className="mock-wm">Batin</span><span className="mock-net">Testnet</span></div>
        <div className="mock-body">
          <div className="mock-vault">
            <p className="mock-lab">Private balance</p>
            <div className="mock-bal"><img src="/tokens/usdc.svg" alt="" width={32} height={32} /><span>148.20</span><small>USDC</small></div>
            <div className="mock-bal"><img src="/chains/base.svg" alt="" width={32} height={32} /><span>Base · Stellar · Sei</span><small>6 chains</small></div>
            <p className="mock-sync"><i /> Up to date</p>
          </div>
          <div className="mock-actions">
            {([["Add", IconIn], ["Send", IconSend], ["Receive", IconReceive], ["Withdraw", IconOut]] as const).map(([t, I]) => (
              <span key={t}><em><I width={16} height={16} /></em>{t}</span>
            ))}
          </div>
          <p className="mock-h">Recent</p>
          <ul className="mock-list">
            <Row dir="in" title="Paid by link" amt="25.00" asset="USDC" />
            <Row dir="in" title="Request paid" amt="40.00" asset="USDC" />
            <Row dir="in" title="Shield address" amt="20.00" asset="USDC" />
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <section className="hero2">
          <div className="wrap hero2-grid">
            <div className="hero2-copy">
              <p className="eyebrow"><span className="nq r" aria-hidden="true" /> Private money across Sei, Base, Stellar, Elysium, BNB and Celo · testnet</p>
              <h1>Send private money. They choose where it lands.</h1>
              <p className="lead">
                Batin is a phone wallet with private balances on Sei, Base, Stellar, Elysium, BNB and Celo. Anyone can pay your
                shield address with normal USDC and it lands private automatically. Send a payment link or printable QR
                cash; the receiver chooses which chain it lands on — and you can take it back until it's claimed.
              </p>
              <div className="ctas">
                <Link href="/app" className="btn">Open the testnet app</Link>
                <Link href="#how" className="btn ghost">See how it works</Link>
              </div>
              <ul className="facts" aria-label="Facts">
                <li>Runs in the browser</li>
                <li>Passkey unlock</li>
                <li>Proofs made on your device</li>
                <li>No admin key</li>
              </ul>
              <ul className="chain-strip" aria-label="Supported chains">
                {([["sei", "Sei"], ["base", "Base"], ["stellar", "Stellar"], ["elysium", "Elysium"], ["bnb", "BNB"], ["celo", "Celo"]] as const).map(([c, n]) => (
                  <li key={c}><img src={`/chains/${c}.svg`} alt="" width={22} height={22} decoding="async" />{n}</li>
                ))}
              </ul>
            </div>
            <div className="hero2-art">
              <PhoneMock />
              <p className="mock-cap">The wallet home screen. Example amounts.</p>
            </div>
          </div>
        </section>

        <section className="proofbar" aria-label="What is published">
          <div className="wrap proofbar-in">
            <div><span className="k">Network</span><span>{NETWORK.name}, chain {NETWORK.chainId}</span></div>
            <div><span className="k">Proof system</span><span>Groth16 on BN254</span></div>
            <div><span className="k">Contracts</span><a href={addr(CONTRACTS.pool)} rel="noreferrer">Verified on Sourcify</a></div>
            <div><span className="k">SDK</span><a href={NPM_URL} rel="noreferrer">batin-sdk · Apache-2.0</a></div>
          </div>
        </section>

        <section className="section" id="features" aria-labelledby="feat-h">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Product</p>
                <h2 id="feat-h">A wallet that keeps its inside to itself.</h2>
              </div>
              <p>Everything a payments app needs on a phone, built on six shielded pools. No extension and no desktop step: shield addresses, payment requests, claim links and QR cash all work from the browser. Add it to your home screen.</p>
            </div>
            <div className="cards">
              {features.map((f) => (
                <article className="card" key={f.k}>
                  <span className="card-k">{f.k}</span>
                  <h3>{f.t}</h3>
                  <p>{f.p}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="section tinted" id="how" aria-labelledby="how-h">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">How it works</p>
                <h2 id="how-h">Five steps, two layers.</h2>
              </div>
              <p>
                Each step has a public part that the chain records and checks, and a hidden part that stays encrypted on your
                device. The top half of each column is what an observer gets. The hatched half is what they don&apos;t.
              </p>
            </div>
            <ol className="flow">
              {steps.map((s, i) => (
                <li key={s.t}>
                  <span className="n">0{i + 1}</span>
                  <div className="body">
                    <h3>{s.t}</h3>
                    <p>{s.p}</p>
                    <div className="sees">
                      <div className="pub"><span className="label quiet k">The chain sees</span>{s.pub}</div>
                      <div className="hid hatch"><span className="label k">Hidden</span>{s.hid}</div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="section" id="developers" aria-labelledby="dev-h">
          <div className="wrap dev-grid">
            <div>
              <p className="label">Developers</p>
              <h2 id="dev-h">Join the same pool from your own code.</h2>
              <p className="muted dev-p">
                <code>batin-sdk</code> is the TypeScript library the app uses: wallet keys, deposits, private transfers,
                payment links, requests and recovery by scanning the chain, across the Sei, Base, Stellar, Elysium, BNB
                and Celo testnet pools. Each pool is its own anonymity set. You bring the prover; snarkjs works.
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
await batinSubmitter()(tx);   // share url: 0.05 SEI`}</code></pre>
            </div>
          </div>
        </section>

        <section className="section tinted" id="security" aria-labelledby="trust-h">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Security and status</p>
                <h2 id="trust-h">Testnet, verified, not audited.</h2>
              </div>
              <p>
                A privacy tool is only as honest as its list of limits. This is the short version; the{" "}
                <Link href="/docs/threat-model" className="textlink">threat model</Link> has the long one. Nothing runs on
                mainnet, and nothing will before an independent audit and a public setup ceremony.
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
                  <li>Matching amounts. 37.12 in and 37.12 out is easy to link. Use round amounts and wait between steps.</li>
                </ul>
              </section>
              <section aria-labelledby="t3">
                <h3 id="t3">You trust</h3>
                <ul className="ticks hollow">
                  <li><strong>The test setup.</strong> One operator ran it, and that operator could forge proofs. Mainnet needs a public ceremony.</li>
                  <li><strong>The approval service.</strong> It can refuse or delay a deposit. It can&apos;t move funds or block your refund.</li>
                  <li><strong>The relayer and solver.</strong> They see timing and, for cross-chain legs, amount and destination. They can delay or refuse; cross-chain completion is solver-carried on testnet, not trustless.</li>
                  <li><strong>The shield-address operator.</strong> On testnet a Batin-operated watcher sweeps shield-address arrivals into your private note. A bonded sweeper is the mainnet shape.</li>
                  <li><strong>Circle,</strong> which can freeze USDC held by the pool. SEI is not affected.</li>
                  <li><strong>Your phone.</strong> Malware on an unlocked phone can spend.</li>
                </ul>
              </section>
            </div>
            <div className="scroll-x status-table">
              <table className="plain">
                <thead><tr><th scope="col">Part</th><th scope="col">State</th><th scope="col">Evidence</th></tr></thead>
                <tbody>
                  <tr><td>Join-split circuit</td><td><span className="status ok">Passing</span></td><td>12,606 constraints, Groth16 on BN254, 11 public inputs</td></tr>
                  <tr><td>Vault contract</td><td><span className="status ok">On testnet</span></td><td><a href={addr(CONTRACTS.pool)} rel="noreferrer">BatinPool · verified</a>, no owner, no upgrade path</td></tr>
                  <tr><td>SDK and relayer</td><td><span className="status ok">On testnet</span></td><td><a href={NPM_URL} rel="noreferrer">batin-sdk</a> on npm</td></tr>
                  <tr><td>Protocol spec v2.1</td><td><span className="status wait">Draft</span></td><td><Link href="/docs/spec">Read the spec</Link></td></tr>
                  <tr><td>Shield address + requests</td><td><span className="status ok">On testnet</span></td><td>Five chains, receiver offline; request connect-wallet proven</td></tr>
                  <tr><td>Batin token</td><td><span className="status wait">Not launched</span></td><td>No official token exists. Anything trading under the name is not Batin.</td></tr>
                  <tr><td>Independent audit</td><td><span className="status no">Not started</span></td><td>Required before mainnet</td></tr>
                  <tr><td>Public setup ceremony</td><td><span className="status no">Not started</span></td><td>Required before mainnet</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="wrap" aria-labelledby="name-h">
          <div className="name-block">
            <p className="ar" lang="ar" aria-hidden="true">باطن</p>
            <div>
              <h2 id="name-h" className="visually-hidden">The name</h2>
              <p>
                <em>Bātin</em> is Arabic for the hidden, inner side of a thing. Its opposite is <em>zāhir</em>, the
                outward side. Every Batin payment has both: an outside the chain can check, and an inside only the people
                involved can read.
              </p>
            </div>
          </div>
        </section>

        <section className="wrap" aria-labelledby="end-h">
          <div className="cta-band">
            <div>
              <h2 id="end-h">Try it with test money.</h2>
              <p>Open the app on your phone, tap Start, copy your shield address, and send it free testnet USDC from a faucet or any wallet. It lands private by itself.</p>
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
