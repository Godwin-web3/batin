import Link from "next/link";
import { Wordmark } from "./Brand";
import { CONTRACTS, NETWORK, addr } from "@/lib/config";

export function TestnetStrip() {
  return (
    <div className="strip" role="note">
      <div className="wrap">
        <span><span className="nq r" aria-hidden="true" />&nbsp; Testnet only<span className="hide-sm">. {NETWORK.name}, chain {NETWORK.chainId}</span>.</span>
        <span>Not audited<span className="hide-sm">. Test funds only</span>.</span>
      </div>
    </div>
  );
}

export function SiteHeader({ current }: { current?: "home" | "docs" | "brand" | "metrics" }) {
  return (
    <header className="site-head">
      <div className="wrap">
        <Link href="/" className="brandlink" aria-label="Batin home">
          <Wordmark />
        </Link>
        <nav className="nav" aria-label="Main">
          <Link href="/#how" className="hide-sm">How it works</Link>
          <Link href="/#trust" className="hide-sm">Trust</Link>
          <Link href="/docs" aria-current={current === "docs" ? "page" : undefined}>Docs</Link>
          <Link href="/metrics" className="hide-sm" aria-current={current === "metrics" ? "page" : undefined}>Pool</Link>
          <Link href="/brand" className="hide-sm" aria-current={current === "brand" ? "page" : undefined}>Brand</Link>
          <Link href="/app" className="btn">Open app</Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="wrap">
        <div className="cols">
          <div>
            <Wordmark className="foot-mark" />
            <p style={{ maxWidth: "22rem", marginTop: 16 }}>
              A private payments vault on Sei. Testnet software, unaudited, provided as is.
            </p>
          </div>
          <div>
            <h2>Product</h2>
            <ul>
              <li><Link href="/app">Testnet app</Link></li>
              <li><Link href="/#how">How it works</Link></li>
              <li><Link href="/#trust">What you trust</Link></li>
              <li><Link href="/brand">Brand</Link></li>
              <li><Link href="/metrics">Pool counts</Link></li>
            </ul>
          </div>
          <div>
            <h2>Docs</h2>
            <ul>
              <li><Link href="/docs/threat-model">Threat model</Link></li>
              <li><Link href="/docs/spec">Protocol spec</Link></li>
              <li><Link href="/docs/sdk-quickstart">SDK</Link></li>
              <li><Link href="/docs/contracts">Contracts</Link></li>
            </ul>
          </div>
          <div>
            <h2>Record</h2>
            <ul>
              <li><a href={addr(CONTRACTS.pool)} rel="noreferrer">BatinPool on Seiscan</a></li>
              <li><Link href="/docs/licences">Licences</Link></li>
              <li><Link href="/docs/prior-art">Prior art</Link></li>
              <li><Link href="/docs/faq">FAQ</Link></li>
            </ul>
          </div>
        </div>
        <p className="fine">
          bātin (باطن): the hidden, inner side. zāhir (ظاهر): the outward side.<br />
          Contracts are verified on Sourcify. The repository is private during testnet; licence not yet chosen.
        </p>
      </div>
    </footer>
  );
}
