/**
 * Absence rules: certification, return-to-work and indicators for a manager's conversation.
 * Pure and deterministic. Indicators support a manager's judgement; they never decide an outcome for an individual,
 * and the thresholds below are defaults that a company's own absence policy overrides.
 * Dates are ISO calendar days compared as UTC days.
 */
export type AbsenceEpisode = { type: string; startDate: string; endDate: string | null };

export const SICKNESS_TYPES = ["Sickness", "Long-term sickness"] as const;
/** In the UK an employee may self-certify for the first 7 calendar days; a fit note is needed after that. */
export const SELF_CERTIFICATION_DAYS = 7;
export const LONG_TERM_DAYS = 28;
export const EPISODE_WINDOW_DAYS = 182;
export const EPISODE_TRIGGER = 3;
export const BRADFORD_WINDOW_DAYS = 364;
export const BRADFORD_BANDS = [{ from: 401, label: "Very high" }, { from: 201, label: "High" }, { from: 51, label: "Raised" }] as const;

const DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const valid = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(day(value));
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isSickness = (type: string) => (SICKNESS_TYPES as readonly string[]).includes(type);

/** Calendar days an absence covers, counting the first and last day. An absence with no end runs to `asOf`. */
export function absenceDays(a: Pick<AbsenceEpisode, "startDate" | "endDate">, asOf: string): number {
  if (!valid(a.startDate)) return 0;
  const end = valid(a.endDate) ? a.endDate : asOf;
  return Math.max(0, Math.round((day(end) - day(a.startDate)) / DAY) + 1);
}

export const certificationNeeded = (days: number): "self-certification" | "fit-note" => (days > SELF_CERTIFICATION_DAYS ? "fit-note" : "self-certification");

/**
 * What must be on the record before it moves on. Returns plain-English items; an empty list means it can move.
 * `certified` needs the right certificate for sickness; `closed` also needs a return-to-work interview.
 */
export function absenceBlockers(type: string, data: Record<string, unknown>, to: "certified" | "closed", asOf: string): string[] {
  const out: string[] = [];
  const startDate = String(data.startDate ?? "");
  const endDate = valid(data.endDate) ? data.endDate : valid(data.returnDate) ? isoOf(day(data.returnDate) - DAY) : null;
  if (isSickness(type)) {
    const days = absenceDays({ startDate, endDate }, asOf);
    if (certificationNeeded(days) === "fit-note") { if (!data.fitNote) out.push(`a fit note (the absence is ${days} days, so self-certification is not enough)`); }
    else if (!data.selfCert && !data.fitNote) out.push("self-certification");
  }
  if (to === "closed") {
    if (!valid(data.returnDate)) out.push("the date the employee returned");
    else if (valid(startDate) && day(data.returnDate) < day(startDate)) out.push("a return date that is not before the first day of absence");
    if (typeof data.returnNotes !== "string" || !data.returnNotes.trim()) out.push("the return-to-work interview notes");
  }
  return out;
}

export type AbsenceIndicators = {
  asOf: string;
  sicknessEpisodes6Months: number;
  sicknessDays12Months: number;
  bradford: { score: number; spells: number; days: number; band: string | null };
  longTerm: { current: boolean; days: number };
  flags: string[];
  note: string;
};

export function absenceIndicators(episodes: AbsenceEpisode[], asOf: string): AbsenceIndicators {
  const sick = episodes.filter((e) => isSickness(e.type) && valid(e.startDate) && e.startDate <= asOf);
  const clip = (e: AbsenceEpisode, from: string) => absenceDays({ startDate: e.startDate < from ? from : e.startDate, endDate: valid(e.endDate) && e.endDate < asOf ? e.endDate : asOf }, asOf);
  const overlaps = (e: AbsenceEpisode, from: string) => (valid(e.endDate) ? e.endDate : asOf) >= from;
  const from6 = isoOf(day(asOf) - (EPISODE_WINDOW_DAYS - 1) * DAY);
  const from12 = isoOf(day(asOf) - (BRADFORD_WINDOW_DAYS - 1) * DAY);
  const inSix = sick.filter((e) => overlaps(e, from6));
  const inYear = sick.filter((e) => overlaps(e, from12));
  const days = inYear.reduce((sum, e) => sum + clip(e, from12), 0);
  const score = inYear.length * inYear.length * days;
  const band = BRADFORD_BANDS.find((b) => score >= b.from)?.label ?? null;
  const current = sick.find((e) => !valid(e.endDate) || e.endDate >= asOf);
  const currentDays = current ? absenceDays(current, asOf) : 0;
  const longTerm = !!current && currentDays >= LONG_TERM_DAYS;
  const flags: string[] = [];
  if (inSix.length >= EPISODE_TRIGGER) flags.push(`${inSix.length} sickness absences in the last 6 months (a review point is ${EPISODE_TRIGGER} or more)`);
  if (band) flags.push(`Bradford factor ${score} (${band.toLowerCase()}) over the last 52 weeks`);
  if (longTerm) flags.push(`Current sickness absence has run ${currentDays} days; consider an occupational health referral and a welfare contact`);
  return {
    asOf, sicknessEpisodes6Months: inSix.length, sicknessDays12Months: days, bradford: { score, spells: inYear.length, days, band }, longTerm: { current: longTerm, days: currentDays }, flags,
    note: "These indicators prompt a supportive conversation. They are not a decision, they say nothing about the reason for an absence, and the company's own absence policy and any disability or health adjustments take precedence.",
  };
}
