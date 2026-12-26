import { BadgeAlert, BookOpen, Car, ClipboardCheck, Eye, FileText, HeartPulse, LifeBuoy, Link2, NotebookPen, Paperclip, Repeat, ScrollText, UserCheck, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { incidentKinds, kindIds, kindName, looks, money, personRoles, worth } from "@/domain/incident";
import { recordTypeDefs, recordTypes, typeDef, type RecordType } from "@/domain/record-input";
import { spanText, whenText } from "@/domain/time";
import type { Principal } from "@/server/principal";
import type { Beside, RecordFilter, RecordRow } from "@/server/records";
import { recordStatuses } from "@/domain/lifecycle";
import { FilterForm } from "./filter-form";
import { State } from "./ui";

export const typeIcons = { incident: BadgeAlert, occurrence: BookOpen, notebook_entry: NotebookPen, statement: ScrollText, medical: HeartPulse, intelligence: Eye, form_submission: ClipboardCheck, lone_worker_check: UserCheck, assistance_request: LifeBuoy, handover: Repeat, control_note: FileText } satisfies Record<RecordType, unknown>;
const Priority = ({ r }: { r: RecordRow }) => (r.priority === "normal" ? null : <span className={`state ${r.priority === "critical" ? "bad" : "warn"}`}>{r.priority === "critical" ? "Critical" : "Serious"}</span>);

/** Records as a feed, newest change first. Restricted ones never show their words here, because opening them is what gets recorded. */
export function RecordFeed({ rows, beside, now }: { rows: RecordRow[]; beside: Beside; now: Date }) {
  return <ul className="feedlist">{rows.map((r) => { const Icon = typeIcons[r.type] ?? FileText, d = r.sensitivity === "standard" ? r.data.details : undefined, seen = d?.people.filter((p) => p.role === "suspect") ?? [], cars = d?.vehicles ?? [], loss = d ? worth(d.items, "taken") : null, files = beside.files.get(r.id) ?? 0, linked = beside.linked.get(r.id) ?? [], address = `/office/records/${r.id}`;
    return <li key={r.id}><article className="card" aria-labelledby={`t${r.id}`}>
      <header><span className={`glyph ${r.priority === "critical" ? "crit" : ""}`}><Icon aria-hidden /></span>
        <div className="what"><h2 id={`t${r.id}`}><a href={address}>{r.title}</a></h2><p className="small muted">{d && (d.kind !== "other" || d.typeName) && !r.title.startsWith(kindName(d)) ? kindName(d) : typeDef(r.type).label} <a className="ref" href={address}>{r.reference}</a></p></div>
        <p className="when small"><time dateTime={r.occurred_at.toISOString()}>{whenText(r.occurred_at)}</time><span className="muted">Updated {spanText(now.getTime() - r.updated_at.getTime())} ago</span></p></header>
      {r.sensitivity !== "standard" ? <p className="small muted">Restricted. Open it to read what it says.</p> : r.body && <p className="says">{r.body}</p>}
      <div className="labels"><Priority r={r} /><State is={r.status} /><span className="label">{r.site_name ?? "No site"}</span><span className="label">{r.author_name}</span>{loss !== null && <span className="label">{money(loss)} taken</span>}{files > 0 && <span className="label"><Paperclip aria-hidden />{files} file{files === 1 ? "" : "s"}</span>}{r.assignee_name && <span className="label">{r.assignee_name} is dealing with it</span>}</div>
      {seen.length + cars.length > 0 && <div className="links"><p className="small muted">People and vehicles</p><ul>{seen.slice(0, 3).map((p, i) => <li key={i}><a href={address}><span className="glyph"><UserRound aria-hidden /></span><span><strong>{p.name || `${personRoles[p.role]}, name not known`}</strong><span className="small muted">{looks(p) || "No description"}{p.known && ". Seen before"}</span></span></a></li>)}{cars.slice(0, 2).map((c, i) => <li key={`c${i}`}><a href={address}><span className="glyph"><Car aria-hidden /></span><span>{c.plate ? <span className="plate">{c.plate}</span> : <strong>Registration not known</strong>}<span className="small muted">{c.looks}</span></span></a></li>)}</ul></div>}
      {linked.length > 0 && <div className="links"><p className="small muted"><Link2 aria-hidden />Linked records</p><ul>{linked.slice(0, 3).map((l) => { const Small = typeIcons[l.type] ?? FileText; return <li key={l.id}><a href={`/office/records/${l.id}`}><span className="glyph"><Small aria-hidden /></span><span><strong>{l.title}</strong><span className="small muted">{typeDef(l.type).label} {l.reference}, {whenText(l.occurred_at)}</span></span></a></li>; })}</ul>{linked.length > 3 && <p className="small"><a href={address}>{linked.length - 3} more</a></p>}</div>}
    </article></li>; })}</ul>;
}

export type Query = Record<string, string | string[] | undefined>;
const many = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
/** Turns what is in the address into a filter. Anything not recognised is ignored, and permission is still decided by the query itself. */
export function readFilter(p: Principal, q: Query): RecordFilter & { on: number } {
  const types = recordTypes.filter((t) => many(q.type).includes(t)), statuses = recordStatuses.filter((s) => many(q.status).includes(s)), kind = kindIds.find((k) => k === many(q.kind)[0]), site = many(q.site)[0], text = many(q.q)[0]?.trim().slice(0, 200) || undefined, siteId = p.siteIds.find((s) => s === site);
  const f = { types: types.length ? types : undefined, statuses: statuses.length ? statuses : undefined, siteId, kind, text, mine: q.mine === "1", serious: q.serious === "1", files: q.files === "1" };
  return { ...f, on: types.length + statuses.length + [siteId, kind, f.mine, f.serious, f.files].filter(Boolean).length };
}
/** The kinds of record this person can be shown. */
export const kindsFor = (p: Principal) => recordTypes.filter((t) => { const s = (recordTypeDefs[t] as { sensitivity?: string }).sensitivity; return !s || (s === "medical" ? p.can("medical.read") : p.can("intel.use") && p.has("intelligence")); });

const Tick = ({ name, value = "1", on, children }: { name: string; value?: string; on: boolean; children: ReactNode }) => <label className="check"><input type="checkbox" name={name} value={value} defaultChecked={on} />{children}</label>;
export function RecordFilters({ p, f, to, view }: { p: Principal; f: ReturnType<typeof readFilter>; to: string; view?: string }) {
  return <details className="panel filterbox"><summary>Filter by{f.on > 0 && <span className="count">{f.on}</span>}</summary><FilterForm to={to}>
    {f.text && <input type="hidden" name="q" value={f.text} />}{view && <input type="hidden" name="view" value={view} />}
    <div className="field"><label htmlFor="fsite">Site</label><select id="fsite" name="site" className="input" defaultValue={f.siteId ?? ""}><option value="">Every site</option>{p.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
    <div className="field"><label htmlFor="fkind">Kind of incident</label><select id="fkind" name="kind" className="input" defaultValue={f.kind ?? ""}><option value="">Any</option>{kindIds.map((k) => <option key={k} value={k}>{incidentKinds[k]}</option>)}</select></div>
    <fieldset className="plainset"><legend className="label">Show only</legend><Tick name="serious" on={!!f.serious}>Serious or critical</Tick><Tick name="files" on={!!f.files}>With files attached</Tick><Tick name="mine" on={!!f.mine}>Written by me</Tick></fieldset>
    <fieldset className="plainset"><legend className="label">Kind of record</legend>{kindsFor(p).map((t) => <Tick key={t} name="type" value={t} on={!!f.types?.includes(t)}>{recordTypeDefs[t].plural}</Tick>)}</fieldset>
    <fieldset className="plainset"><legend className="label">State</legend><Tick name="status" value="pending" on={!!f.statuses?.includes("pending")}>Waiting for review</Tick><Tick name="status" value="active" on={!!f.statuses?.includes("active")}>Active</Tick><Tick name="status" value="overdue" on={!!f.statuses?.includes("overdue")}>Overdue</Tick><Tick name="status" value="approved" on={!!f.statuses?.includes("approved")}>Approved</Tick><Tick name="status" value="rejected" on={!!f.statuses?.includes("rejected")}>Sent back</Tick><Tick name="status" value="resolved" on={!!f.statuses?.includes("resolved")}>Resolved</Tick><Tick name="status" value="locked" on={!!f.statuses?.includes("locked")}>Locked</Tick><Tick name="status" value="archived" on={!!f.statuses?.includes("archived")}>Archived</Tick></fieldset>
    {f.on > 0 && <a href={`${to}${f.text ? `?q=${encodeURIComponent(f.text)}` : ""}`}>Clear the filters</a>}</FilterForm></details>;
}
