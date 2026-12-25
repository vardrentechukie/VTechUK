import { shiftKinds, isDate, londonShape } from "@/domain/roster";
import { addDays, dayText, localParts } from "@/domain/time";
import type { Principal } from "@/server/principal";
import { choices, library, type RotaChoices, type RotaFilter, type RotaRow } from "@/server/roster";
import type { Cell, EditorChoices } from "@/components/shift-editor";
import type { GridDay } from "@/components/rota-grid";

export type Query = Record<string, string | undefined>;
export const today = () => localParts(new Date()).date;
export const day = (v: string | undefined, otherwise: string) => (isDate(v) ? v : otherwise);
const id = (v?: string) => (v && /^[0-9a-f-]{36}$/.test(v) ? v : undefined);
export const filterOf = (q: Query): RotaFilter => ({ site: id(q.site), person: id(q.person), role: q.role || undefined, status: q.status || undefined, kind: q.kind || undefined, team: q.team || undefined, client: q.client || undefined, contract: id(q.contract) });
export const link = (q: Query, change: Query) => `?${new URLSearchParams(Object.entries({ ...q, ...change }).filter((e): e is [string, string] => !!e[1]))}`;
export const cellOf = (s: RotaRow): Cell => ({ id: s.id, version: s.version, personId: s.person_id, person: s.person_name, siteId: s.site_id, site: s.site_name, ...londonShape({ start: s.starts_at, end: s.ends_at }), breakMinutes: s.break_minutes, status: s.status, kind: s.kind, role: s.role, qualifications: s.qualifications, instructions: s.instructions, overtime: s.overtime, answer: s.answer, warnings: s.warnings, wanted: s.wanted, swap: s.swap });
export const gridDays = (from: string, n: number, month?: string): GridDay[] => Array.from({ length: n }, (_, i) => { const date = addDays(from, i), at = `${date}T12:00:00Z`; return { date, label: dayText(at).replace(",", "").split(" ").slice(0, 2).join(" "), long: dayText(at), today: date === today(), outside: month ? !date.startsWith(month) : undefined }; });
export async function editorChoices(p: Principal): Promise<{ editor: EditorChoices; all: RotaChoices; patterns: Awaited<ReturnType<typeof library>>["patterns"] }> {
  const [all, lib] = await Promise.all([choices(p), library(p)]);
  return { all, patterns: lib.patterns.filter((x) => x.active), editor: { people: all.people, roles: all.roles, qualifications: all.qualifications, sites: p.sites, templates: lib.templates.filter((t) => t.active) } };
}
/** One form, so the address of a filtered rota can be kept or sent to someone. */
export function Filters({ q, all, sites, keep, only }: { q: Query; all: RotaChoices; sites: { id: string; name: string }[]; keep: Query; /** Leave out what a page cannot use. */ only?: string[] }) {
  const lists: [string, string, { value: string; label: string }[]][] = [["site", "Site", sites.map((s) => ({ value: s.id, label: s.name }))], ["person", "Person", all.people.map((x) => ({ value: x.id, label: x.name }))], ["team", "Team", all.teams.map((x) => ({ value: x, label: x }))], ["role", "Role", all.roles.map((x) => ({ value: x, label: x }))], ["kind", "Shift type", shiftKinds.map(([value, label]) => ({ value, label }))],
    ["status", "Status", [["draft", "Draft"], ["open", "Open"], ["unanswered", "Not confirmed"], ["scheduled", "Published"], ["on", "On shift"], ["missed", "Not started"], ["finished", "Finished"], ["approved", "Hours approved"], ["cancelled", "Cancelled"]].map(([value, label]) => ({ value, label }))], ["client", "Client", all.clients.map((x) => ({ value: x, label: x }))], ["contract", "Contract", all.contracts.map((c) => ({ value: c.id, label: c.title }))]];
  const used = lists.filter(([n, , o]) => o.length && (!only || only.includes(n))), on = used.filter(([n]) => q[n]).length;
  return <details className="panel no-print" open={on > 0}><summary>Filter{on ? ` (${on} on)` : ""}</summary><form method="get" className="filters">{Object.entries(keep).map(([k, v]) => v && <input key={k} type="hidden" name={k} value={v} />)}{used.map(([name, label, options]) => <select key={name} name={name} className="input" aria-label={label} defaultValue={q[name] ?? ""}><option value="">{label}: any</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}<button className="btn">Show</button>{on > 0 && <a className="btn quiet" href={link(keep, {})}>Clear</a>}</form></details>;
}
