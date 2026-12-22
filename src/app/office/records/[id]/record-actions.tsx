"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { RecordStatus } from "@/domain/lifecycle";

type Move = { to: string; label: string; className?: string };

/** Only the moves the lifecycle allows from this state are offered. The server checks them again. */
function movesFor(status: RecordStatus, canReview: boolean, isAuthor: boolean): Move[] {
  const moves: Move[] = [];
  if (isAuthor && status === "draft") moves.push({ to: "pending", label: "Submit for review" });
  if (isAuthor && status === "rejected") moves.push({ to: "draft", label: "Reopen as draft" });
  if (isAuthor && (status === "active" || status === "overdue")) moves.push({ to: "resolved", label: "Mark resolved" });
  if (canReview && status === "pending") {
    moves.push({ to: "approved", label: "Approve", className: "btn-yellow" });
    moves.push({ to: "rejected", label: "Reject", className: "btn-danger" });
  }
  if (canReview && status === "approved") moves.push({ to: "locked", label: "Lock record" });
  if (canReview && status === "resolved") moves.push({ to: "locked", label: "Lock record" });
  if (canReview && status === "locked") moves.push({ to: "archived", label: "Archive" });
  return moves;
}

export function RecordActions(props: {
  id: string;
  status: RecordStatus;
  title: string;
  body: string;
  canAmend: boolean;
  canReview: boolean;
  isAuthor: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(props.title);
  const [body, setBody] = useState(props.body);
  const [reason, setReason] = useState("");
  const moves = movesFor(props.status, props.canReview, props.isAuthor);

  async function send(path: string, payload: unknown) {
    setBusy(true);
    setError(null);
    const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    setBusy(false);
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "That did not save. Try again.");
      return;
    }
    setEditing(false);
    router.refresh();
  }

  return (
    <div>
      <div className="actions">
        {moves.map((m) => (
          <button key={m.to} className={`btn ${m.className ?? ""}`} disabled={busy} onClick={() => send(`/api/records/${props.id}/transition`, { to: m.to })}>
            {m.label}
          </button>
        ))}
        {props.canAmend && !editing && (
          <button className="btn btn-quiet" onClick={() => setEditing(true)}>Amend</button>
        )}
      </div>
      {editing && (
        <form
          className="card"
          style={{ marginTop: "1rem" }}
          onSubmit={(event) => {
            event.preventDefault();
            send(`/api/records/${props.id}/amend`, { title, body, reason });
          }}
        >
          <p className="notice">The earlier version stays in the history. Say why you are changing it.</p>
          <label htmlFor="amend-title">Title</label>
          <input id="amend-title" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} />
          <label htmlFor="amend-body">Details</label>
          <textarea id="amend-body" value={body} onChange={(e) => setBody(e.target.value)} />
          <label htmlFor="amend-reason">Reason for the change</label>
          <input id="amend-reason" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} />
          <div className="actions">
            <button className="btn" type="submit" disabled={busy}>Save amendment</button>
            <button className="btn btn-quiet" type="button" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
