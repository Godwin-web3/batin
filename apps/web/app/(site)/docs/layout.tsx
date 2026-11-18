import { SiteHeader } from "@/components/SiteChrome";
import { DocsNav } from "@/components/docs/DocsNav";
import { navGroups } from "@/lib/docs";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SiteHeader current="docs" />
      <main id="main" className="wrap docs">
        <DocsNav groups={navGroups()} />
        {children}
      </main>
    </>
  );
}
