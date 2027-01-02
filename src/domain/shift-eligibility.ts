import { addDays, fromLondon, localParts } from "./time.ts";
import { activityOf, covers as licenceCovers, ldnTitle, licenceOf, siaAllows, siaProfile, type LicenceRecord } from "./sia.ts";
import { averagingWeeks, weekHours, workingTimeConflicts, type Worked } from "./working-time.ts";

/**
 * Whether someone should work a shift. Pure and deterministic: no database and no AI. The server loads the facts once and asks about one shift
 * or a thousand, so a rota built in bulk is held to exactly the same rules as a single shift.
 *
 * Blocking problems stop the shift. Warnings can be accepted by a manager who gives a reason, and both are kept in the audit trail.
 */
export type Conflict = { rule: string; message: string; blocking: boolean };
export type Held = Worked & { id: string; siteId: string };
export type Item = { kind: string; title: string; status: string; data: Record<string, unknown>; siteId: string | null; expires: string | null; /** For an SIA licence: when it was last found on the register. */ checked?: string | null };
export type PersonFacts = { name: string; active: boolean; /** Applicant, onboarding, active, suspended or left. */ stage?: string; everySite: boolean; siteIds: readonly string[]; startsOn: string | null; endsOn: string | null; optedOut: boolean; others: readonly Held[]; items: readonly Item[]; /** ACS 4.2.1 and the SIA overseas criminal record check. */ employmentType?: string; overseasCheck?: string };
/**
 * `licenceType` is the licensable work done at the site (an activity from sia.ts, or an older licence name meaning the same), "" for any
 * front line licence, or "none" for work that needs no SIA licence, such as cleaning. `inHouse` means the officers work for the business
 * whose site it is, not supplied under a contract: then only door supervision needs a licence.
 */
export type SiteFacts = { licenceType: string; inHouse?: boolean; inductionRequired: boolean; requiredTraining?: readonly string[]; noConditional?: boolean; vulnerable?: boolean; keyholding?: boolean; loneWorking?: boolean };
/** `people` and `compliance` say whether the organisation uses those modules. An empty register they never asked for must not stop a rota. */
export type Rules = { permanentPresence: boolean; people: boolean; compliance: boolean; minRestHours: number; maxShiftHours: number; /** Days between checks on the SIA register. */ recheckDays?: number };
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

  const of = (kind: string) => f.items.filter((i) => i.kind === kind);
  const leave = of("leave").filter((l) => l.status === "approved"), opens = addDays(last, -7 * averagingWeeks(rules.permanentPresence));
  const leaveDays = leave.reduce((n, l) => { const a = String(l.data.startDate) > opens ? String(l.data.startDate) : opens, b = String(l.data.endDate) < last ? String(l.data.endDate) : last; return n + Math.max(0, (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1); }, 0);
  // A shift that falls on approved leave will not be worked, so it is stopped here and its hours count towards nothing.
  const away = (s: { start: Date; end: Date }) => rules.people && leave.some((l) => String(l.data.startDate) <= localParts(s.end).date && String(l.data.endDate) >= localParts(s.start).date);
  if (away(c)) stop("leave", "They have approved leave on that day.");
  else out.push(...workingTimeConflicts(c, others.filter((o) => !away(o)), { permanentPresence: rules.permanentPresence, optedOut: f.optedOut, leaveDays }));

  if (rules.people) {
    if (of("absence").some((a) => a.status === "active" && a.data.absenceType === "Sickness" && String(a.data.startDate) <= last && (!a.data.endDate || String(a.data.endDate) >= day))) stop("sick", "They are recorded as off sick.");
    out.push(...availabilityConflicts({ date: day, start: localParts(c.start).time, end: localParts(c.end).time }, of("availability").filter((a) => a.status === "active" && (a.data.days || a.data.earliest || a.data.latest)).map((a) => ({ days: a.data.days, earliest: a.data.earliest, latest: a.data.latest, from: a.data.fromDate, until: a.data.untilDate }))));
  }
  out.push(...paperConflicts(f, c.siteId, site, day, last, rules, c.qualifications ?? [], weekHours([...others, c], fromLondon(addDays(day, -((new Date(day).getUTCDay() + 6) % 7)), "00:00"))));
  return out;
}

/** What someone may do under a restriction, by type. Restrictions saved before types existed keep someone off a site. */
export const restrictionTypes = ["Cannot work at this site", "Must work with a supervisor", "Cannot work alone", "Cannot work at vulnerable-client sites", "Cannot hold keys", "Cannot work a licensable role", "No access to sensitive areas", "Non-security duties only"] as const;
const licensable = (site: SiteFacts) => site.licenceType !== "none";
const isSia = (i: Item) => i.kind === "licence" && i.title.startsWith("SIA ");
/** Someone's SIA licences and first aid, in the shape sia.ts reads. */
export function siaOf(f: Pick<PersonFacts, "items">, today: string, recheckDays = 0) {
  const licences: LicenceRecord[] = f.items.filter(isSia).map((i) => ({ title: i.title, status: i.status, number: String(i.data.number ?? ""), expires: i.expires, checked: i.checked ?? null, ldnFor: i.data.ldnFor ? String(i.data.ldnFor) : undefined, source: i.data.source ? String(i.data.source) : undefined }));
  const firstAid = f.items.filter((i) => i.kind === "training" && /first aid|efaw|\bfaw\b/i.test(i.title)).map((i) => ({ title: i.title, status: i.status, expires: i.expires }));
  return siaProfile(licences, firstAid, today, recheckDays);
}
/**
 * The papers and restrictions alone: licence, right to work, screening, training, inductions and restrictions, for one site over some days.
 * The rota asks this for every shift; the workforce passport asks it for every site, so both always agree.
 */
export function paperConflicts(f: Pick<PersonFacts, "items" | "employmentType" | "overseasCheck">, siteId: string, site: SiteFacts, day: string, last: string, rules: Rules, qualifications: readonly string[] = [], weekHoursWithShift = 0): Conflict[] {
  const out: Conflict[] = [];
  const stop = (rule: string, message: string) => out.push({ rule, message, blocking: true }), warn = (rule: string, message: string) => out.push({ rule, message, blocking: false });
  const of = (kind: string) => f.items.filter((i) => i.kind === kind), covers = (i: Item) => ["valid", "cleared", "limited", "conditional"].includes(i.status) && (!i.expires || i.expires >= last);
  if (rules.people) {
    for (const r of of("restriction").filter((x) => x.status === "active" && (!x.expires || x.expires >= day) && (!x.data.startDate || String(x.data.startDate) <= last))) {
      const type = String(r.data.type ?? "Cannot work at this site"), here = !r.siteId || r.siteId === siteId;
      if (type === "Cannot work at this site" && here) stop("restriction", "They have a restriction on working at that site.");
      else if (type === "Cannot work at vulnerable-client sites" && site.vulnerable) stop("restriction", "They may not work at a vulnerable-client site, and this is one.");
      else if (type === "Cannot hold keys" && site.keyholding) stop("restriction", "They may not hold keys, and this site needs a keyholder.");
      else if (type === "Cannot work alone" && site.loneWorking) stop("restriction", "They may not work alone, and this site is always lone working.");
      else if ((type === "Cannot work a licensable role" || type === "Non-security duties only") && licensable(site)) stop("restriction", "They may not work a licensable security role, and this site needs one.");
    }
  }
  if (rules.compliance) {
    if (licensable(site)) {
      // Judged on the last day of the shift, so a licence or dispensation that ends part-way does not count.
      const held = f.items.filter(isSia).filter((i) => i.status !== "withdrawn"), verdict = siaAllows(siaOf(f, last), activityOf(site.licenceType), { inHouse: site.inHouse, vulnerable: site.vulnerable });
      const work = activityOf(site.licenceType), wouldCover = held.some((i) => work === "any" ? !!licenceOf(i.title)?.frontLine || i.title === ldnTitle : work !== "none" && (licenceCovers(i.title, work) || (i.title === ldnTitle && licenceCovers(String(i.data.ldnFor ?? ""), work))));
      if (!verdict.ok) { if (wouldCover && !/vulnerable/.test(verdict.why)) stop("licence", "Their SIA licence is not checked, or runs out before the shift ends."); else if (held.length || site.licenceType) stop("licence", verdict.why); else warn("licence", "No SIA licence is on file for them."); }
      else if (verdict.via === "ldn") warn("licence-dispensation", "They are working under an SIA licence dispensation notice. Tell the client, and make sure they carry the notice and company ID.");
    }
    for (const q of [...qualifications, ...(site.requiredTraining ?? [])]) if (!f.items.some((i) => ["training", "licence"].includes(i.kind) && i.title.toLowerCase() === q.toLowerCase() && covers(i))) stop("qualification", `This ${qualifications.includes(q) ? "shift" : "site"} needs ${q}, and theirs is missing, not checked, or runs out first.`);
    // Security work only: a worker engaged through a personal service company cannot be deployed (ACS 4.2.1), nor can anyone whose overseas check is outstanding.
    if (licensable(site) && f.employmentType === "psc_flagged") stop("acs-engagement", "They are engaged through a personal service company. ACS 4.2.1 does not allow that for security work: move them to PAYE first.");
    if (licensable(site) && f.overseasCheck === "needs_check") stop("overseas-check", "They lived abroad for 6 months or more in the last 10 years, and their overseas criminal record check is not verified yet.");
    const rights = of("right-to-work").filter((r) => r.status !== "withdrawn");
    if (!rights.length) warn("right-to-work", "No right-to-work check is on file for them.");
    else if (!rights.some(covers)) stop("right-to-work", "Their right-to-work check is not complete, or runs out before the shift ends.");
    else {
      const limits = rights.filter(covers).map((r) => Number(r.data.weeklyLimit ?? 0)), limit = limits.some((n) => !n) ? 0 : Math.max(...limits);
      if (limit && weekHoursWithShift > limit) stop("permitted-hours", `This takes them over the ${limit} hours a week their right to work allows.`);
    }
    const screening = of("screening");
    if (screening.some((x) => x.status === "refused")) stop("screening", "They were not cleared by screening.");
    const conditional = screening.filter((x) => x.status === "conditional");
    if (conditional.length && !screening.some((x) => ["cleared", "limited"].includes(x.status) && covers(x))) {
      if (!conditional.some(covers)) stop("conditional", "Their conditional deployment has ended, and screening has not been finished.");
      else if (site.noConditional) stop("conditional", "This site does not accept anyone on conditional deployment.");
    }
    if (site.inductionRequired && !of("induction").some((i) => i.siteId === siteId && covers(i))) warn("induction", "They have not had an induction for this site.");
  }
  return out;
}

/**
 * Things a manager should know that never stop a shift and need no reason: blue for conditions someone works under, amber for papers that
 * run out soon or a check that is due. The rota shows them as colours before anyone is assigned.
 */
export type Note = { rule: string; message: string; tone: "amber" | "blue" };
export function notesFor(f: Pick<PersonFacts, "items">, siteId: string, site: SiteFacts, day: string, rules: Rules, soonDays = 30): Note[] {
  const out: Note[] = [], soon = addDays(day, soonDays), of = (kind: string) => f.items.filter((i) => i.kind === kind);
  if (rules.people) for (const r of of("restriction").filter((x) => x.status === "active" && (!x.expires || x.expires >= day))) {
    const type = String(r.data.type ?? "Cannot work at this site");
    if (["Must work with a supervisor", "No access to sensitive areas"].includes(type) || (type === "Cannot work alone" && !site.loneWorking)) out.push({ rule: "condition", message: `${type}.`, tone: "blue" });
  }
  if (!rules.compliance) return out;
  const screening = of("screening");
  const cond = screening.find((x) => x.status === "conditional" && (!x.expires || x.expires >= day));
  if (cond && !screening.some((x) => ["cleared", "limited"].includes(x.status))) out.push({ rule: "conditional", message: `On conditional deployment until ${cond.expires ?? "screening ends"}${cond.data.conditions ? `: ${String(cond.data.conditions)}` : ""}.`, tone: "blue" });
  const limited = screening.find((x) => x.status === "limited" && x.data.conditions);
  if (limited) out.push({ rule: "condition", message: `Cleared with limits: ${String(limited.data.conditions)}`, tone: "blue" });
  if (screening.length && screening.every((x) => x.status === "open")) out.push({ rule: "screening-open", message: "Screening is still in progress.", tone: "amber" });
  const names: Record<string, string> = { licence: "SIA licence", "right-to-work": "right-to-work permission", training: "training", induction: "site induction", screening: "screening" };
  for (const i of f.items.filter((x) => names[x.kind] && ["valid", "cleared", "limited"].includes(x.status) && x.expires && x.expires >= day && x.expires <= soon && (x.kind !== "induction" || x.siteId === siteId) && (x.kind !== "licence" || x.title.startsWith("SIA ")))) {
    out.push({ rule: "expiring", message: `Their ${i.kind === "training" ? i.title : names[i.kind]} runs out on ${i.expires}.`, tone: "amber" });
  }
  if (rules.recheckDays && licensable(site)) for (const l of of("licence").filter((x) => x.title.startsWith("SIA ") && x.status === "valid" && x.checked)) if (Date.parse(day) - Date.parse(String(l.checked).slice(0, 10)) > rules.recheckDays * 86_400_000) out.push({ rule: "licence-recheck", message: `Their ${l.title} licence has not been checked on the SIA register since ${String(l.checked).slice(0, 10)}.`, tone: "amber" });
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
