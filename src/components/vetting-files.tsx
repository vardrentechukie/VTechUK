"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { mimeOf, sendFile, sha256 } from "@/lib/client";

/** Sends a vetting document from the office: fingerprinted here, checked for viruses there, and nobody can open it until it is clean. */
export function VettingUpload({ personId, types }: { personId: string; types: readonly string[] }) {
  const router = useRouter(), input = useRef<HTMLInputElement>(null);
  const [type, setType] = useState(types[0]);
  const [state, setState] = useState<{ text: string; bad?: boolean } | null>(null);
  async function pick(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setState({ text: `Checking ${file.name}` });
    const meta = { id: crypto.randomUUID(), filename: file.name, mime: mimeOf(file), size: file.size, sha256: await sha256(file) };
    setState({ text: `Sending ${file.name}` });
    const r = await sendFile("vetting", personId, file, meta, type);
    setState(r.ok ? { text: `${file.name} arrived and is being checked for viruses` } : { text: `${file.name}: ${r.error}`, bad: true });
    if (input.current) input.current.value = "";
    router.refresh();
  }
  return <div className="row"><label className="sr" htmlFor={`t-${personId}`}>Kind of document</label><select id={`t-${personId}`} value={type} onChange={(e) => setType(e.target.value)}>{types.map((t) => <option key={t}>{t}</option>)}</select>
    <input ref={input} type="file" className="sr" tabIndex={-1} aria-label="Choose the document" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(e) => pick(e.target.files)} />
    <button type="button" className="btn quiet small" disabled={!!state && /^(Checking|Sending)/.test(state.text)} onClick={() => input.current?.click()}>Add a document</button>{state && <span role="status" className={state.bad ? "wrong" : "small muted"}>{state.text}</span>}</div>;
}

/** Opening an identity document or other vetting file asks why. The reason is kept with who opened it and when. */
export function OpenWithReason({ id, label = "Open" }: { id: string; label?: string }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="btn quiet small" onClick={() => setOpen(true)}>{label}</button>;
  return <form method="post" action={`/api/files/vetting/${id}`} target="_blank" className="row" onSubmit={() => setTimeout(() => setOpen(false), 300)}>
    <label className="sr" htmlFor={`r-${id}`}>Why are you opening it?</label>
    <input id={`r-${id}`} name="reason" required minLength={5} maxLength={300} placeholder="Why are you opening it?" style={{ minWidth: 220 }} autoFocus />
    <button type="submit" className="btn small">Open</button><button type="button" className="btn quiet small" onClick={() => setOpen(false)}>Cancel</button></form>;
}
