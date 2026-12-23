"use client";
import { ArrowRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/**
 * Slide to confirm, so a phone in a pocket cannot do it by accident. Not everyone can slide: a tap asks for a second tap within four seconds,
 * and the keyboard works the same way.
 */
export function Slide({ label, onDone, disabled }: { label: string; onDone: () => void; disabled?: boolean }) {
  const track = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ from: number; moved: boolean } | null>(null);
  const [x, setX] = useState(0);
  const [asking, setAsking] = useState(false);
  useEffect(() => { if (!asking) return; const t = setTimeout(() => setAsking(false), 4000); return () => clearTimeout(t); }, [asking]);
  const reach = () => (track.current?.clientWidth ?? 300) - 64;
  return <button ref={track} type="button" className="slide" disabled={disabled}
    onPointerDown={(e) => { drag.current = { from: e.clientX, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); }}
    onPointerMove={(e) => { if (!drag.current) return; const by = e.clientX - drag.current.from; if (Math.abs(by) > 8) drag.current.moved = true; setX(Math.max(0, Math.min(by, reach()))); }}
    onPointerUp={() => { if (drag.current?.moved && x > reach() * 0.7) { setAsking(false); onDone(); } setX(0); }}
    onPointerCancel={() => { drag.current = null; setX(0); }}
    onClick={() => { const slid = drag.current?.moved; drag.current = null; if (slid) return; if (asking) { setAsking(false); onDone(); } else setAsking(true); }}>
    <i aria-hidden style={{ transform: `translateX(${x}px)`, transition: x ? "none" : "transform 0.2s ease-out" }}><ArrowRight size={22} /></i><span aria-live="polite" style={{ opacity: x ? 0.45 : 1 }}>{asking ? "Tap again to confirm" : label}</span></button>;
}
