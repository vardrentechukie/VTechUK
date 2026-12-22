/**
 * People report: headcount, movement, service, reporting lines and absence, worked out from employee and absence records.
 * Pure and deterministic so the same records always give the same figures. Aggregates only: no individual is named.
 * Dates are ISO calendar days (YYYY-MM-DD) and are compared as UTC days.
 */
export type ReportEmployee = {
  id: string; status: string; department: string | null; employmentType: string; siteIds: string[];
  startDate: string | null; endDate: string | null; lineManagerId: string | null;
};
export type ReportAbsence = { employeeId: string; type: string; startDate: string; endDate: string | null };
export type Count = { label: string; value: number };
export type PeopleReport = {
  asOf: string;
  periodStart: string;
  headcount: { total: number; onboarding: number; suspended: number; byDepartment: Count[]; byEmploymentType: Count[]; bySite: Count[] };
  movement: {
    joiners: number; leavers: number; startHeadcount: number; endHeadcount: number; turnoverPercent: number | null;
    months: { month: string; joiners: number; leavers: number }[];
  };
  service: Count[];
  reportingLines: { managers: number; largestTeam: number; average: number | null; withoutManager: number; overLimit: number; limit: number };
  absence: { windowDays: number; episodes: number; days: number; peopleAffected: number; open: number; ratePercent: number | null; byType: Count[] };
  dataQuality: { missingStartDate: number; missingDepartment: number };
};

export const TEAM_SIZE_LIMIT = 12;
export const ABSENCE_WINDOW_DAYS = 90;
const DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;
const isDay = (value: string | null | undefined): value is string => !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(day(value));

function tally(labels: string[]): Count[] {
  const map = new Map<string, number>();
  for (const label of labels) map.set(label, (map.get(label) ?? 0) + 1);
  return [...map].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "en-GB"));
}

/** Whether a person was on the books on a given day. Applicants and people with no start date are not counted. */
const employedOn = (e: ReportEmployee, on: string) => e.status !== "applicant" && isDay(e.startDate) && e.startDate <= on && (!isDay(e.endDate) || e.endDate > on);

const addMonths = (month: string, n: number) => { const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };

export function buildPeopleReport(input: { employees: ReportEmployee[]; absences: ReportAbsence[]; siteNames: Record<string, string>; asOf: string }): PeopleReport {
  const { employees, absences, siteNames, asOf } = input;
  if (!isDay(asOf)) throw new Error("asOf must be a calendar day.");
  const periodStart = iso(day(asOf) - 365 * DAY);

  const current = employees.filter((e) => ["active", "onboarding", "suspended"].includes(e.status));
  const active = current.filter((e) => e.status === "active" || e.status === "suspended");

  const siteLabels = active.flatMap((e) => (e.siteIds.length ? e.siteIds.map((id) => siteNames[id] ?? "Unknown site") : ["No site assigned"]));

  // Movement over the last twelve months.
  const joinersList = employees.filter((e) => e.status !== "applicant" && isDay(e.startDate) && e.startDate > periodStart && e.startDate <= asOf);
  const leaversList = employees.filter((e) => isDay(e.endDate) && e.endDate > periodStart && e.endDate <= asOf && e.status === "leaver");
  const startHeadcount = employees.filter((e) => employedOn(e, periodStart)).length;
  const endHeadcount = employees.filter((e) => employedOn(e, asOf)).length;
  const average = (startHeadcount + endHeadcount) / 2;
  const months: PeopleReport["movement"]["months"] = [];
  const lastMonth = asOf.slice(0, 7);
  for (let i = 11; i >= 0; i -= 1) {
    const month = addMonths(lastMonth, -i);
    months.push({ month, joiners: joinersList.filter((e) => e.startDate!.startsWith(month)).length, leavers: leaversList.filter((e) => e.endDate!.startsWith(month)).length });
  }

  // Length of service for people who are on the books today.
  const years = (e: ReportEmployee) => (isDay(e.startDate) ? (day(asOf) - day(e.startDate)) / (365.25 * DAY) : null);
  const bands: Count[] = [{ label: "Under 1 year", value: 0 }, { label: "1 to 2 years", value: 0 }, { label: "2 to 5 years", value: 0 }, { label: "5 years or more", value: 0 }];
  for (const e of active) { const y = years(e); if (y === null || y < 0) continue; bands[y < 1 ? 0 : y < 2 ? 1 : y < 5 ? 2 : 3].value += 1; }

  // Reporting lines: direct reports per manager, counting only people currently on the books.
  const teams = new Map<string, number>();
  for (const e of active) if (e.lineManagerId) teams.set(e.lineManagerId, (teams.get(e.lineManagerId) ?? 0) + 1);
  const sizes = [...teams.values()];

  // Absence over the last 90 days, counted in calendar days that fall inside the window.
  const windowStart = iso(day(asOf) - (ABSENCE_WINDOW_DAYS - 1) * DAY);
  const inWindow = absences.filter((a) => isDay(a.startDate) && a.startDate <= asOf && (isDay(a.endDate) ? a.endDate : asOf) >= windowStart);
  const dayCount = (a: ReportAbsence) => { const from = Math.max(day(a.startDate), day(windowStart)); const to = Math.min(isDay(a.endDate) ? day(a.endDate) : day(asOf), day(asOf)); return to >= from ? Math.round((to - from) / DAY) + 1 : 0; };
  const absentDays = inWindow.reduce((sum, a) => sum + dayCount(a), 0);
  const headcountDays = active.length * ABSENCE_WINDOW_DAYS;

  return {
    asOf, periodStart,
    headcount: {
      total: active.length, onboarding: current.filter((e) => e.status === "onboarding").length, suspended: current.filter((e) => e.status === "suspended").length,
      byDepartment: tally(active.map((e) => e.department?.trim() || "No department")), byEmploymentType: tally(active.map((e) => e.employmentType)), bySite: tally(siteLabels),
    },
    movement: { joiners: joinersList.length, leavers: leaversList.length, startHeadcount, endHeadcount, turnoverPercent: average > 0 ? round1((leaversList.length / average) * 100) : null, months },
    service: bands,
    reportingLines: {
      managers: sizes.length, largestTeam: sizes.length ? Math.max(...sizes) : 0, average: sizes.length ? round1(sizes.reduce((a, b) => a + b, 0) / sizes.length) : null,
      withoutManager: active.filter((e) => !e.lineManagerId).length, overLimit: sizes.filter((n) => n > TEAM_SIZE_LIMIT).length, limit: TEAM_SIZE_LIMIT,
    },
    absence: {
      windowDays: ABSENCE_WINDOW_DAYS, episodes: inWindow.length, days: absentDays, peopleAffected: new Set(inWindow.map((a) => a.employeeId)).size,
      open: absences.filter((a) => !isDay(a.endDate)).length, ratePercent: headcountDays > 0 ? round1((absentDays / headcountDays) * 100) : null, byType: tally(inWindow.map((a) => a.type || "Other")),
    },
    dataQuality: { missingStartDate: active.filter((e) => !isDay(e.startDate)).length, missingDepartment: active.filter((e) => !e.department?.trim()).length },
  };
}

/** Flat rows for the CSV export: section, measure, value. */
export function peopleReportRows(report: PeopleReport): (string | number)[][] {
  const rows: (string | number)[][] = [["Section", "Measure", "Value"]];
  const add = (section: string, measure: string, value: string | number | null) => rows.push([section, measure, value ?? "n/a"]);
  add("Headcount", "Employees", report.headcount.total); add("Headcount", "Being onboarded", report.headcount.onboarding); add("Headcount", "Suspended", report.headcount.suspended);
  for (const c of report.headcount.byDepartment) add("Department", c.label, c.value);
  for (const c of report.headcount.byEmploymentType) add("Employment type", c.label, c.value);
  for (const c of report.headcount.bySite) add("Site", c.label, c.value);
  add("Movement (12 months)", "Joiners", report.movement.joiners); add("Movement (12 months)", "Leavers", report.movement.leavers);
  add("Movement (12 months)", "Turnover %", report.movement.turnoverPercent);
  for (const m of report.movement.months) { add(`Joiners ${m.month}`, "Joiners", m.joiners); add(`Leavers ${m.month}`, "Leavers", m.leavers); }
  for (const c of report.service) add("Length of service", c.label, c.value);
  add("Reporting lines", "Managers", report.reportingLines.managers); add("Reporting lines", "Largest team", report.reportingLines.largestTeam);
  add("Reporting lines", "Without a line manager", report.reportingLines.withoutManager);
  add(`Absence (last ${report.absence.windowDays} days)`, "Episodes", report.absence.episodes); add(`Absence (last ${report.absence.windowDays} days)`, "Calendar days", report.absence.days);
  add(`Absence (last ${report.absence.windowDays} days)`, "Rate % of calendar days", report.absence.ratePercent);
  for (const c of report.absence.byType) add("Absence by type", c.label, c.value);
  return rows;
}
