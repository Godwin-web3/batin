import type { Metadata } from "next";
import Link from "next/link";
import { TestnetStrip, SiteHeader, SiteFooter } from "@/components/SiteChrome";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

export default function NotFound() {
  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <TestnetStrip />
      <SiteHeader />
      <main id="main" className="wrap lost">
        <p className="label">Page not found</p>
        <h1>Nothing here.</h1>
        <p className="lede">The address may be old, or mistyped. If someone sent you a payment link, open the whole link they sent: it holds the money, so a cut-off link can&apos;t be claimed.</p>
        <p className="lost-acts">
          <Link href="/app" className="btn">Open the app</Link>
          <Link href="/" className="btn ghost">Go to the home page</Link>
          <Link href="/docs" className="btn ghost">Read the docs</Link>
        </p>
      </main>
      <SiteFooter />
    </>
  );
}
