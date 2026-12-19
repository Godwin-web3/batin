import type { Viewport } from "next";
import localFont from "next/font/local";
import { Chrome } from "@/components/landing/Chrome";
import "./landing.css";

const alegreya = localFont({
  src: [{ path: "./fonts/alegreya-sans-400.woff2", weight: "400" }, { path: "./fonts/alegreya-sans-500.woff2", weight: "500" }],
  variable: "--font-alegreya", display: "swap", declarations: [{ prop: "size-adjust", value: "110%" }], adjustFontFallback: false,
});

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#b9cdd8" };

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`sf ${alegreya.variable}`}>
      <a href="#main" className="skip">Skip to content</a>
      <Chrome />
      {children}
    </div>
  );
}
