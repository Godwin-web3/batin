import { TestnetStrip, SiteFooter } from "@/components/SiteChrome";
export default function SiteLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <TestnetStrip />
      {children}
      <SiteFooter />
    </>
  );
}
