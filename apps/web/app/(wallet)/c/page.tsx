import type { Metadata } from "next";
import { ClaimEntry } from "@/components/app/ClaimEntry";
export const metadata: Metadata = {
  title: "A private payment for you",
  description: "Open this link on your device to claim a private payment on Batin (Sei testnet).",
  openGraph: { title: "A private payment for you", description: "Open it on your device to claim. Testnet funds only.", images: [{ url: "/og/og-claim.png", width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image", images: ["/og/og-claim.png"] },
  robots: { index: false, follow: false },
};
export default function Page() { return <ClaimEntry />; }
