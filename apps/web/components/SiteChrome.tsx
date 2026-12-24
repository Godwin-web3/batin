import Link from "next/link";
import { Wordmark } from "./Brand";
import { CONTRACTS, addr } from "@/lib/config";
import { SiteMenu } from "./SiteMenu";
import { NAV, NPM_URL } from "./nav-links";

export function TestnetStrip() {
  return (
    <div className="strip" role="note">
      <div className="wrap">
        <span><span className="nq r" aria-hidden="true" />&nbsp; Testnet only<span className="hide-sm"> — Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood</span>.</span>
        <span>Test funds only.</span>
      </div>
    </div>
  );
}

export function SiteHeader({ current }: { current?: "home" | "docs" | "brand" | "metrics" | "status" | "security" }) {
  return (
    <header className="site-head">
      <div className="wrap">
        <Link href="/" className="brandlink" aria-label="Batin home">
          <Wordmark />
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map((l) => (
            <Link key={l.href} href={l.href} className="nav-l" aria-current={current === l.key ? "page" : undefined}>{l.label}</Link>
          ))}
        </nav>
        <div className="head-end">
          <span className="net-pill" title="Seven testnets: Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood.">Testnet</span>
          <Link href="/app" className="btn sm">Open app</Link>
          <SiteMenu />
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="wrap">
        <div className="cols">
          <div className="foot-brand">
            <Wordmark className="foot-mark" />
            <p>Send normal. Receive private. Claim anywhere. Private stablecoin payments on Sei, Base, Stellar, Elysium, BNB, Celo and Robinhood testnets, with payroll, point of sale and checkout for businesses.</p>
            <p className="foot-warn"><span className="nq r" aria-hidden="true" />&nbsp; Testnet only. Use test funds only. Elysium and BNB use USDC; Robinhood uses USDG, a test token.</p>
          </div>
          <div>
            <h2>Product</h2>
            <ul>
              <li><Link href="/app">Open the app</Link></li>
              <li><Link href="/#how">How it works</Link></li>
              <li><Link href="/#security">Security</Link></li>
              <li><Link href="/metrics">Pool metrics</Link></li>
              <li><Link href="/docs/checkout">Payroll, POS &amp; checkout</Link></li>
            </ul>
          </div>
          <div>
            <h2>Developers</h2>
            <ul>
              <li><Link href="/docs/sdk-quickstart">SDK quickstart</Link></li>
              <li><Link href="/docs/sdk-reference">SDK reference</Link></li>
              <li><a href={NPM_URL} rel="noreferrer">batin-sdk on npm</a></li>
              <li><Link href="/docs/relayer-api">Relayer API</Link></li>
              <li><Link href="/docs/contracts">Contracts</Link></li>
            </ul>
          </div>
          <div>
            <h2>Trust</h2>
            <ul>
              <li><Link href="/status">Status</Link></li>
              <li><Link href="/security">Security &amp; audits</Link></li>
              <li><Link href="/docs/threat-model">Threat model</Link></li>
              <li><Link href="/docs/privacy-limits">Privacy limits</Link></li>
              <li><Link href="/docs/spec">Protocol spec</Link></li>
              <li><a href={addr(CONTRACTS.pool)} rel="noreferrer">Sei pool contract</a></li>
              <li><Link href="/docs/licences">Licences</Link></li>
            </ul>
          </div>
        </div>
        <div className="fine">
          <p>The SDK is Apache-2.0. Contracts are verified on Sourcify. Source: <a href="https://github.com/Godwin-web3/batin">Godwin-web3/batin</a>.</p>
          <p>bātin (باطن): the hidden, inner side. zāhir (ظاهر): the outward side.</p>
        </div>
      </div>
    </footer>
  );
}
