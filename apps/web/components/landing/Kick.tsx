// A section's anchor: the diamond, or the mark, above its heading.
export function Kick({ children, mark = false }: { children: React.ReactNode; mark?: boolean }) {
  return (
    <p className="sf-kick">
      {mark ? (
        <svg viewBox="0 0 64 64" aria-hidden="true"><g transform="matrix(1.24 0 0 1.24 -7.69 -15.01)"><path d="M6.2 23.8V30A10.8 10.8 0 0 0 17 40.8H47A10.8 10.8 0 0 0 57.8 30V19L52.2 21.2V30A5.2 5.2 0 0 1 47 35.2H17A5.2 5.2 0 0 1 11.8 30V26Z" fill="currentColor" /><path d="M32 47.3L36.4 52.052L32 56.804L27.6 52.052Z" className="sf-kick-dot" /></g></svg>
      ) : <i aria-hidden="true" />}
      {children}
    </p>
  );
}
