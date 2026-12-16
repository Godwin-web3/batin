import type { Metadata } from "next";
import { GuestRequestApp } from "@/components/app/WalletApp";

export const metadata: Metadata = {
  title: "Request payment — Batin",
  description: "Ask to be paid privately. No wallet needed first: one passkey tap, show the QR, get paid into your private balance. Testnet only.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <GuestRequestApp />;
}
