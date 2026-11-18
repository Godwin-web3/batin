import Link from "next/link";
import { docHref, neighbours, type Doc } from "@/lib/docs";

export function DocPage({ doc }: { doc: Doc }) {
  const { prev, next } = neighbours(doc.slug);
  const toc = doc.headings.filter((h) => h.depth === 2 || (doc.source && h.depth === 3));
  return (
    <article className="prose">
      <p className="label" style={{ marginBottom: 12 }}>{doc.group}</p>
      <h1>{doc.title}</h1>
      {doc.slug !== "index" && doc.description && <p className="docs-meta">{doc.description}</p>}
      {toc.length >= 4 && (
        <details className="onpage" open={!doc.source}>
          <summary>On this page</summary>
          <ol>{toc.map((h) => <li key={h.id} className={h.depth === 3 ? "d3" : undefined}><a href={`#${h.id}`}>{h.text}</a></li>)}</ol>
        </details>
      )}
      <div dangerouslySetInnerHTML={{ __html: doc.html }} />
      <p className="toc-edit">Source: {doc.source ?? `apps/web/content/docs/${doc.slug}.md`}</p>
      <nav className="pager" aria-label="Pager">
        {prev ? <Link href={docHref(prev.slug)}><small>Previous</small>{prev.title}</Link> : <span />}
        {next ? <Link href={docHref(next.slug)} style={{ textAlign: "right" }}><small>Next</small>{next.title}</Link> : <span />}
      </nav>
    </article>
  );
}
