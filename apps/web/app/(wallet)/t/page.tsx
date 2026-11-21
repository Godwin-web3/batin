import type { Metadata } from "next";
import { TagEntry } from "@/components/app/TagEntry";

export const metadata: Metadata = {
  title: "A Batin tag",
  description: "A short name signed for one Batin address. Testnet only.",
  robots: { index: false, follow: false },
};

export default function Page() { return <TagEntry />; }
