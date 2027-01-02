"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { post } from "@/lib/client";

/** Reads the ELI spreadsheet (saved as CSV) in the browser and sends its text. Problem rows come back with their line numbers. */
export function EliUpload({ transferId }: { transferId: string }) {
  const router = useRouter(), [busy, setBusy] = useState(false), [result, setResult] = useState<{ staged: number; errors: { line: number; message: string }[] } | null>(null), [wrong, setWrong] = useState("");
  async function send(csv: string) {
    setBusy(true); setWrong(""); setResult(null);
    const r = await post<{ staged: number; errors: { line: number; message: string }[] }>("/api/act/tupe.importEli", { id: transferId, csv });
    setBusy(false);
    if (!r.ok) { setWrong(r.error); return; }
    setResult(r.data); router.refresh();
  }
  return <div className="stack" style={{ gap: 10 }}>
    <label className="field"><span className="label">ELI spreadsheet, saved as CSV</span><input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(send); }} /></label>
    <p className="small muted">Columns: Full name, Email, Continuous service date and Hourly rate are needed. Employee number, Job title, Holiday basis, Holiday balance hours, SIA licence number, SIA expiry, BS7858 carried over, Vetting reference and Terms notes are read if present. Dates as YYYY-MM-DD or DD/MM/YYYY.</p>
    {busy && <p role="status">Reading…</p>}
    {wrong && <p role="alert" className="wrong">{wrong}</p>}
    {result && <div role="status"><p><strong>{result.staged}</strong> {result.staged === 1 ? "person" : "people"} ready to check.</p>{result.errors.length > 0 && <ul className="small wrong">{result.errors.map((e) => <li key={e.line}>Line {e.line}: {e.message}</li>)}</ul>}</div>}
  </div>;
}
