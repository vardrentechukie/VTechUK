import type { RegisterRecord } from "./registers.ts";

/** Response targets in minutes, from creation to officer on scene, by priority. Vardren's own defaults, not a statutory standard. */
export const responseTargets: Record<string, number> = { P1: 5, P2: 15, P3: 60, P4: 240, P5: 1440 };
const closedDispatch = new Set(["CAD-09", "CAD-10", "CAD-11"]);
const onSceneOrLater = new Set(["CAD-05", "CAD-06", "CAD-07", "CAD-08", "CAD-09", "CAD-10"]);
const dispatchToOfficer: Record<string, string> = { "CAD-02": "ST03", "CAD-03": "ST03", "CAD-04": "ST04", "CAD-05": "ST05", "CAD-06": "ST06", "CAD-07": "ST11", "CAD-08": "ST06" };

export type DispatchRow = { record: RegisterRecord; ageMinutes: number; targetMinutes: number; breached: boolean; unassigned: boolean };
export type WelfareRow = { record: RegisterRecord; overdueMinutes: number };
export type OfficerRow = { name: string; status: string; since: string; ref: string };

const minutes = (from: string, now: number) => Math.max(0, Math.round((now - new Date(from).getTime()) / 60000));

export function dispatchQueue(records: RegisterRecord[], now: number): DispatchRow[] {
  return records.filter((r) => r.kind === "dispatch" && !closedDispatch.has(r.status)).map((record) => {
    const targetMinutes = responseTargets[record.fields.priority] ?? responseTargets.P3;
    const ageMinutes = minutes(record.createdAt, now);
    return { record, ageMinutes, targetMinutes, breached: !onSceneOrLater.has(record.status) && ageMinutes > targetMinutes, unassigned: ["CAD-00", "CAD-01"].includes(record.status) };
  }).sort((a, b) => Number(b.breached) - Number(a.breached) || (a.record.fields.priority ?? "P9").localeCompare(b.record.fields.priority ?? "P9") || b.ageMinutes - a.ageMinutes);
}

export function overdueWelfare(records: RegisterRecord[], now: number): WelfareRow[] {
  return records.filter((r) => r.kind === "welfare" && r.status !== "WEL-OK" && r.fields.dueAt && new Date(r.fields.dueAt).getTime() < now)
    .map((record) => ({ record, overdueMinutes: minutes(record.fields.dueAt, now) })).sort((a, b) => b.overdueMinutes - a.overdueMinutes);
}

/** Officer status is derived from open dispatch tasks and welfare checks. Officers with neither are not listed. */
export function officerRoster(records: RegisterRecord[], now: number): OfficerRow[] {
  const rows = new Map<string, OfficerRow>();
  for (const row of dispatchQueue(records, now)) {
    const name = row.record.fields.assignee?.trim();
    const status = dispatchToOfficer[row.record.status];
    if (name && status) rows.set(name, { name, status, since: row.record.history.at(-1)?.at ?? row.record.createdAt, ref: row.record.ref });
  }
  for (const row of overdueWelfare(records, now)) {
    const name = row.record.fields.title?.trim();
    if (name) rows.set(name, { name, status: "ST13", since: row.record.fields.dueAt, ref: row.record.ref });
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}
