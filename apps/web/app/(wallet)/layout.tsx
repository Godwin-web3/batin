import "./app.css";
import type { Metadata } from "next";
import { Geist } from "next/font/google";

const appFont = Geist({ subsets: ["latin"], variable: "--font-app" });

export const metadata: Metadata = {
  title: "App",
  robots: { index: false, follow: false },
  openGraph: { images: [{ url: "/og/og-app.png", width: 1200, height: 630 }] },
};

export default function WalletLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* hide the static welcome for a returning wallet before first paint (no flash of "Start") */}
      <script dangerouslySetInnerHTML={{ __html: "try{localStorage.getItem('batin.v1.vault')&&document.documentElement.classList.add('has-vault')}catch(e){}" }} />
      <div className={appFont.variable} style={{ display: "contents" }}>{children}</div>
    </>
  );
}
