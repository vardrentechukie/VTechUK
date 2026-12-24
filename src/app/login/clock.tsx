"use client";
import { useEffect, useState } from "react";
import { localParts } from "@/domain/time";
/** The control-room clock. London time, whatever the phone thinks, because that is what shifts and logs are written in. */
export function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { const tick = () => setNow(new Date()); const first = setTimeout(tick, 0), t = setInterval(tick, 1000); return () => { clearTimeout(first); clearInterval(t); }; }, []);
  const time = now ? localParts(now).time : "";
  return <div className="clock" style={{ opacity: now ? 1 : 0 }}><time dateTime={now?.toISOString()}>{time || "00:00"}</time><p>{now ? now.toLocaleDateString("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" }) : "\u00a0"}</p></div>;
}
