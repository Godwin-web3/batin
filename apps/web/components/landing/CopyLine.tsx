"use client";
import { useState } from "react";
export function CopyLine({ text }: { text: string }) {
  const [s, setS] = useState("Copy");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setS("Copied"); } catch { setS("Select to copy"); }
    setTimeout(() => setS("Copy"), 1800);
  };
  return <div className="sf-copy"><code>{text}</code><button type="button" onClick={copy} aria-live="polite">{s}</button></div>;
}
