"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { RecordType } from "@/domain/record-input";

export function ReportForm({ type, sites }: { type: RecordType; sites: string[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = {
      type,
      siteId: sites.length === 1 ? sites[0] : String(form.get("siteId") ?? "") || null,
      title: String(form.get("title") ?? ""),
      body: String(form.get("body") ?? ""),
    };
    if (type === "lone_worker_check") body.checkInMinutes = Number(form.get("checkInMinutes"));
    const response = await fetch("/api/records", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await response.json().catch(() => ({}))) as { reference?: string; error?: string };
    setBusy(false);
    if (!response.ok) {
      setError(data.error ?? "Could not save. Your entry is still here, try again.");
      return;
    }
    setDone(data.reference ?? "Saved");
    router.refresh();
  }

  if (done) {
    return (
      <div className="card">
        <p><strong>Saved.</strong> Reference <span className="mono">{done}</span></p>
        <div className="actions"><Link className="btn btn-quiet" href="/field">Back to home</Link></div>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="card">
      {sites.length > 1 && (
        <>
          <label htmlFor="siteId">Site</label>
          <select id="siteId" name="siteId" required>
            {sites.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </>
      )}
      <label htmlFor="title">{type === "lone_worker_check" ? "Where are you working?" : "Short title"}</label>
      <input id="title" name="title" required minLength={3} maxLength={160} autoComplete="off" />
      {type === "lone_worker_check" ? (
        <>
          <label htmlFor="checkInMinutes">Check in again within</label>
          <select id="checkInMinutes" name="checkInMinutes" defaultValue="60" required>
            <option value="15">15 minutes</option>
            <option value="30">30 minutes</option>
            <option value="60">60 minutes</option>
            <option value="120">2 hours</option>
          </select>
        </>
      ) : (
        <>
          <label htmlFor="body">Details</label>
          <textarea id="body" name="body" maxLength={10000} />
        </>
      )}
      <div className="actions">
        <button className="btn" type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
