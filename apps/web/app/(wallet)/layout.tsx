import "./app.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: "App",
  robots: { index: false, follow: false },
  openGraph: { images: [{ url: "/og/og-app.png", width: 1200, height: 630 }] },
};

// the browser bar matches the app's sky ground by day and its oxblood at night
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#e6eef1" },
    { media: "(prefers-color-scheme: dark)", color: "#130607" },
  ],
};

export default function WalletLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* hide the static welcome for a returning wallet before first paint (no flash of "Start") */}
      <script dangerouslySetInnerHTML={{ __html: "try{localStorage.getItem('batin.v1.vault')&&document.documentElement.classList.add('has-vault')}catch(e){}" }} />
      {children}
    </>
  );
}
