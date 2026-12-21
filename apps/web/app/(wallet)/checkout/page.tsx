import type { Metadata } from "next";
import { CheckoutApp } from "@/components/app/WalletApp";
export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };
export default function Page(){ return <CheckoutApp/>; }
