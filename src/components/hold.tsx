"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Press and hold to confirm, the way time-clock apps do it: a ring fills while held, and letting go early cancels.
 * Holding Space or Enter works the same from a keyboard. A pocket brush or a stray tap does nothing.
 */
export function Hold({ label, hint = "Hold", onDone, disabled, round, tone = "", ms = 900 }: { label: string; hint?: string; onDone: () => void; disabled?: boolean; round?: boolean; tone?: string; ms?: number }) {
  const [held, setHeld] = useState(false);
  const [tried, setTried] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setHeld(false); };
  const start = () => { if (disabled || timer.current) return; setHeld(true); setTried(false); navigator.vibrate?.(15); timer.current = setTimeout(() => { timer.current = null; setHeld(false); navigator.vibrate?.([40, 60, 40]); onDone(); }, ms); };
  useEffect(() => stop, []);
  useEffect(() => { if (!tried) return; const t = setTimeout(() => setTried(false), 2500); return () => clearTimeout(t); }, [tried]);
  return <button type="button" className={`hold ${round ? "round" : ""} ${tone} ${held ? "held" : ""}`} disabled={disabled} style={{ "--hold": `${ms}ms` } as React.CSSProperties}
    aria-describedby={undefined}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start(); }}
    onPointerUp={() => { if (timer.current) setTried(true); stop(); }} onPointerCancel={stop} onPointerLeave={stop}
    onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } }}
    onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") { if (timer.current) setTried(true); stop(); } }}
    onClick={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
    {round && <svg viewBox="0 0 100 100" aria-hidden><circle cx="50" cy="50" r="47" /></svg>}
    {!round && <i aria-hidden />}
    <span className="hold-label">{label}</span>
    <span className="hold-hint" aria-live="polite">{tried ? "Keep holding" : held ? "Keep holding…" : hint}</span>
  </button>;
}
