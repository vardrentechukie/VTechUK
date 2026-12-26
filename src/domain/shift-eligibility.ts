import { addDays, fromLondon, localParts } from "./time.ts";
import { averagingWeeks, weekHours, workingTimeConflicts, type Worked } from "./working-time.ts";

/**
 * Whether someone should work a shift. Pure and deterministic: no database and no AI. The server loads the facts once and asks about one shift
 * or a thousand, so a rota built in bulk is held to exactly the same rules as a single shift.
 *
 * Blocking problems stop the shift. Warnings can be accepted by a manager who gives a reason, and both are kept in the audit trail.
 */
export type Conflict = { rule: string; message: string; blocking: boolean };
export type Held = Worked & { id: string; siteId: string };
export type Item = { kind: string; title: string; status: string; data: Record<string, unknown>; siteId: string | null; expires: string | null };
export type PersonFacts = { name: string; active: boolean; /** Applicant, onboarding, active, suspended or left. */ stage?: string; everySite: boolean; siteIds: readonly string[]; startsOn: string | null; endsOn: string | null; optedOut: boolean; others: readonly Held[]; items: readonly Item[] };
export type SiteFacts = { licenceType: string; inductionRequired: boolean };
/** `people` and `compliance` say whether the organisation uses those modules. An empty register they never asked for must not stop a rota. */
export type Rules = { permanentPresence: boolean; people: boolean; compliance: boolean; minRestHours: number; maxShiftHours: number };
export type Candidate = { siteId: string; start: Date; end: Date; breakMinutes: number; qualifications?: readonly string[]; /** Shifts to leave out, such as the one being changed. */ except?: readonly string[] };

const HOUR = 3_600_000;
export function judge(c: Candidate, f: PersonFacts, site: SiteFacts, rules: Rules): Conflict[] {
  const out: Conflict[] = [];
  const stop = (rule: string, message: string) => out.push({ rule, message, blocking: true }), warn = (rule: string, message: string) => out.push({ rule, message, blocking: false });
  const day = localParts(c.start).date, last = localParts(c.end).date, others = f.others.filter((o) => !c.except?.includes(o.id));

  if (!f.active) stop("inactive", f.stage === "suspended" ? "They are suspended." : f.stage === "applicant" ? "They are an applicant and have not been taken on." : "They no longer work here.");
  else if (f.stage === "onboarding") warn("onboarding", "They are still being taken on, and are not marked as ready to work.");
  if (f.startsOn && day < f.startsOn) stop("employment", "They have not started work by then.");
  if (f.endsOn && last > f.endsOn) stop("employment", "They will have left by then.");
  if (!f.everySite && !f.siteIds.includes(c.siteId)) stop("site", "They are not assigned to that site. Add the site to their profile first.");

  // One clear reason for a clash: the same shift twice, or an overlap.
  if (others.some((o) => o.siteId === c.siteId && +o.start === +c.start && +o.end === +c.end)) stop("duplicate", "They already have this same shift.");
  else if (others.some((o) => o.start < c.end && o.end > c.start)) stop("overlap", "This person already has a shift that overlaps.");
  const rest = rules.minRestHours * HOUR;
  if (others.some((o) => (o.start >= c.end && +o.start - +c.end < rest) || (o.end <= c.start && +c.start - +o.end < rest))) warn("rest", `Less than ${rules.minRestHours} hours' rest between shifts.`);
  const length = (+c.end - +c.start) / HOUR;
  if (length > rules.maxShiftHours) warn("shift-length", `This shift is ${Number(length.toFixed(1))} hours, longer than your ${rules.maxShiftHours}-hour limit.`);

  const of = (kind: string) => f.items.filter((i) => i.kind === kind), covers = (i: Item) => i.status === "valid" && (!i.expires || i.expires >= last);
  const leave = of("leave").filter((l) => l.status === "approved"), opens = addDays(last, -7 * averagingWeeks(rules.permanentPresence));
  const leaveDays = leave.reduce((n, l) => { const a = String(l.data.startDate) > opens ? String(l.data.startDate) : opens, b = String(l.data.endDate) < last ? String(l.data.endDate) : last; return n + Math.max(0, (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1); }, 0);
  // A shift that falls on approved leave will not be worked, so it is stopped here and its hours count towards nothing.
  const away = (s: { start: Date; end: Date }) => rules.people && leave.some((l) => String(l.data.startDate) <= localParts(s.end).date && String(l.data.endDate) >= localParts(s.start).date);
  if (away(c)) stop("leave", "They have approved leave on that day.");
  else out.push(...workingTimeConflicts(c, others.filter((o) => !away(o)), { permanentPresence: rules.permanentPresence, optedOut: f.optedOut, leaveDays }));

  if (rules.people) {
    if (of("absence").some((a) => a.status === "active" && a.data.absenceType === "Sickness" && String(a.data.startDate) <= last && (!a.data.endDate || String(a.data.endDate) >= day))) stop("sick", "They are recorded as off sick.");
    out.push(...availabilityConflicts({ date: day, start: localParts(c.start).time, end: localParts(c.end).time }, of("availability").filter((a) => a.status === "active" && (a.data.days || a.data.earliest || a.data.latest)).map((a) => ({ days: a.data.days, earliest: a.data.earliest, latest: a.data.latest, from: a.data.fromDate, until: a.data.untilDate }))));
    if (of("restriction").some((r) => r.status === "active" && (!r.siteId || r.siteId === c.siteId) && (!r.expires || r.expires >= day))) stop("restriction", "They have a restriction on working at that site.");
  }
  if (rules.compliance) {
    const licences = of("licence").filter((l) => l.title.startsWith("SIA ")), wanted = site.licenceType, right = licences.filter((l) => !wanted || l.title === wanted);
    if (!right.some(covers)) { if (licences.length || wanted) stop("licence", wanted && !right.length ? `This site needs ${wanted}, and they do not have it on file.` : "Their SIA licence is not checked, or runs out before the shift ends."); else warn("licence", "No SIA licence is on file for them."); }
    for (const q of c.qualifications ?? []) if (!f.items.some((i) => ["training", "licence"].includes(i.kind) && i.title.toLowerCase() === q.toLowerCase() && covers(i))) stop("qualification", `This shift needs ${q}, and theirs is missing, not checked, or runs out first.`);
    const rights = of("right-to-work").filter((r) => r.status !== "withdrawn");
    if (!rights.length) warn("right-to-work", "No right-to-work check is on file for them.");
    else if (!rights.some(covers)) stop("right-to-work", "Their right-to-work check is not complete, or runs out before the shift ends.");
    else {
      const limits = rights.filter(covers).map((r) => Number(r.data.weeklyLimit ?? 0)), limit = limits.some((n) => !n) ? 0 : Math.max(...limits);
      const monday = fromLondon(addDays(day, -((new Date(day).getUTCDay() + 6) % 7)), "00:00");
      if (limit && weekHours([...others, c], monday) > limit) stop("permitted-hours", `This takes them over the ${limit} hours a week their right to work allows.`);
    }
    if (of("screening").some((x) => x.status === "refused")) stop("screening", "They were not cleared by screening.");
    if (site.inductionRequired && !of("induction").some((i) => i.siteId === c.siteId && covers(i))) warn("induction", "They have not had an induction for this site.");
  }
  return out;
}

export type AvailabilityLike = { days?: unknown; earliest?: unknown; latest?: unknown; from?: unknown; until?: unknown };
const dayName = (date: string) => ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(`${date}T00:00:00Z`).getUTCDay()];
/**
 * Availability is a stated preference, so a mismatch warns and is recorded when overridden; it never blocks.
 * No availability record means no restriction. Only a record whose dates cover the shift date applies.
 */
export function availabilityConflicts(shift: { date: string; start: string; end: string }, records: readonly AvailabilityLike[]): Conflict[] {
  const { date, start, end } = shift, applying = records.filter((r) => (!r.from || String(r.from) <= date) && (!r.until || String(r.until) >= date));
  if (!applying.length) return [];
  const overnight = end <= start;
  const fits = applying.some((r) => {
    const days = Array.isArray(r.days) ? (r.days as string[]) : [];
    if (days.length && !days.includes(dayName(date))) return false;
    if (r.earliest && start < String(r.earliest)) return false;
    // A latest finish is a time of day on the same date, so an overnight shift can only fit when no latest finish is set.
    return !(r.latest && (overnight || end > String(r.latest)));
  });
  return fits ? [] : [{ rule: "availability", message: "This is outside the availability this person has given.", blocking: false }];
}
