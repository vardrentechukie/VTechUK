/**
 * UK security and employment rules, 2025 to 2027. Pure: no database, no clock of its own, so every rule is tested directly.
 * These help people prepare and keep records. They do not decide whether anyone has met the law: that is for the duty holder and their advisers.
 */
import { addDays } from "./time.ts";

const dayMs = 86_400_000;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs);
const addMonths = (day: string, months: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10); };

// ------------------------------------------------------------------------------------------------ Martyn's Law
/** Terrorism (Protection of Premises) Act 2025. Expected in force spring 2027; the SIA regulates it. The duty is the responsible person's. */
export const martynsLawDisclaimer = "Vardren records how a site is preparing for Martyn's Law. It does not certify compliance: the duty is the responsible person's.";
export type MartynTier = "none" | "standard" | "enhanced";
export function martynTier(expectedCapacity: number | null | undefined): MartynTier {
  const n = Number(expectedCapacity ?? 0);
  return n >= 800 ? "enhanced" : n >= 200 ? "standard" : "none";
}
export const martynDuties: Record<MartynTier, readonly string[]> = {
  none: [],
  standard: ["Tell the SIA the premises are in scope", "Evacuation procedure", "Invacuation procedure", "Lockdown procedure", "Communication procedure (how people are warned)"],
  enhanced: ["Tell the SIA the premises are in scope", "Evacuation procedure", "Invacuation procedure", "Lockdown procedure", "Communication procedure (how people are warned)", "Designated senior individual", "Written security document kept up to date", "Proportionate measures: monitoring, movement, physical safety and security"],
};

// ------------------------------------------------------------------------------------------------ SIA licensing
/** What counts as first aid for each licence. Door supervisors and security guards need Emergency First Aid at Work or higher; close protection needs level 3. */
const efawOrHigher = [/emergency first aid at work/i, /\befaw\b/i, /first aid at work/i, /\bfaw\b/i, /first person on scene/i, /\bfpos\b/i, /first response emergency care/i, /\bfrec\b/i];
const level3 = [/(^|\W)first aid at work(\W|$)/i, /\bfaw\b/i, /first person on scene/i, /\bfpos\b/i, /first response emergency care/i, /\bfrec\b/i];
export type Training = { title: string; expires: string | null; valid: boolean };
export type SiaFacts = { licenceType: string; licenceExpires: string | null; training: readonly Training[]; overseas: "none" | "needs_check" | "verified" };
export type Finding = { code: string; blocking: boolean; text: string };
export function siaChecks(f: SiaFacts, today: string): Finding[] {
  const out: Finding[] = [], live = f.training.filter((t) => t.valid && (!t.expires || t.expires >= today));
  const efawOk = live.some((t) => efawOrHigher.some((r) => r.test(t.title))), level3Ok = live.some((t) => !/emergency/i.test(t.title) && level3.some((r) => r.test(t.title)));
  const cp = /close protection/i.test(f.licenceType), dsSg = /door supervision|security guarding/i.test(f.licenceType);
  if (cp && !level3Ok) out.push({ code: "first-aid-l3", blocking: false, text: "Close protection needs a level 3 first aid qualification (such as First Aid at Work, FPOS or FREC) before refresher training and renewal." });
  else if (dsSg && !efawOk) out.push({ code: "first-aid-efaw", blocking: false, text: "Door supervisors and security guards need Emergency First Aid at Work, or higher, before refresher training and renewal." });
  const renewing = f.licenceExpires && days(today, f.licenceExpires) <= 120;
  if ((cp || dsSg) && renewing && !live.some((t) => /refresher|top.?up/i.test(t.title))) out.push({ code: "refresher", blocking: false, text: `Their licence runs out on ${f.licenceExpires}. Refresher training is needed before they can renew.` });
  if (f.overseas === "needs_check") out.push({ code: "overseas", blocking: true, text: "They lived abroad for six months or more in the last 10 years. An overseas criminal record check is needed before they can be deployed." });
  return out;
}
/** Six months or more continuously abroad in the last ten years means an overseas criminal record check. */
export function overseasCheckNeeded(periods: readonly { from: string; to: string }[], today: string): boolean {
  const since = addDays(today, -3653);
  return periods.some((p) => { const from = p.from < since ? since : p.from; return p.to >= since && days(from, p.to) >= 183; });
}

// ------------------------------------------------------------------------------------------------ ACS supply chain
export const employmentTypes = { paye: "Employed (PAYE)", director_paye: "Director paid through PAYE", subcontractor: "Through an approved subcontractor", psc_flagged: "Personal service company" } as const;
export type EmploymentType = keyof typeof employmentTypes;
/** ACS indicator 4.2.1: operatives paid through a personal service company are flagged. Indicator 2.4.1: security subcontractors should be ACS approved. */
export function acsFindings(f: { employmentType: EmploymentType; subcontractorAcs?: boolean | null }): Finding[] {
  const out: Finding[] = [];
  if (f.employmentType === "psc_flagged") out.push({ code: "acs-4.2.1", blocking: true, text: "Paid through a personal service company. The ACS payroll indicator (4.2.1) expects operatives to be paid through PAYE." });
  if (f.employmentType === "subcontractor" && f.subcontractorAcs === false) out.push({ code: "acs-2.4.1", blocking: false, text: "Supplied by a subcontractor that is not ACS approved (indicator 2.4.1)." });
  return out;
}

// ------------------------------------------------------------------------------------------------ RIDDOR 2013
export const riddorCategories = {
  fatal: { label: "A death", days: 0, reg: "Regulation 6" },
  specified_injury: { label: "A specified injury to a worker", days: 10, reg: "Regulation 4" },
  public_hospital: { label: "A member of the public taken to hospital", days: 10, reg: "Regulation 5" },
  dangerous_occurrence: { label: "A dangerous occurrence", days: 10, reg: "Regulation 7" },
  occupational_disease: { label: "An occupational disease", days: 10, reg: "Regulation 8" },
  over_7_day: { label: "A worker off for more than seven days", days: 15, reg: "Regulation 4(2)" },
} as const;
export type RiddorCategory = keyof typeof riddorCategories;
/** When the HSE must be told. Deaths are reported straight away; most others within 10 days; over-seven-day injuries within 15 days of the accident. */
export function riddorDeadline(category: RiddorCategory, occurredOn: string): { due: string; days: number; text: string } {
  const c = riddorCategories[category];
  return { due: addDays(occurredOn, c.days), days: c.days, text: c.days === 0 ? "Report to the HSE straight away, by phone" : `Report to the HSE by ${addDays(occurredOn, c.days)} (${c.days} days, ${c.reg})` };
}
/** Over seven consecutive days unable to do their normal work, not counting the day of the accident, but counting weekends and rest days. */
export const overSevenDays = (accidentOn: string, backOn: string | null, today: string) => days(accidentOn, backOn ?? today) - 1 > 7;

// ------------------------------------------------------------------------------------------------ Statutory Sick Pay
/** The weekly rate from April 2026. Change it each April; nothing else moves. */
export const sspWeeklyRate = { from: "2026-04-06", pounds: 123.25 };
/** From 6 April 2026: paid from the first day, no lower earnings limit, at the lower of the weekly rate or 80% of average weekly earnings. */
export function sspWeekly(averageWeeklyEarnings: number): number {
  return Math.round(Math.min(sspWeeklyRate.pounds, Math.max(0, averageWeeklyEarnings) * 0.8) * 100) / 100;
}
export function sspFor(averageWeeklyEarnings: number, sickDays: number, qualifyingDaysPerWeek: number): number {
  if (qualifyingDaysPerWeek < 1) return 0;
  return Math.round((sspWeekly(averageWeeklyEarnings) / qualifyingDaysPerWeek) * Math.max(0, sickDays) * 100) / 100;
}

// ------------------------------------------------------------------------------------------------ Employment Rights Act 2025
/** From 1 January 2027, unfair dismissal protection starts after six months' service; before that, two years. */
export function unfairDismissalProtected(startedOn: string, onDay: string): { protectedNow: boolean; from: string } {
  const sixMonths = addMonths(startedOn, 6), twoYears = addMonths(startedOn, 24), change = "2027-01-01";
  const protectedNow = onDay >= change ? onDay >= sixMonths : onDay >= twoYears;
  const from = twoYears < change ? twoYears : sixMonths > change ? sixMonths : change;
  return { protectedNow, from };
}
/** From 1 January 2027 employers must tell workers they may join a trade union. */
export const unionNoticeNeeded = (onDay: string) => onDay >= "2027-01-01";
/** Shift notice, for the rules still to come on short-notice changes and cancellations. The threshold and pay are settings, not law, until regulations say. */
export const shiftNoticeDefaults = { shortNoticeHours: 48, cancellationPayShare: 1 };
export function shiftNotice(changedAt: Date, startsAt: Date, hoursLong: number, hourlyRate: number, cancelled: boolean, s = shiftNoticeDefaults): { hours: number; short: boolean; payEstimate: number } {
  const hours = Math.max(0, Math.round(((+startsAt - +changedAt) / 3_600_000) * 10) / 10), short = hours < s.shortNoticeHours;
  return { hours, short, payEstimate: cancelled && short ? Math.round(hoursLong * hourlyRate * s.cancellationPayShare * 100) / 100 : 0 };
}
/** Guaranteed hours: someone whose last 12 weeks average well above their contract may be owed an offer of more hours. */
export function twelveWeekReview(weeklyHours: readonly number[], contracted: number, margin = 4): { average: number; flag: boolean } {
  const last = weeklyHours.slice(-12), average = last.length ? Math.round((last.reduce((a, b) => a + b, 0) / last.length) * 10) / 10 : 0;
  return { average, flag: last.length >= 12 && average >= contracted + margin };
}

// ------------------------------------------------------------------------------------------------ Working Time Regulations 1998
/** Where permanent presence (regulation 21(b)) lifts the 11 hours' daily rest, regulation 24 says equivalent compensatory rest is owed. */
export function compensatoryRest(shifts: readonly { start: Date; end: Date }[], minRestHours = 11): { owedHours: number; gaps: { after: Date; restHours: number; owed: number }[] } {
  const s = [...shifts].sort((a, b) => +a.start - +b.start), gaps: { after: Date; restHours: number; owed: number }[] = [];
  for (let i = 1; i < s.length; i += 1) {
    const rest = (+s[i].start - +s[i - 1].end) / 3_600_000;
    if (rest >= 0 && rest < minRestHours) gaps.push({ after: s[i - 1].end, restHours: Math.round(rest * 10) / 10, owed: Math.round((minRestHours - rest) * 10) / 10 });
  }
  return { owedHours: Math.round(gaps.reduce((a, g) => a + g.owed, 0) * 10) / 10, gaps };
}
