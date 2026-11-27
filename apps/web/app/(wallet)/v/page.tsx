import type { Metadata } from "next";
import { Viewer } from "@/components/app/Viewer";

export const metadata: Metadata = {
  title: "Read-only payments",
  description: "Check payments someone shared from their Batin wallet. Read-only: nothing here can move money.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <Viewer />;
}
