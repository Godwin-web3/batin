import Link from "next/link";
import { SiteHeader } from "@/components/SiteChrome";
import { CONTRACTS, NETWORK, addr } from "@/lib/config";

const steps = [
  {
    t: "Deposit",
    p: "Send SEI or USDC into the pool from any Sei address. The deposit waits as a pending record until the approval service admits it. If it never does, only you can take it back.",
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
    p: "Your phone proves the payment balances without revealing it, and a relayer submits the proof. Pay a batin1 address, pay a request someone sent you, or pay into a link.",
    pub: "Two spent-note tags, two new hashes, two ciphertexts, the time.",
    hid: "Sender, recipient, amount and whether it was SEI or USDC.",
  },
  {
    t: "Claim",
    p: "Whoever opens a payment link claims the money into their own wallet. The secret sits in the part of the URL a browser never sends to a server.",
    pub: "The same as a payment: tags, hashes, ciphertexts.",
    hid: "Who opened the link, and what it held.",
  },
  {
    t: "Withdraw",
    p: "Leave the pool to any Sei address. The withdrawal is public by nature. Which deposit, payment or link it came from is not.",
    pub: "Recipient, asset, exact amount, relayer fee, the time.",
    hid: "Which notes paid for it.",
  },
];

export default function Home() {
  return (
    <>
      <SiteHeader current="home" />
      <main id="main">
        <section className="hero">
          <div className="wrap hero-grid">
            <div>
              <p className="label">Private payments on Sei · testnet</p>
              <h1>Money with an inner side.</h1>
              <p className="lead">
                Batin is a private payments vault on Sei. You hold SEI and USDC in one shielded pool and pay people
                with an address or a link. The chain sees money go in and money come out. Who paid whom, and how much, stays on your phone.
              </p>
              <div className="ctas">
                <Link href="/app" className="btn">Open the testnet app</Link>
                <Link href="#how" className="btn ghost">How a payment moves</Link>
              </div>
              <p className="fine">Unaudited. Single-operator test setup. Use test funds only.</p>
            </div>
            <figure className="surface-fig" aria-labelledby="fig-cap">
              <div className="above">
                <p className="label quiet" style={{ marginBottom: 8 }}>On the chain</p>
                <div className="row"><span>shield</span><span>0x8f3e…a19c · 25 USDC</span></div>
                <div className="row"><span>transact</span><span>2 tags · 2 hashes</span></div>
                <div className="row"><span>transact</span><span>2 tags · 2 hashes</span></div>
                <div className="row"><span>unshield</span><span>0x41d0…77e2 · 6 USDC</span></div>
              </div>
              <div className="below hatch">
                <p className="label" style={{ marginBottom: 8 }}>Only in your phone</p>
                <div className="row"><span>deposit</span><span>25 USDC · yours</span></div>
                <div className="row"><span>paid Ada</span><span>12 USDC</span></div>
                <div className="row"><span>link</span><span>3 USDC · claimed</span></div>
                <div className="row"><span>balance</span><span>3.95 USDC</span></div>
              </div>
              <figcaption id="fig-cap" className="fig-cap">
                Example values. Above the line, what anyone can read on Sei. Below it, what only the wallet holder can decrypt.
              </figcaption>
            </figure>
          </div>
        </section>

        <section className="wrap" aria-labelledby="name-h">
          <div className="line" />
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

        <section className="section" id="how" aria-labelledby="how-h">
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">How it works</p>
                <h2 id="how-h">Five steps, two layers.</h2>
              </div>
              <p>
                Each step has a public part that Sei records and checks, and a hidden part that stays encrypted on your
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
                      <div className="pub"><span className="label quiet k">Sei sees</span>{s.pub}</div>
                      <div className="hid hatch"><span className="label k">Hidden</span>{s.hid}</div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="section" id="trust" aria-labelledby="trust-h" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Private, public, trusted</p>
                <h2 id="trust-h">The whole picture, including the weak parts.</h2>
              </div>
              <p>
                A privacy tool is only as honest as its list of limits. This is the short version. The{" "}
                <Link href="/docs/threat-model" className="textlink">threat model</Link> has the long one.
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
                  <li>
                    Matching amounts. 37.12 in and 37.12 out is easy to link. Use round amounts and wait between steps.
                  </li>
                </ul>
              </section>
              <section aria-labelledby="t3">
                <h3 id="t3">You trust</h3>
                <ul className="ticks hollow">
                  <li><strong>The test setup.</strong> One operator ran it, and that operator could forge proofs. Mainnet needs a public ceremony.</li>
                  <li><strong>The approval service.</strong> It can refuse or delay a deposit. It can&apos;t move funds or block your refund.</li>
                  <li><strong>The relayer.</strong> It sees your IP and timing and can refuse to submit. It can&apos;t change where money goes.</li>
                  <li><strong>Circle,</strong> which can freeze USDC held by the pool. SEI is not affected.</li>
                  <li><strong>Your phone.</strong> Malware on an unlocked phone can spend.</li>
                </ul>
                <p className="muted" style={{ marginTop: 16, fontSize: "0.9375rem" }}>
                  Nobody holds an admin key. The contracts have no owner and no upgrade path.
                </p>
              </section>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="phone-h" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Built for a phone</p>
                <h2 id="phone-h">Everything happens in one hand.</h2>
              </div>
              <p>No extension, no desktop step, no QR codes. The app is a web page you can add to your home screen.</p>
            </div>
            <div className="features">
              <div>
                <h3>Passkey unlock</h3>
                <p>Your wallet seed is 32 random bytes made on the phone. Where the browser supports it, a passkey wraps the seed so Face ID or a fingerprint opens it. Keys are never derived from a signature.</p>
              </div>
              <div>
                <h3>A backup you hold</h3>
                <p>The seed is also sealed with your passphrase (scrypt, then AES-GCM) into a small file you save through the share sheet: Files, Drive, or a message to yourself.</p>
              </div>
              <div>
                <h3>Proofs made on the device</h3>
                <p>The zero-knowledge proof for every payment is computed in your browser, in a background worker. No server sees your keys or your notes.</p>
              </div>
              <div>
                <h3>Links that act like cash</h3>
                <p>A payment link carries its secret after the <code>#</code>, which browsers never send to a server. The app wipes it from history the moment it opens. A request link is the opposite: it holds no money, only the address to pay.</p>
              </div>
              <div>
                <h3>Recovery from the chain</h3>
                <p>Lose the phone and your backup is enough. The app rescans the pool, tries every ciphertext with your view key, and rebuilds your balance.</p>
              </div>
              <div>
                <h3>Gas you don&apos;t think about</h3>
                <p>On testnet, private payments and claims are submitted by a sponsor, so a new recipient needs no SEI to receive. Withdrawals pay a small fee from the amount.</p>
              </div>
            </div>
          </div>
        </section>

        <section className="section" aria-labelledby="status-h" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <div className="section-head">
              <div>
                <p className="label">Where it stands</p>
                <h2 id="status-h">Testnet, verified, unaudited.</h2>
              </div>
              <p>
                Batin runs on {NETWORK.name}. The contracts are deployed, verified on Sourcify and visible on Seiscan.
                Nothing is on mainnet, and nothing will be before an audit and a public setup ceremony.
              </p>
            </div>
            <div className="scroll-x">
              <table className="plain">
                <thead><tr><th scope="col">Part</th><th scope="col">State</th><th scope="col">Evidence</th></tr></thead>
                <tbody>
                  <tr><td>Protocol spec v2.1</td><td><span className="status wait">Draft</span></td><td><Link href="/docs/spec">Read the spec</Link></td></tr>
                  <tr><td>Join-split circuit</td><td><span className="status ok">Passing</span></td><td>22,292 constraints, Groth16 on BN254, 12 public inputs</td></tr>
                  <tr><td>Vault contract</td><td><span className="status ok">On testnet</span></td><td><a href={addr(CONTRACTS.pool)}>BatinPool · verified</a></td></tr>
                  <tr><td>SDK and relayer</td><td><span className="status ok">On testnet</span></td><td>Note encryption, links, scan recovery, sponsored claims</td></tr>
                  <tr><td>Phone web app</td><td><span className="status ok">On testnet</span></td><td><Link href="/app">Open it</Link></td></tr>
                  <tr><td>Independent audit</td><td><span className="status no">Not started</span></td><td>Required before mainnet</td></tr>
                  <tr><td>Public setup ceremony</td><td><span className="status no">Not started</span></td><td>Required before mainnet</td></tr>
                  <tr><td>Mainnet</td><td><span className="status no">Not planned</span></td><td>Not until the two rows above are done</td></tr>
                </tbody>
              </table>
            </div>
            <p className="muted" style={{ marginTop: 24, fontSize: "0.9375rem" }}>
              Cost today: a private payment uses about 1.26M gas, roughly 0.07 testnet SEI at 55 gwei. Most of it is
              Merkle-tree hashing, and reducing it is open work.
            </p>
          </div>
        </section>

        <section className="wrap" aria-labelledby="end-h">
          <div className="line" />
          <div style={{ padding: "48px 0 0", display: "grid", gap: 24 }}>
            <h2 id="end-h" style={{ maxWidth: "18ch" }}>Try it with test money. Read everything first.</h2>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <Link href="/app" className="btn">Open the testnet app</Link>
              <Link href="/docs" className="btn ghost">Read the docs</Link>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
