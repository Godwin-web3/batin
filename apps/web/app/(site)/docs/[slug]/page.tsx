import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { allDocs, getDoc } from "@/lib/docs";
import { DocPage } from "@/components/docs/DocPage";

export const dynamicParams = false;
export function generateStaticParams() {
  return allDocs().filter((d) => d.slug !== "index").map((d) => ({ slug: d.slug }));
}
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = getDoc((await params).slug);
  if (!d) return {};
  return { title: d.title, description: d.description, openGraph: { title: `${d.title} · Batin docs`, description: d.description, images: ["/og/og-docs.png"] } };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const d = getDoc((await params).slug);
  if (!d) notFound();
  return <DocPage doc={d} />;
}
