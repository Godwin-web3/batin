import "server-only";
import fs from "node:fs";
import path from "node:path";
import { Marked, type Tokens } from "marked";

export interface DocMeta { slug: string; title: string; group: string; order: number; description: string; source?: string }
export interface Heading { id: string; text: string; depth: number }
export interface Doc extends DocMeta { html: string; headings: Heading[]; plain: string }

export const GROUPS = ["Start", "Concepts", "Security", "Protocol", "Build", "Reference"] as const;

const APP_ROOT = process.cwd();
const DOCS_DIR = path.join(/*turbopackIgnore: true*/ APP_ROOT, "content/docs");
const REPO_ROOT = path.resolve(/*turbopackIgnore: true*/ APP_ROOT, "../..");

function parseFront(raw: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: raw.slice(m[0].length) };
}

/** Section-numbered headings ("7.2 Pending …") get short stable ids ("s7-2"); others a plain slug. */
export function slugify(text: string): string {
  const plain = text.replace(/<[^>]+>/g, "").replace(/`/g, "").trim();
  const num = /^(\d+(?:\.\d+)*)\.?\s/.exec(plain);
  if (num) return "s" + num[1].replace(/\./g, "-");
  return plain.toLowerCase().replace(/&[a-z]+;/g, "").replace(/[^a-z0-9\s-]/g, "").trim().replace(/\s+/g, "-").replace(/-+/g, "-");
}

function render(body: string): { html: string; headings: Heading[] } {
  const headings: Heading[] = [];
  const used = new Map<string, number>();
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      heading(this: any, t: Tokens.Heading) {
        const inner = this.parser.parseInline(t.tokens);
        let id = slugify(t.text);
        const n = used.get(id) ?? 0;
        used.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        if (t.depth >= 2 && t.depth <= 3) headings.push({ id, text: inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"'), depth: t.depth });
        return `<h${t.depth} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${t.depth}>\n`;
      },
      link(this: any, t: Tokens.Link) {
        const inner = this.parser.parseInline(t.tokens);
        const ext = /^https?:\/\//.test(t.href);
        return `<a href="${t.href}"${ext ? ' rel="noopener noreferrer" target="_blank"' : ""}>${inner}</a>`;
      },
    },
  });
  const html = marked.parse(body, { async: false }) as string;
  return { html, headings };
}

function toPlain(md: string) {
  return md.replace(/```[\s\S]*?```/g, " ").replace(/<[^>]+>/g, " ").replace(/[#>*`|_\[\]()-]+/g, " ").replace(/\s+/g, " ").trim();
}

let cache: Doc[] | null = null;
export function allDocs(): Doc[] {
  if (cache && process.env.NODE_ENV === "production") return cache;
  const files = fs.readdirSync(DOCS_DIR).filter((f) => f.endsWith(".md"));
  const docs = files.map((f) => {
    const { meta, body: own } = parseFront(fs.readFileSync(path.join(/*turbopackIgnore: true*/ DOCS_DIR, f), "utf8"));
    let body = own;
    if (meta.source) {
      body = fs.readFileSync(path.join(/*turbopackIgnore: true*/ REPO_ROOT, meta.source), "utf8").replace(/^# .*\n/, "");
      body = `> Rendered from \`${meta.source}\` in the repository. Section numbers are stable link targets (for example [§7.2](#s7-2)).\n\n` + body;
    }
    const { html, headings } = render(body);
    return {
      slug: f.replace(/\.md$/, ""), title: meta.title ?? f, group: meta.group ?? "Reference", order: Number(meta.order ?? 99),
      description: meta.description ?? "", source: meta.source, html, headings, plain: toPlain(body),
    } satisfies Doc;
  });
  docs.sort((a, b) => GROUPS.indexOf(a.group as any) - GROUPS.indexOf(b.group as any) || a.order - b.order);
  cache = docs;
  return docs;
}

export function getDoc(slug: string) { return allDocs().find((d) => d.slug === slug); }
export function navGroups() {
  const d = allDocs();
  return GROUPS.map((g) => ({ group: g, items: d.filter((x) => x.group === g).map(({ slug, title }) => ({ slug, title })) })).filter((g) => g.items.length);
}
export function neighbours(slug: string) {
  const d = allDocs();
  const i = d.findIndex((x) => x.slug === slug);
  return { prev: i > 0 ? d[i - 1] : undefined, next: i >= 0 && i < d.length - 1 ? d[i + 1] : undefined };
}
export function searchIndex() {
  return allDocs().map((d) => ({ s: d.slug, t: d.title, g: d.group, d: d.description, h: d.headings.map((h) => [h.id, h.text]), x: d.plain.slice(0, 6000) }));
}
export const docHref = (slug: string) => (slug === "index" ? "/docs" : `/docs/${slug}`);
