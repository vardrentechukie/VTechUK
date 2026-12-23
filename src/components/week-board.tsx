import { addDays, dayText, localParts, timeText } from "@/domain/time";
import type { ShiftRow } from "@/server/shifts";
import { initials } from "./ui";

export const weekStart = (day: string) => addDays(day, -((new Date(day).getUTCDay() + 6) % 7));
const chips: Record<string, [string, string | null]> = { scheduled: ["", null], on: ["on", "On shift"], finished: ["done", "Completed"], approved: ["done", "Completed"], paid: ["done", "Completed"], missed: ["missed", "Not started"] };
/** A week of shifts, one row per person. Planned shifts show their times; the rest show how they stand. */
export function WeekBoard({ shifts, from, today, links }: { shifts: ShiftRow[]; from: string; today: string; links: boolean }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const people = new Map<string, { name: string; rows: ShiftRow[] }>();
  for (const s of shifts) if (s.status !== "cancelled") { const p = people.get(s.person_id) ?? { name: s.person_name, rows: [] }; p.rows.push(s); people.set(s.person_id, p); }
  const list = [...people.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  if (!list.length) return <p className="muted" style={{ padding: "4px 20px 20px" }}>No shifts this week.</p>;
  return <div className="scroll"><table className="board"><thead><tr><th scope="col">Officer</th>{days.map((d) => <th key={d} scope="col" className={d === today ? "today" : ""} aria-current={d === today ? "date" : undefined}>{dayText(`${d}T12:00:00Z`).replace(",", "").split(" ").slice(0, 2).join(" ")}</th>)}</tr></thead>
    <tbody>{list.map(([id, p]) => <tr key={id}><td><div><span className="face" aria-hidden>{initials(p.name)}</span>{p.name}</div></td>{days.map((d) => <td key={d}>{p.rows.filter((s) => localParts(s.starts_at).date === d).map((s) => { const [tone, word] = chips[s.status] ?? ["", s.status], times = `${timeText(s.starts_at)} to ${timeText(s.ends_at)}`, title = `${s.site_name}, ${times}`; return links ? <a key={s.id} className={`chip ${tone}`} title={title} href={`/office/shifts?week=${d}#${s.id}`}>{word ?? times}</a> : <span key={s.id} className={`chip ${tone}`} title={title}>{word ?? times}</span>; })}</td>)}</tr>)}</tbody></table></div>;
}
