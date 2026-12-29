"use client";
import { useEffect, useState } from "react";

/**
 * The officer's main dial, after the reference design: a glass circle on the yellow hero with a glowing arc and a dot riding on it.
 * It shows one thing: time to the next check-in, time on shift, or when the next shift starts.
 */
export function Ring({ label, sub, big, from, to, mode }: { label: string; sub: string; /** Shown as is when there is no clock to run. */ big?: string; from?: string; to?: string; /** count: down to `to`. since: up from `from`. */ mode: "count" | "since" | "still" }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { if (mode === "still") return; const tick = () => setNow(Date.now()); const f = setTimeout(tick, 0); const t = setInterval(tick, 1000); return () => { clearTimeout(f); clearInterval(t); }; }, [mode]);
  const a = from ? Date.parse(from) : 0, b = to ? Date.parse(to) : 0;
  const share = now === null || mode === "still" || b <= a ? (mode === "still" ? 0.08 : 0) : Math.min(1, Math.max(0, mode === "count" ? (b - now) / (b - a) : (now - a) / (b - a)));
  const late = mode === "count" && now !== null && now > b;
  const clock = (ms: number) => { const s = Math.floor(Math.abs(ms) / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}:${String(m).padStart(2, "0")}` : `${m}:${String(s % 60).padStart(2, "0")}`; };
  const shown = mode === "still" || now === null ? (big ?? "--") : mode === "count" ? `${late ? "+" : ""}${clock(b - now)}` : clock(now - a);
  const r = 46, c = 2 * Math.PI * r, angle = share * 2 * Math.PI - Math.PI / 2;
  return <div className={`ring ${late ? "late" : ""}`} role={mode === "still" ? undefined : "timer"} aria-label={`${label}: ${shown}. ${sub}`}>
    <svg viewBox="0 0 100 100" aria-hidden><circle className="ring-track" cx="50" cy="50" r={r} /><circle className="ring-arc" cx="50" cy="50" r={r} strokeDasharray={`${share * c} ${c}`} transform="rotate(-90 50 50)" />{share > 0 && <circle className="ring-dot" cx={50 + r * Math.cos(angle)} cy={50 + r * Math.sin(angle)} r="2.2" />}</svg>
    <div className="ring-in" aria-hidden><span className="ring-label">{label}</span><strong className="ring-big">{shown}</strong><span className="ring-sub">{sub}</span><span className="ring-bar"><i style={{ width: `${Math.round(share * 100)}%` }} /></span></div>
  </div>;
}
