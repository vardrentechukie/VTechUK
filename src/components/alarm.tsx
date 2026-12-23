"use client";
import { useEffect, useRef, useState } from "react";
/** Sounds until every alert has been picked up. Browsers only allow sound after someone has pressed something, so it says when it is off. */
export function Alarm({ waiting }: { waiting: number }) {
  const audio = useRef<AudioContext | null>(null);
  const [on, setOn] = useState(false);
  function sound() {
    const c = audio.current;
    if (c?.state !== "running") return setOn(false);
    for (const [at, pitch] of [[0, 880], [0.22, 660], [0.44, 880]]) { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = pitch; g.gain.setValueAtTime(0.25, c.currentTime + at); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + at + 0.2); o.connect(g).connect(c.destination); o.start(c.currentTime + at); o.stop(c.currentTime + at + 0.21); }
  }
  useEffect(() => { if (!on || !waiting) return; const first = setTimeout(sound, 0), t = setInterval(sound, 4000); return () => { clearTimeout(first); clearInterval(t); }; }, [on, waiting]);
  useEffect(() => { const title = document.title.replace(/^\(\d+\) /, ""); document.title = waiting ? `(${waiting}) ${title}` : title; }, [waiting]);
  return <button type="button" className={`btn small ${on ? "quiet" : "yellow"}`} onClick={async () => { if (on) return setOn(false); audio.current ??= new AudioContext(); await audio.current.resume(); setOn(true); sound(); }}>{on ? "Alarm sound is on" : "Turn on alarm sound"}</button>;
}
