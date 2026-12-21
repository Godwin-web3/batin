"use client";
import Link from "next/link";

/** Any page that throws lands here. Money is never touched by a page error, so say that first. */
export default function PageError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="wrap lost">
      <p className="label">Something went wrong</p>
      <h1>This page stopped.</h1>
      <p className="lede">Nothing moved. A page error can&apos;t touch your balance, which only changes when you confirm a payment. Try again, or open the app.</p>
      <p className="lost-acts">
        <button type="button" className="btn" onClick={reset}>Try again</button>
        <Link href="/app" className="btn ghost">Open the app</Link>
        <Link href="/" className="btn ghost">Home</Link>
      </p>
    </main>
  );
}
