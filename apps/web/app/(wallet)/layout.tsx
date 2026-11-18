import "./app.css";
import type { Metadata } from "next";
import { WalletProvider } from "@/components/app/WalletProvider";

export const metadata: Metadata = {
  title: "App",
  robots: { index: false, follow: false },
  openGraph: { images: [{ url: "/og/og-app.png", width: 1200, height: 630 }] },
};

export default function WalletLayout({ children }: { children: React.ReactNode }) {
  return <WalletProvider>{children}</WalletProvider>;
}
