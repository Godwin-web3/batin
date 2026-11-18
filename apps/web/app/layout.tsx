import type { Metadata, Viewport } from "next";
import "./globals.css";

const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://batin.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(base),
  title: { default: "Batin: private payments on Sei (testnet)", template: "%s · Batin" },
  description: "Batin is a private payments vault on Sei. Hold SEI and USDC in a shielded pool and pay anyone with an address or a link. Testnet only, unaudited.",
  applicationName: "Batin",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/favicon.svg", type: "image/svg+xml" }, { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: { type: "website", siteName: "Batin", images: [{ url: "/og/og-default.png", width: 1200, height: 630, alt: "Batin: money with an inner side." }] },
  twitter: { card: "summary_large_image", images: ["/og/og-default.png"] },
  appleWebApp: { capable: true, title: "Batin", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false, address: false, email: false },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F4F1EA" },
    { media: "(prefers-color-scheme: dark)", color: "#121110" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/fonts/newsreader-400.woff2" as="font" type="font/woff2" crossOrigin="" />
        <link rel="preload" href="/fonts/plex-sans-400.woff2" as="font" type="font/woff2" crossOrigin="" />
      </head>
      <body>{children}</body>
    </html>
  );
}
