import paths from "@/lib/brand-paths.json";

/** The Batin wordmark: Newsreader Medium outlines, the tittle moved beneath the baseline as a nuqta. */
export function Wordmark({ title = "Batin", className, mono = false }: { title?: string; className?: string; mono?: boolean }) {
  return (
    <svg viewBox={paths.wordmark.viewBox} className={className} role="img" aria-label={title} focusable="false">
      <path d={paths.wordmark.letters} fill="currentColor" />
      <path d={paths.wordmark.nuqta} fill={mono ? "currentColor" : "var(--rubric)"} />
    </svg>
  );
}

/** The mark: the bowl of the letter ba, and its dot below the line. */
export function Mark({ className, title, mono = false }: { className?: string; title?: string; mono?: boolean }) {
  return (
    <svg viewBox={paths.mark.viewBox} className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
      <path d={paths.mark.tray} fill="currentColor" />
      <path d={paths.mark.nuqta} fill={mono ? "currentColor" : "var(--rubric)"} />
    </svg>
  );
}
