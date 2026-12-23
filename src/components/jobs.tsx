"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { flush, queueAction } from "@/lib/outbox";
type Job = { id: string; status: string; instructions: string; site: string | null };
const steps: Record<string, [string, string, string][]> = { sent: [["accepted", "I am on my way", ""], ["declined", "I cannot go", "quiet"]], accepted: [["arrived", "I have arrived", ""], ["declined", "I cannot go", "quiet"]], arrived: [["done", "Finished here", ""]] };
/** Where the control room has sent this officer. Works without signal like everything else on the phone. */
export function Jobs({ person, jobs }: { person: string; jobs: Job[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function step(j: Job, to: string, label: string) {
    setBusy(true); setNote("");
    await queueAction(person, `Job: ${label}`, "dispatch.move", { id: j.id, to, at: new Date().toISOString() });
    const r = await flush(person);
    setBusy(false);
    if (r.stopped === "offline") setNote("Saved on this phone. The control room cannot see it yet, so call them."); else router.refresh();
  }
  return <>{jobs.map((j) => <section key={j.id} className="next dark" aria-label="Job from the control room"><div><h2>{j.status === "sent" ? "The control room needs you" : j.status === "accepted" ? "You are on your way" : "You have arrived"}</h2>{j.site && <p className="small">{j.site}</p>}</div><p className="pre">{j.instructions}</p>{note && <p className="strong" role="status">{note}</p>}{steps[j.status]?.map(([to, label, tone]) => <button key={to} className={`btn ${tone}`} disabled={busy} onClick={() => step(j, to, label)}>{label}</button>)}</section>)}</>;
}
