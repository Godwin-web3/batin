import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteChrome";
import { Wordmark, Mark } from "@/components/Brand";
import paths from "@/lib/brand-paths.json";
import { IconIn, IconOut, IconSend, IconReceive, IconLink, IconShare, IconLock, IconSync, IconConceal, IconList, IconTeam, IconShield, IconUndo, IconMerge, IconCheck, IconWarn } from "@/components/app/icons";

export const metadata: Metadata = {
  title: "Brand",
  description: "The Batin name, mark, colours, type, voice and assets.",
  openGraph: { images: ["/og/og-brand.png"] },
};

const LIGHT = [
  { name: "Sky", hex: "#DFE9EC", use: "Page ground, above the line", cr: null },
  { name: "Ink", hex: "#241113", use: "Text, the mark", cr: "14.6" },
  { name: "Ink 2", hex: "#574144", use: "Secondary text, labels", cr: "7.6" },
  { name: "Rubric", hex: "#A8361C", use: "The nuqta, one emphasis per view", cr: "5.3" },
  { name: "Verdigris", hex: "#2E6B5E", use: "Done, approved", cr: "5.0" },
  { name: "Amber", hex: "#8A5A00", use: "Pending, caution", cr: "4.8" },
  { name: "Rule", hex: "#B4C6CE", use: "Hairlines only, never text", cr: "1.4" },
];
const DARK = [
  { name: "Oxblood", hex: "#3A171A", use: "Page ground, below the line", cr: null },
  { name: "Lit", hex: "#F5E6E2", use: "Text, the mark", cr: "13.1" },
  { name: "Lit 2", hex: "#C3A19D", use: "Secondary text, labels", cr: "6.8" },
  { name: "Coral", hex: "#F0835F", use: "The nuqta, one emphasis per view", cr: "6.2" },
  { name: "Verdigris", hex: "#6FB8A5", use: "Done, approved", cr: "6.9" },
  { name: "Amber", hex: "#E0A84A", use: "Pending, caution", cr: "7.5" },
  { name: "Seal", hex: "#5A2A2C", use: "Hairlines and pressed states, never text", cr: "1.4" },
];

const SURFACES: [string, string, string, string, string][] = [
  ["Sky, deep", "#B9CDD8", "#241113", "11.0", "The top of the sky gradient, where the page begins"],
  ["Slip", "#F7FBFC", "#241113", "17.3", "Receipts, payslips, the link card: anything that hangs from the line"],
  ["Oxblood, deep", "#130607", "#F5E6E2", "16.4", "The bottom of the oxblood gradient"],
  ["Lit wash", "#F5E6E2", "#A8361C", "5.4", "Warnings, one per view"],
];

const DOWNLOADS: [string, string, string][] = [
  ["Wordmark", "SVG", "/brand/batin-wordmark.svg"],
  ["Wordmark, on oxblood", "SVG", "/brand/batin-wordmark-on-night.svg"],
  ["Wordmark, one colour (ink)", "SVG", "/brand/batin-wordmark-mono-ink.svg"],
  ["Wordmark", "PNG 2000", "/brand/batin-wordmark-2000.png"],
  ["Mark", "SVG", "/brand/batin-mark.svg"],
  ["Mark, on oxblood", "SVG", "/brand/batin-mark-on-night.svg"],
  ["Mark, one colour (ink)", "SVG", "/brand/batin-mark-mono-ink.svg"],
  ["Mark", "PNG 1024", "/brand/batin-mark-1024.png"],
  ["Lockup", "SVG", "/brand/batin-lockup.svg"],
  ["Lockup", "PNG 2400", "/brand/batin-lockup-2400.png"],
  ["App icon", "SVG", "/brand/batin-app-icon.svg"],
  ["App icon, maskable", "SVG", "/brand/batin-app-icon-maskable.svg"],
  ["Favicon (small sizes)", "SVG", "/brand/batin-favicon.svg"],
  ["Social card", "PNG 1200×630", "/og/og-default.png"],
];

function ClearSpace() {
  const [x, y, w, h] = paths.wordmark.viewBox.split(" ").map(Number);
  const n = 58.8; // nuqta width in wordmark units
  const vb = `${x - n * 1.6} ${y - n * 1.4} ${w + n * 3.2} ${h + n * 2.8}`;
  const dash = { fill: "none", stroke: "var(--stone)", strokeWidth: 1.5, strokeDasharray: "6 6" } as const;
  const tick = (cx: number, cy: number) => <path d={`M${cx} ${cy - 9}L${cx + 8} ${cy}L${cx} ${cy + 9}L${cx - 8} ${cy}Z`} fill="var(--rubric)" />;
  return (
    <svg viewBox={vb} role="img" aria-label="Clear space: one nuqta width on every side of the wordmark" style={{ width: "100%", maxWidth: 560, height: "auto" }}>
      <rect x={x - n} y={y - n} width={w + 2 * n} height={h + 2 * n} {...dash} />
      <rect x={x} y={y} width={w} height={h} fill="none" stroke="var(--rule-strong)" strokeWidth={1} />
      <path d={paths.wordmark.letters} fill="currentColor" />
      <path d={paths.wordmark.nuqta} fill="var(--rubric)" />
      <g fontFamily="var(--mono)" fontSize="22" fill="var(--stone)">
        <line x1={x - n} y1={y + h / 2} x2={x} y2={y + h / 2} stroke="var(--stone)" strokeWidth={1.5} />
        <text x={x - n / 2} y={y + h / 2 - 14} textAnchor="middle">n</text>
        <line x1={x + w} y1={y + h / 2} x2={x + w + n} y2={y + h / 2} stroke="var(--stone)" strokeWidth={1.5} />
        <text x={x + w + n / 2} y={y + h / 2 - 14} textAnchor="middle">n</text>
        <line x1={x + w / 2} y1={y - n} x2={x + w / 2} y2={y} stroke="var(--stone)" strokeWidth={1.5} />
        <text x={x + w / 2 + 14} y={y - n / 2 + 8}>n</text>
      </g>
      {tick(x - n * 1.25, y + h + n * 0.7)}
      <text x={x - n * 1.25 + 18} y={y + h + n * 0.7 + 8} fontFamily="var(--mono)" fontSize="22" fill="var(--stone)">n = width of the nuqta</text>
    </svg>
  );
}

function Swatches({ set, dark }: { set: typeof LIGHT; dark?: boolean }) {
  const ground = set[0].hex;
  return (
    <div className="swatches">
      {set.map((s) => (
        <div className="swatch" key={s.name + s.hex}>
          <div className="chip" style={{ background: s.hex, borderBottom: `1px solid var(--rule)`, display: "flex", alignItems: "flex-end", padding: 10, color: s.cr ? ground : (dark ? "#F5E6E2" : "#241113"), fontFamily: "var(--mono)", fontSize: 12 }}>
            {s.cr && Number(s.cr) < 3 ? <span style={{ background: ground, color: dark ? "#F5E6E2" : "#241113", padding: "2px 6px" }}>{s.cr}:1 · lines only</span> : s.cr ? <span style={{ background: ground, color: s.hex, padding: "2px 6px" }}>Aa {s.cr}:1</span> : <span style={{ color: dark ? "#C3A19D" : "#574144" }}>ground</span>}
          </div>
          <div className="meta"><b>{s.name}</b>{s.hex}<br /><span style={{ color: "var(--stone)" }}>{s.use}</span></div>
        </div>
      ))}
    </div>
  );
}

export default function BrandPage() {
  const icons = [IconIn, IconOut, IconSend, IconReceive, IconLink, IconShare, IconLock, IconSync, IconConceal, IconList, IconTeam, IconShield, IconUndo, IconMerge, IconCheck, IconWarn];
  return (
    <>
      <SiteHeader current="brand" />
      <main id="main" className="wrap brand">
        <section className="section" style={{ paddingTop: 48 }}>
          <p className="label">Brand</p>
          <h1 style={{ fontSize: "var(--step-5)", maxWidth: "14ch", margin: "12px 0 24px" }}>The surface, and what&rsquo;s under it.</h1>
          <p className="lede" style={{ maxWidth: "38rem" }}>
            Bāṭin (باطن) is Arabic for the hidden, inner side of a thing. Its opposite is ẓāhir, the outward surface.
            The identity is built from that one pair: a line for the surface, a dot for what lies beneath.
          </p>
        </section>

        <section className="section">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>The marks</h2>
          <div className="plates" style={{ marginTop: 24 }}>
            <div className="plate paper" style={{ color: "#241113", ["--rubric" as any]: "#A8361C" }}><Wordmark className="brand-wm" /></div>
            <div className="plate night" style={{ color: "#F5E6E2", ["--rubric" as any]: "#F0835F" }}><Wordmark className="brand-wm" /></div>
            <div className="plate paper" style={{ color: "#241113", ["--rubric" as any]: "#A8361C" }}><Mark className="brand-mk" title="Batin mark" /></div>
            <div className="plate night" style={{ color: "#F5E6E2", ["--rubric" as any]: "#F0835F" }}><Mark className="brand-mk" title="Batin mark on oxblood" /></div>
          </div>
          <div className="three" style={{ marginTop: 32 }}>
            <div><h3>Wordmark</h3><p>Lowercase <em>batin</em> drawn from Newsreader Medium outlines. The dot of the <em>i</em> is taken off the top and set below the baseline as a rhombus: the inner side, out of sight of the surface.</p></div>
            <div><h3>Mark</h3><p>The bowl of <span lang="ar" style={{ fontFamily: "var(--arabic)" }}>ب</span>, bā&rsquo;, the first letter of bāṭin, with its single dot beneath. The stroke is the line of the surface. The dot is the only colour.</p></div>
            <div><h3>The nuqta</h3><p>The rhombus stands for money out of sight. It sits in the marks, anchors each section, bullets lists, and becomes the cut gem when money drops below the line.</p></div>
          </div>
        </section>

        <section className="section">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>Clear space and size</h2>
          <div className="plate" style={{ marginTop: 24, color: "var(--ink)" }}><ClearSpace /></div>
          <table className="plain" style={{ marginTop: 24 }}>
            <thead><tr><th>Asset</th><th>Clear space</th><th>Minimum size</th></tr></thead>
            <tbody>
              <tr><td>Wordmark</td><td>1 n on every side</td><td>64 px wide on screen; 18 mm in print</td></tr>
              <tr><td>Mark</td><td>1 n on every side</td><td>24 px. Below 24 px use the favicon drawing, which has a heavier stroke.</td></tr>
              <tr><td>App icon</td><td>Built in (mark sits in the inner 66%)</td><td>Supplied at 180, 192 and 512 px; maskable variant for Android</td></tr>
            </tbody>
          </table>
        </section>

        <section className="section">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>Colour</h2>
          <p style={{ maxWidth: "38rem" }}>Two grounds split by one line. Sky is the surface: what the chain shows. Oxblood is underneath: what only you see. Each ground has one accent for the nuqta, Rubric above and Coral below, and at most one other use per view. Every text colour meets WCAG AA (4.5:1) on its ground; the ratio is printed on each chip.</p>
          <h3 style={{ marginTop: 24 }}>Sky (above the line)</h3>
          <div style={{ background: "#DFE9EC", padding: 16, border: "1px solid var(--rule)", ["--rule" as any]: "#B4C6CE", ["--stone" as any]: "#574144" }}><div style={{ color: "#241113" }}><Swatches set={LIGHT} /></div></div>
          <h3 style={{ marginTop: 32 }}>Oxblood (below the line)</h3>
          <div style={{ background: "#3A171A", padding: 16, ["--rule" as any]: "#5A2A2C", ["--stone" as any]: "#C3A19D" }}><div style={{ color: "#F5E6E2" }}><Swatches set={DARK} dark /></div></div>
          <h3 style={{ marginTop: 32 }}>Surfaces</h3>
          <p style={{ maxWidth: "38rem" }}>Each ground runs as a gradient from its lighter tone to its deeper one. Slips are the paper things that hang from the line: their bottom edge comes to a point, and so do primary buttons. Corners round only where a thumb presses in the app.</p>
          <div className="swatches">
            {SURFACES.map(([name, bg, fg, cr, use]) => (
              <div className="swatch" key={name}>
                <div className="chip" style={{ background: bg, borderRadius: 14, border: "1px solid var(--rule)", display: "flex", alignItems: "flex-end", padding: 10, fontFamily: "var(--mono)", fontSize: 12, color: fg }}>Aa {cr}:1</div>
                <div className="meta"><b>{name}</b>{bg}<br /><span style={{ color: "var(--stone)" }}>{use}</span></div>
              </div>
            ))}
          </div>
          <h3 style={{ marginTop: 32 }}>Hidden data</h3>
          <p style={{ maxWidth: "38rem" }}>Anything the chain can&rsquo;t see is drawn on a 135° hatch at 7 px pitch, in the current text colour at low opacity. It is a texture, not a decoration: use it only where information is actually hidden.</p>
          <div className="hatch" style={{ height: 72, border: "1px solid var(--rule)", marginTop: 12, display: "grid", placeItems: "center", fontFamily: "var(--mono)", fontSize: 13, color: "var(--stone)" }}><span style={{ background: "var(--paper)", padding: "2px 8px" }}>amount · asset · recipient</span></div>
        </section>

        <section className="section">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>Type</h2>
          <p style={{ maxWidth: "38rem" }}>One family for everything you read, plus a mono for data and an Arabic face for the name. All under the SIL Open Font License and self-hosted. No other faces.</p>
          <div className="type-spec">
            <div><b>Alegreya Sans</b><p className="label" style={{ marginTop: 4 }}>Display and text · 400, 500</p></div>
            <div><p style={{ fontFamily: "var(--sans)", fontSize: "var(--step-4)", lineHeight: 1.02, letterSpacing: "-0.035em", margin: 0 }}>Paid in the open. Kept out of sight.</p><p style={{ fontSize: "var(--step-1)", margin: "16px 0 0", maxWidth: "34rem" }}>A deposit waits until it is approved. If it never is, only you can take it back.</p><p style={{ color: "var(--stone)", marginTop: 8 }}>Headlines at 400 with tight negative tracking, sentence case. Body, interface and buttons at 17 px on phones; 500 for labels and buttons.</p></div>
          </div>
          <div className="type-spec">
            <div><b>IBM Plex Mono</b><p className="label" style={{ marginTop: 4 }}>Data · 400, 500</p></div>
            <div><p style={{ fontFamily: "var(--mono)", margin: 0, wordBreak: "break-all" }}>0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D</p><p style={{ color: "var(--stone)", marginTop: 8 }}>Addresses, hashes and code. Never for prose.</p></div>
          </div>
          <div className="type-spec">
            <div><b>IBM Plex Sans Arabic</b><p className="label" style={{ marginTop: 4 }}>The name · 400</p></div>
            <div><p lang="ar" dir="rtl" style={{ fontFamily: "var(--arabic)", fontSize: "var(--step-4)", margin: 0, textAlign: "left" }}>باطن</p><p style={{ color: "var(--stone)", marginTop: 8 }}>Used only for the name itself, never as decoration.</p></div>
          </div>
        </section>

        <section className="section">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>Voice</h2>
          <p style={{ maxWidth: "38rem" }}>Say what is hidden, what is public, and what you have to trust. Plain words, short sentences, numbers when we have them. If something isn&rsquo;t done, say so.</p>
          <div className="do-dont" style={{ marginTop: 24 }}>
            <div>
              <p className="label">Write</p>
              <ul className="ticks">
                <li>&ldquo;Deposits and withdrawals are public.&rdquo;</li>
                <li>&ldquo;Not audited. Test funds only.&rdquo;</li>
                <li>&ldquo;Whoever opens this link gets the money.&rdquo;</li>
                <li>&ldquo;The relayer sees your IP address.&rdquo;</li>
              </ul>
            </div>
            <div className="dont">
              <p className="label">Don&rsquo;t write</p>
              <ul className="ticks">
                <li>&ldquo;Fully anonymous, untraceable payments.&rdquo;</li>
                <li>&ldquo;Bank-grade, military-grade security.&rdquo;</li>
                <li>&ldquo;Revolutionizing privacy on Sei.&rdquo;</li>
                <li>Exclamation marks, emoji, &ldquo;seamless&rdquo;, &ldquo;effortless&rdquo;.</li>
              </ul>
            </div>
          </div>
          <table className="plain" style={{ marginTop: 32 }}>
            <thead><tr><th>Moment</th><th>Tone</th><th>Example</th></tr></thead>
            <tbody>
              <tr><td>Onboarding</td><td>Calm, explicit about responsibility</td><td>&ldquo;Batin can&rsquo;t reset this passphrase.&rdquo;</td></tr>
              <tr><td>Waiting</td><td>Precise about what&rsquo;s happening</td><td>&ldquo;Proving on this device. 2 of 5.&rdquo;</td></tr>
              <tr><td>Errors</td><td>What happened, then what to do</td><td>&ldquo;Someone claimed this link first. Nothing was taken from you.&rdquo;</td></tr>
              <tr><td>Risk</td><td>Direct, never alarmist</td><td>&ldquo;Withdrawing to your funding account links the two.&rdquo;</td></tr>
            </tbody>
          </table>
        </section>

        <section className="section">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>Icons</h2>
          <p style={{ maxWidth: "38rem" }}>24 px grid, 1.5 px stroke, square caps and mitred joins, no fills except the rhombus. Arrows are straight; nothing is rounded for friendliness.</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 24, marginTop: 24, color: "var(--ink)" }}>
            {icons.map((I, i) => <div key={i} style={{ width: 56, height: 56, border: "1px solid var(--rule)", display: "grid", placeItems: "center" }}><I width={24} height={24} /></div>)}
          </div>
        </section>

        <section className="section">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>Don&rsquo;t</h2>
          <ul className="ticks" style={{ maxWidth: "38rem" }}>
            <li>Recolour the nuqta in anything but Rubric (on sky) or Coral (on oxblood), except in one-colour versions.</li>
            <li>Put the marks on photographs or translucent panels. The two brand gradients are the only gradients they sit on.</li>
            <li>Stretch, outline, shadow or animate the marks.</li>
            <li>Put the dot back on the <em>i</em>.</li>
            <li>Repeat the rhombus as a pattern or background.</li>
            <li>Use purple, neon, or crypto-genre gradients anywhere.</li>
          </ul>
        </section>

        <section className="section" id="downloads">
          <div className="line" />
          <h2 style={{ marginTop: 32 }}>Downloads</h2>
          <p style={{ maxWidth: "38rem" }}>Everything here is generated by <code>apps/web/scripts/brand.mjs</code> from the font outlines and fixed geometry, and kept in <code>/brand</code> in the repository.</p>
          <p><a className="btn" href="/brand/batin-brand-kit.zip" download>Download the kit (.zip)</a></p>
          <table className="plain" style={{ marginTop: 16 }}>
            <thead><tr><th>Asset</th><th>Format</th><th>File</th></tr></thead>
            <tbody>
              {DOWNLOADS.map(([n, f, h]) => <tr key={h}><td>{n}</td><td>{f}</td><td><a href={h} download>Download</a></td></tr>)}
            </tbody>
          </table>
          <p style={{ marginTop: 24, color: "var(--stone)" }}>The name and marks identify this project. Fonts are licensed separately under the OFL; see <Link href="/docs/licences">Licences</Link>.</p>
        </section>
      </main>
    </>
  );
}
