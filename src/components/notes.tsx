import type { Note } from "@/server/me";
import { whenText } from "@/domain/time";
import { ActButton } from "./form";
export const Notes = ({ notes }: { notes: Note[] }) => notes.length ? <><ul className="list">{notes.map((n) => <li key={n.id}><span><a className={n.read_at ? "" : "strong"} href={n.href || undefined}>{n.title}</a>{n.body && <span className="small muted" style={{ display: "block" }}>{n.body}</span>}</span><span className="small muted" style={{ whiteSpace: "nowrap" }}>{whenText(n.created_at)}</span></li>)}</ul>{notes.some((n) => !n.read_at) && <div style={{ padding: "4px 20px 18px" }}><ActButton target={{ action: "me.readAll" }} input={{}} label="Mark all as read" tone="quiet small" /></div>}</> : <p className="muted" style={{ padding: "0 20px 18px" }}>Nothing yet.</p>;
