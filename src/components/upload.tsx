"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { mimeOf, sendFile, sha256 } from "@/lib/client";

/** Fingerprints the file on this device, sends it straight to storage, and waits for the server to confirm it arrived unchanged. */
export function Upload({ kind, target, label }: { kind: "evidence" | "document"; target: string; label: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ text: string; bad?: boolean } | null>(null);
  async function pick(files: FileList | null) {
    for (const file of files ? Array.from(files) : []) {
      setState({ text: `Checking ${file.name}` });
      const meta = { id: crypto.randomUUID(), filename: file.name, mime: mimeOf(file), size: file.size, sha256: await sha256(file) };
      setState({ text: `Sending ${file.name}` });
      const reply = await sendFile(kind, target, file, meta);
      if (!reply.ok) { setState({ text: `${file.name}: ${reply.error}`, bad: true }); break; }
      setState({ text: `${file.name} arrived and matches the original` });
      router.refresh();
    }
    if (input.current) input.current.value = "";
  }
  const busy = !!state && /^(Checking|Sending)/.test(state.text);
  return <div className="row"><input ref={input} type="file" className="sr" tabIndex={-1} aria-label={label} multiple={kind === "evidence"} accept={kind === "document" ? ".pdf,.txt,.png,.jpg,.jpeg" : "image/*,video/*,audio/*,.pdf,.txt"} onChange={(e) => pick(e.target.files)} />
    <button type="button" className="btn quiet small" disabled={busy} onClick={() => input.current?.click()}>{label}</button>{state && <span role="status" className={state.bad ? "wrong" : "small muted"}>{state.text}</span>}</div>;
}
export function CheckIntegrity({ id }: { id: string }) {
  const router = useRouter();
  const [said, setSaid] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  return <div className="stack" style={{ gap: 10 }}><button type="button" className="btn quiet" disabled={busy} onClick={async () => { setBusy(true); const { post } = await import("@/lib/client"); const r = await post<{ intact: boolean }>(`/api/files/evidence/${id}`, {}); setBusy(false); setSaid(r.ok && r.data.intact); router.refresh(); }}>{busy ? "Checking…" : "Check integrity now"}</button>
    {said !== null && <p role="status" className={`note ${said ? "good" : "bad"}`}>{said ? "The stored file matches the fingerprint taken when it was sent." : "The check did not pass. Do not rely on this file until it has been investigated."}</p>}</div>;
}
