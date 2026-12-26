import type { Metadata } from "next";
import { CalendarDays, CalendarPlus, Copy, Repeat } from "lucide-react";
import { RotaBuilder, type Make } from "@/components/rota-builder";
import { SingleShift } from "@/components/single-shift";
import { Head } from "@/components/ui";
import { mondayOf } from "@/domain/roster";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { day, editorChoices, today, type Query } from "../shared";
export const metadata: Metadata = { title: "Add shifts" };
const ways = [
  ["one", "One shift", "For one person, or left open for someone to ask for.", CalendarPlus], ["dates", "Several dates", "The same hours on dates you choose, for one or more people.", CalendarDays],
  ["pattern", "A repeating pattern", "4 on 4 off, days then nights, weekdays, or your own cycle.", Repeat], ["copy", "Copy an earlier rota", "Repeat a week or a month at one of your sites.", Copy],
] as const;
export default async function Build({ searchParams }: { searchParams: Promise<Query> }) {
  const p = await signedIn(), q = await searchParams, { editor, patterns } = await orNotFound(editorChoices(p)), way = ways.find(([k]) => k === q.make), now = today(), person = editor.people.find((x) => x.id === q.person), site = editor.sites.find((s) => s.id === q.site)?.id, keep = person ? `&person=${person.id}` : "";
  if (!way) return <><Head title="Add shifts">What do you want to add?</Head><div className="page"><ul className="ways">{ways.map(([k, t, h, Icon]) => <li key={k}><a className="panel" href={`?make=${k}${keep}`}><span className="glyph"><Icon aria-hidden /></span><span><strong>{t}</strong><span className="muted">{h}</span></span></a></li>)}</ul><p className="muted">Every shift is checked for rest, hours, leave, licences and overlaps before it is saved.</p></div></>;
  return <><Head title={way[1]} actions={<a className="btn quiet" href="/office/shifts/build">Choose another way</a>}>{person ? `For ${person.name}. ` : ""}{way[2]}</Head><div className="page">{way[0] === "one" ? <SingleShift choices={editor} person={person?.id} site={site} date={day(q.date, now)} /> : <RotaBuilder key={way[0]} make={way[0] as Make} choices={editor} patterns={patterns} today={now} person={person?.id} site={site} copyFrom={q.from ? mondayOf(day(q.from, now)) : undefined} seesPay={p.can("payroll.manage") && p.has("payroll")} />}</div></>;
}
