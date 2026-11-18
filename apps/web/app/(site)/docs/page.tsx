import type { Metadata } from "next";
import { getDoc } from "@/lib/docs";
import { DocPage } from "@/components/docs/DocPage";

export const metadata: Metadata = {
  title: "Docs",
  description: "How Batin works, what it hides, what you trust, and how to build on it.",
  openGraph: { images: ["/og/og-docs.png"] },
};
export default function DocsIndex() {
  return <DocPage doc={getDoc("index")!} />;
}
