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
  { name: "Paper", hex: "#F4F1EA", use: "Page ground", cr: null },
  { name: "Ink", hex: "#14130F", use: "Text, the mark", cr: "16.5" },
  { name: "Rubric", hex: "#A8361C", use: "The nuqta, one emphasis per view", cr: "5.8" },
  { name: "Stone", hex: "#6B665C", use: "Secondary text, labels", cr: "5.1" },
  { name: "Verdigris", hex: "#2E6B5E", use: "Done, approved", cr: "5.5" },
  { name: "Amber", hex: "#8A5A00", use: "Pending, caution", cr: "5.3" },
  { name: "Rule", hex: "#D6D0C3", use: "Hairlines only, never text", cr: "1.4" },
];
const DARK = [
  { name: "Night", hex: "#121110", use: "Page ground", cr: null },
  { name: "Bone", hex: "#ECE7DC", use: "Text, the mark", cr: "15.3" },
  { name: "Ember", hex: "#E06A48", use: "The nuqta, one emphasis per view", cr: "5.7" },
  { name: "Stone", hex: "#A39D90", use: "Secondary text, labels", cr: "7.0" },
  { name: "Verdigris", hex: "#6FB8A5", use: "Done, approved", cr: "8.2" },
  { name: "Amber", hex: "#E0A84A", use: "Pending, caution", cr: "8.9" },
  { name: "Rule", hex: "#34312B", use: "Hairlines only, never text", cr: "1.5" },
];

const APP: [string, string, string, string, string][] = [
  ["Vault", "#1C1915", "#F6F1E7", "15.6", "The balance and name cards: the side the chain can't see"],
  ["Surface", "#FBFAF6", "#16140F", "17.6", "Cards, sheets and lists on paper"],
  ["Verdigris wash", "#E0EFE8", "#23715D", "4.9", "Money in, a name that checks out"],
  ["Rubric wash", "#F6E5DC", "#A8361C", "5.3", "Warnings, one per view"],
];

const DOWNLOADS: [string, string, string][] = [
  ["Wordmark", "SVG", "/brand/batin-wordmark.svg"],
  ["Wordmark, on night", "SVG", "/brand/batin-wordmark-on-night.svg"],
  ["Wordmark, one colour (ink)", "SVG", "/brand/batin-wordmark-mono-ink.svg"],
  ["Wordmark", "PNG 2000", "/brand/batin-wordmark-2000.png"],
  ["Mark", "SVG", "/brand/batin-mark.svg"],
  ["Mark, on night", "SVG", "/brand/batin-mark-on-night.svg"],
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
          <div className="chip" style={{ background: s.hex, borderBottom: `1px solid var(--rule)`, display: "flex", alignItems: "flex-end", padding: 10, color: s.cr ? ground : (dark ? "#ECE7DC" : "#14130F"), fontFamily: "var(--mono)", fontSize: 12 }}>
            {s.cr && Number(s.cr) < 3 ? <span style={{ background: ground, color: dark ? "#ECE7DC" : "#14130F", padding: "2px 6px" }}>{s.cr}:1 · lines only</span> : s.cr ? <span style={{ background: ground, color: s.hex, padding: "2px 6px" }}>Aa {s.cr}:1</span> : <span style={{ color: dark ? "#A39D90" : "#6B665C" }}>ground</span>}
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
            <div className="plate paper" style={{ color: "#14130F" }}><Wordmark className="brand-wm" /></div>
            <div className="plate night" style={{ color: "#ECE7DC", ["--rubric" as any]: "#E06A48" }}><Wordmark className="brand-wm" /></div>
            <div className="plate paper" style={{ color: "#14130F" }}><Mark className="brand-mk" title="Batin mark" /></div>
            <div className="plate night" style={{ color: "#ECE7DC", ["--rubric" as any]: "#E06A48" }}><Mark className="brand-mk" title="Batin mark on night" /></div>
          </div>
          <div className="three" style={{ marginTop: 32 }}>
            <div><h3>Wordmark</h3><p>Lowercase <em>batin</em> drawn from Newsreader Medium outlines. The dot of the <em>i</em> is taken off the top and set below the baseline as a rhombus: the inner side, out of sight of the surface.</p></div>
            <div><h3>Mark</h3><p>The bowl of <span lang="ar" style={{ fontFamily: "var(--arabic)" }}>ب</span>, bā&rsquo;, the first letter of bāṭin, with its single dot beneath. The stroke is the line of the surface. The dot is the only colour.</p></div>
            <div><h3>The nuqta</h3><p>The rhombus is the brand&rsquo;s only ornament. It appears in the marks, as the bullet in lists, and at the end of hairline rules. Nowhere else.</p></div>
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
          <p style={{ maxWidth: "38rem" }}>Two grounds, one accent. Rubric is the ink medieval scribes kept for what mattered; it marks the nuqta and at most one other thing per view. Every text colour meets WCAG AA (4.5:1) on its ground; the ratio is printed on each chip.</p>
          <h3 style={{ marginTop: 24 }}>Paper (light)</h3>
          <div style={{ background: "#F4F1EA", padding: 16, border: "1px solid var(--rule)" }}><Swatches set={LIGHT} /></div>
          <h3 style={{ marginTop: 32 }}>Night (dark)</h3>
          <div style={{ background: "#121110", padding: 16, ["--rule" as any]: "#34312B", ["--stone" as any]: "#A39D90" }}><div style={{ color: "#ECE7DC" }}><Swatches set={DARK} dark /></div></div>
          <h3 style={{ marginTop: 32 }}>In the app</h3>
          <p style={{ maxWidth: "38rem" }}>The wallet adds a few surfaces to the same palette. Corners round only where a thumb presses: 10 px on fields, 14 px on buttons and rows, 22 px on cards. The marks stay square.</p>
          <div className="swatches">
            {APP.map(([name, bg, fg, cr, use]) => (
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
          <p style={{ maxWidth: "38rem" }}>Three families, all under the SIL Open Font License and self-hosted. No other faces.</p>
          <div className="type-spec">
            <div><b>Newsreader</b><p className="label" style={{ marginTop: 4 }}>Display · 400, 500</p></div>
            <div><p style={{ fontFamily: "var(--serif)", fontSize: "var(--step-4)", lineHeight: 1.05, margin: 0 }}>Money with an inner side.</p><p style={{ color: "var(--stone)", marginTop: 8 }}>Headlines and amounts. Tight leading, sentence case, no letterspacing.</p></div>
          </div>
          <div className="type-spec">
            <div><b>IBM Plex Sans</b><p className="label" style={{ marginTop: 4 }}>Text · 400, 500, 600</p></div>
            <div><p style={{ fontSize: "var(--step-1)", margin: 0, maxWidth: "34rem" }}>A deposit waits until it is approved. If it never is, only you can take it back.</p><p style={{ color: "var(--stone)", marginTop: 8 }}>Body, interface and buttons. 17 px base on phones.</p></div>
          </div>
          <div className="type-spec">
            <div><b>IBM Plex Mono</b><p className="label" style={{ marginTop: 4 }}>Data · 400, 500</p></div>
            <div><p style={{ fontFamily: "var(--mono)", margin: 0, wordBreak: "break-all" }}>0xc0a0d2E64cB30aFD4128748A34C767fd5CF1598D</p><p style={{ color: "var(--stone)", marginTop: 8 }}>Addresses, hashes, labels in capitals with 0.09em tracking.</p></div>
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
            <li>Recolour the nuqta in anything but Rubric (light) or Ember (dark), except in one-colour versions.</li>
            <li>Put the marks on photographs, gradients or translucent panels.</li>
            <li>Stretch, outline, shadow or animate the marks.</li>
            <li>Put the dot back on the <em>i</em>.</li>
            <li>Use the rhombus as a decorative pattern or background.</li>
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
