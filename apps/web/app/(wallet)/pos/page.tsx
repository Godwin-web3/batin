import type { Metadata } from "next";
import { PosApp } from "@/components/app/WalletApp";
export const metadata: Metadata = { title: "Till", robots: { index: false, follow: false } };
export default function Page(){ return <PosApp/>; }
