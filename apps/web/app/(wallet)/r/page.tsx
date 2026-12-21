import type { Metadata } from "next";
import { RequestEntry } from "@/components/app/RequestEntry";

export const metadata: Metadata = {
  title: "Pay a private request",
  description: "Open this link on your phone to pay a Batin request. Testnet funds only.",
  openGraph: {
    title: "A private payment request",
    description: "Open it on your device to pay. The link holds no money. Testnet funds only.",
    images: [{ url: "/og/og-app.png", width: 1200, height: 630 }],
  },
  twitter: { card: "summary_large_image", images: ["/og/og-app.png"] },
  robots: { index: false, follow: false },
};

export default function Page() {
  return <RequestEntry />;
}
