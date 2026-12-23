"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { sendFile, sha256 } from "@/lib/client";

type Box = { x: number; y: number; w: number; h: number };
/**
 * Covers faces or number plates on a copy of a picture. The black areas are painted into new pixels in the browser, so what was underneath is not
 * in the copy, and neither are the camera details stored in the original. The original is only read.
 */
export function Redact({ id, recordId, filename }: { id: string; recordId: string; filename: string }) {
  const router = useRouter(), canvas = useRef<HTMLCanvasElement>(null), picture = useRef<HTMLImageElement | null>(null), start = useRef<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState(false), [boxes, setBoxes] = useState<Box[]>([]), [said, setSaid] = useState(""), [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const draw = (list: Box[]) => { const c = canvas.current, i = picture.current; if (!c || !i) return; const g = c.getContext("2d")!; g.drawImage(i, 0, 0, c.width, c.height); g.fillStyle = "#000"; for (const b of list) g.fillRect(b.x, b.y, b.w, b.h); };
  useEffect(() => {
    if (!open) return;
    const image = new Image();
    image.onload = () => { picture.current = image; const c = canvas.current!; c.width = image.naturalWidth; c.height = image.naturalHeight; draw([]); setReady(true); };
    image.onerror = () => setSaid("The picture could not be opened.");
    image.src = `/api/files/evidence/${id}`;
    return () => { image.onload = null; picture.current = null; setReady(false); };
  }, [open, id]);
  const at = (e: React.PointerEvent) => { const c = canvas.current!, r = c.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height }; };
  const box = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  const set = (list: Box[]) => { setBoxes(list); draw(list); };
  async function save() {
    // Painted again from the picture and the list, so what is saved can never be missing an area that was marked.
    if (!ready || !boxes.length) return;
    draw(boxes);
    setBusy(true); setSaid("Saving the copy");
    const blob = await new Promise<Blob | null>((done) => canvas.current!.toBlob(done, "image/png"));
    if (!blob) { setBusy(false); return setSaid("This picture is too large to copy here."); }
    const name = `${filename.replace(/\.\w+$/, "")} redacted.png`;
    const reply = await sendFile("evidence", recordId, blob, { id: crypto.randomUUID(), filename: name, mime: "image/png", size: blob.size, sha256: await sha256(blob) }, id);
    setBusy(false);
    if (!reply.ok) return setSaid(reply.error);
    setSaid(""); setOpen(false); setBoxes([]); router.refresh();
  }
  if (!open) return <div><button type="button" className="btn quiet" onClick={() => setOpen(true)}>Cover parts on a copy</button></div>;
  return <div className="stack"><p className="small muted">Drag over each area to black it out. The original stays as it is.</p>
    <canvas ref={canvas} role="img" aria-label="The picture. Drag to cover an area." style={{ width: "100%", height: "auto", touchAction: "none", cursor: "crosshair", borderRadius: 10 }}
      onPointerDown={(e) => { if (!ready || busy) return; start.current = at(e); e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={(e) => { if (start.current) draw([...boxes, box(start.current, at(e))]); }}
      onPointerUp={(e) => { if (!start.current) return; const b = box(start.current, at(e)); start.current = null; set(b.w > 4 && b.h > 4 ? [...boxes, b] : boxes); }} />
    <div className="row"><button type="button" className="btn" disabled={busy || !ready || !boxes.length} onClick={save}>Save the copy</button><button type="button" className="btn quiet" disabled={busy || !boxes.length} onClick={() => set(boxes.slice(0, -1))}>Undo last</button><button type="button" className="btn quiet" disabled={busy} onClick={() => { setOpen(false); setBoxes([]); }}>Cancel</button>{(said || !ready) && <span role="status">{said || "Opening the picture"}</span>}</div></div>;
}
