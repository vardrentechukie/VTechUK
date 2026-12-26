import type { Metadata } from "next";
import { coverTotals, mondayOf } from "@/domain/roster";
import { addDays, dateText, fromLondon, hoursText, localParts } from "@/domain/time";
import { Live } from "@/components/live";
import { AddShift, LockRota, PrintButton, Publish, RotaGrid, RotaMonth, type GridFoot, type GridRow } from "@/components/rota-grid";
import { Head, Panel } from "@/components/ui";
import { WeekBoard } from "@/components/week-board";
import { signedIn } from "@/server/principal";
import { readCoverage, readRota, rotaLocks } from "@/server/roster";
import { listShifts } from "@/server/shifts";
import { Filters, cellOf, day, editorChoices, filterOf, gridDays, link, today, type Query } from "./shared";
export const metadata: Metadata = { title: "Rota" };
export default async function Rota({ searchParams }: { searchParams: Promise<Query> }) {
  const p = await signedIn(), q = await searchParams, now = today();
  if (!p.can("workforce.manage")) {
    const from = mondayOf(day(q.week, now)), to = addDays(from, 7);
    return <><Live topics={["shifts"]} /><Head title="Shifts" actions={<><a className="btn soft" href={`?week=${addDays(from, -7)}`}>Week before</a><a className="btn soft" href={`?week=${to}`}>Week after</a></>}>{dateText(from)} to {dateText(addDays(from, 6))}.</Head><div className="page"><Panel flush><WeekBoard shifts={await listShifts(p, { from: fromLondon(from, "00:00"), to: fromLondon(to, "00:00") })} from={from} today={now} links={false} /></Panel></div></>;
  }
  const f = filterOf(q), view = q.view === "month" ? "month" : "week", by = q.by === "site" ? "site" : "person", base = day(q.week, now);
  const first = `${base.slice(0, 7)}-01`, last = addDays(`${addDays(first, 32).slice(0, 7)}-01`, -1), from = mondayOf(view === "month" ? first : base), to = view === "month" ? addDays(mondayOf(last), 6) : addDays(from, 6);
  const back = view === "month" ? addDays(first, -1) : addDays(from, -7), ahead = view === "month" ? addDays(last, 1) : addDays(from, 7);
  const [rows, { editor, all }, cover, locks] = await Promise.all([readRota(p, from, to, f), editorChoices(p), readCoverage(p, from, to, f), rotaLocks(p)]), cells = rows.map(cellOf), live = rows.filter((s) => s.status !== "cancelled");
  const drafts = live.filter((s) => s.status === "draft"), open = live.filter((s) => !s.person_id && ["draft", "scheduled"].includes(s.status)).length, waiting = live.filter((s) => s.status === "scheduled" && s.answer === "assigned" && s.starts_at > new Date()).length;
  // Everyone on this rota comes first, then everyone else who could be, so an empty row can still take a shift.
  const seen = new Set(live.map((s) => s.person_id)), team = all.people.filter((x) => (!f.person || x.id === f.person) && (!f.team || x.team === f.team) && (!f.site || x.every ? seen.has(x.id) || !x.every : x.siteIds.includes(f.site) || seen.has(x.id)));
  const people: GridRow[] = [{ id: "", name: "Open shifts" }, ...team.sort((a, b) => Number(seen.has(b.id)) - Number(seen.has(a.id)) || a.name.localeCompare(b.name)).map((x) => ({ id: x.id, name: x.name, note: hours(live.filter((s) => s.person_id === x.id)) || x.team, idle: !seen.has(x.id) }))];
  const keep: Query = { view: q.view, by: q.by, week: q.week };
  const dates = Array.from({ length: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 }, (_, i) => addDays(from, i)), short = new Map(dates.map((d) => [d, coverTotals(cover.stretches.filter((x) => localParts(x.start).date === d))]));
  const foot: GridFoot[] = [{ label: "Officers on", cells: dates.map((d) => { const n = new Set(live.flatMap((s) => (s.person_id && localParts(s.starts_at).date === d ? [s.person_id] : []))).size; return { text: n ? String(n) : "" }; }) }, ...(cover.needs.length ? [{ label: "Cover", cells: dates.map((d) => { const c = short.get(d)!; return c.short > 0 ? { text: `${hoursText(c.short)} short`, tone: "bad" as const } : c.needed ? { text: "Covered", tone: "good" as const } : { text: "" }; }) }] : [])], gaps = Object.fromEntries(dates.flatMap((d) => (short.get(d)!.short > 0 ? [[d, `${hoursText(short.get(d)!.short)} short`]] : [])));
  // By site, each site has a line for every set of hours it runs, like the posts on a wall planner. The site's own row says what is still missing.
  const sites: GridRow[] = p.sites.filter((x) => !f.site || x.id === f.site).flatMap((x) => { const own = cells.filter((c) => c.siteId === x.id), lines = [...new Set(own.map((c) => `${c.start} ${c.end}`))].sort(), gaps = own.filter((c) => !c.personId && ["draft", "scheduled"].includes(c.status));
    return [{ id: x.id, site: x.id, name: x.name, note: [hours(live.filter((s) => s.site_id === x.id)), gaps.length && `${gaps.length} open`].filter(Boolean).join(", "), head: dates.map((d) => { const n = gaps.filter((c) => c.date === d).length, c = coverTotals(cover.stretches.filter((y) => y.siteId === x.id && localParts(y.start).date === d)); return n || c.short > 0 ? { text: [n && `${n} open`, c.short > 0 && `${hoursText(c.short)} short`].filter(Boolean).join(", "), tone: "bad" as const } : c.needed ? { text: "Covered", tone: "good" as const } : { text: "" }; }) },
      ...lines.map((l) => { const [start, end] = l.split(" "); return { id: `${x.id} ${l}`, site: x.id, name: `${start} to ${end}`, line: { start, end } }; })]; });
  const label = view === "month" ? new Date(`${first}T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : `${dateText(from)} to ${dateText(to)}`;
  return <><Live topics={["shifts"]} /><Head title="Rota" actions={<><Publish count={drafts.length} from={from} to={to} siteId={f.site} label={label} /><AddShift choices={editor} date={base >= now ? base : now} /><a className="btn" href="/office/shifts/build">Add several</a></>}>{label}. {open ? <a href="/office/shifts/open">{open} open</a> : "No open shifts"}. {waiting > 0 && <><a href={link(q, { status: "unanswered" })}>{waiting} not confirmed</a>. </>}{drafts.length > 0 && `${drafts.length} drafts that officers cannot see.`}</Head>
    <div className="page"><div className="row between no-print"><nav className="pills" aria-label="View"><a href={link(q, { view: undefined, by: undefined })} aria-current={view === "week" && by === "person" ? "page" : undefined}>By person</a><a href={link(q, { view: undefined, by: "site" })} aria-current={view === "week" && by === "site" ? "page" : undefined}>By site</a><a href={link(q, { view: "month", by: undefined })} aria-current={view === "month" ? "page" : undefined}>Month</a></nav>
      <div className="row"><a className="btn soft" href={link(q, { week: back })}>{view === "month" ? "Month" : "Week"} before</a><a className="btn soft" href={link(q, { week: undefined })}>Today</a><a className="btn soft" href={link(q, { week: ahead })}>{view === "month" ? "Month" : "Week"} after</a><details className="morebox"><summary className="btn soft">More</summary><div>{view === "week" && live.length > 0 && <a className="btn soft" href={`/office/shifts/build?make=copy&from=${from}${f.site ? `&site=${f.site}` : ""}`}>Copy this week</a>}<PrintButton /><a className="btn soft" href={`/api/export?what=rota&from=${from}&to=${to}`}>Spreadsheet</a>{live.length > 0 && !drafts.length && (f.site ? [f.site] : p.siteIds).some((x) => (locks.find((l) => l.id === x)?.day ?? "") < to) && <LockRota locks={[]} to={to} label={dateText(to)} sites={p.sites} siteId={f.site} canOpen={false} key={`${to}${locks.map((l) => l.day)}`} />}</div></details></div></div>
      {locks.length > 0 && <LockRota locks={locks.map((l) => ({ ...l, text: dateText(l.day) }))} to="" label="" sites={p.sites} siteId={f.site} canOpen={p.can("admin.manage")} />}
      <Filters q={q} all={all} sites={p.sites} keep={keep} />
      <Panel flush>{view === "month" ? <RotaMonth days={gridDays(from, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1, first.slice(0, 7))} cells={cells} choices={editor} manage gaps={gaps} /> : <RotaGrid days={gridDays(from, 7)} rows={by === "site" ? sites : people} cells={cells} by={by} choices={editor} manage foot={foot} key={from} />}</Panel>
      <p className="small muted no-print wideonly">Drag shifts to move them, and hold Ctrl or Alt to copy. Drop one shift on another to swap the people. Everything is checked before it is saved, and new shifts are drafts until you publish.</p></div></>;
}
const hours = (list: { starts_at: Date; ends_at: Date; break_minutes: number }[]) => (list.length ? hoursText(list.reduce((n, s) => n + Math.round((+s.ends_at - +s.starts_at) / 60_000) - s.break_minutes, 0)) : "");
