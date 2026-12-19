"use client";
// Sending money takes a deliberate gesture. Drag the knob to the end; keyboard users press Enter.
import { useRef, useState } from "react";
import { haptic } from "./ui";

export function SlideToSend({ label, disabled, onConfirm }: { label: string; disabled?: boolean; onConfirm: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const start = useRef<number | null>(null);
  const [x, setX] = useState(0);
  const [drag, setDrag] = useState(false);
  const max = () => (track.current ? track.current.clientWidth - 64 : 0);
  const reset = () => { start.current = null; setDrag(false); setX(0); };
  const confirm = () => { haptic(); onConfirm(); };
  return (
    <div ref={track} className={`slide${drag ? " drag" : ""}`} data-off={disabled ? "true" : undefined}>
      <span className="slide-t" aria-hidden="true">{label}</span>
      <button type="button" className="slide-knob" disabled={disabled} aria-label={`${label}. Drag right, or press Enter`} style={{ transform: `translateX(${x}px)` }}
        onPointerDown={(e) => { start.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); setDrag(true); }}
        onPointerMove={(e) => { if (start.current !== null) setX(Math.max(0, Math.min(max(), e.clientX - start.current))); }}
        onPointerUp={(e) => { if (start.current === null) return; const done = e.clientX - start.current > max() * 0.82; reset(); if (done) confirm(); }}
        onPointerCancel={reset}
        onClick={(e) => { if (e.detail === 0) confirm(); }}>
        <span aria-hidden="true">→</span>
      </button>
    </div>
  );
}
