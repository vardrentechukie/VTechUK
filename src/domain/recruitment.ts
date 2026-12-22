/**
 * Recruitment rules. Every decision about a person is made by a person; these rules only make sure the record of it is complete and fair.
 * A "do not progress" decision needs a job-related reason, a scorecard needs every criterion scored, and an offer cannot go out unconditional or incomplete.
 * Pure and deterministic. Nothing here scores, ranks or recommends a candidate.
 */
export const REJECTION_REASONS = [
  "Does not meet the essential requirements of the role",
  "Does not hold or cannot obtain the required SIA licence",
  "Cannot evidence the right to work in the UK",
  "Screening (BS 7858) could not be completed or was unsatisfactory",
  "Unable to meet the working pattern or location",
  "Another candidate was a stronger match for the role",
  "Withdrew from the process",
  "No response from the candidate",
  "Vacancy closed or filled",
] as const;

export const SCORE_CRITERIA = ["experience", "communication", "judgement", "fit"] as const;
const filled = (v: unknown) => typeof v === "string" && v.trim().length > 0;
const dayOk = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export function rejectionBlockers(data: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (!filled(data.rejectionReason) || !(REJECTION_REASONS as readonly string[]).includes(String(data.rejectionReason))) out.push("a reason from the list");
  return out;
}

/** An interview cannot be recorded as held until every criterion is scored 1 to 5 and the interviewer has given an overall view. */
export function scorecardBlockers(data: Record<string, unknown>): string[] {
  const out: string[] = [];
  const names: Record<string, string> = { experience: "experience", communication: "communication", judgement: "judgement", fit: "role fit" };
  for (const key of SCORE_CRITERIA) { const n = Number(data[key]); if (!Number.isInteger(n) || n < 1 || n > 5) out.push(`a ${names[key]} score from 1 to 5`); }
  if (!filled(data.total)) out.push("the interviewer's overall view");
  if (!filled(data.interviewers)) out.push("who interviewed");
  return out;
}

/** An offer needs the job, the pay, the start date and its conditions (checks, licence, references) before it can be sent. */
export function offerSendBlockers(data: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (!filled(data.jobTitle)) out.push("the job title");
  if (!filled(data.pay)) out.push("the pay offered");
  if (!dayOk(data.startDate)) out.push("the proposed start date");
  if (!filled(data.conditions)) out.push("the conditions of the offer (right to work, screening, licence, references)");
  return out;
}

const types: Record<string, "permanent" | "fixed-term" | "zero-hours" | "part-time" | "contractor"> = { Permanent: "permanent", "Fixed-term": "fixed-term", "Zero-hours": "zero-hours", "Part-time": "part-time", Contractor: "contractor" };
/** The employee details a hire can carry over from the accepted offer and the vacancy, so nothing is typed twice. */
export function hireDetails(offer: Record<string, unknown> | null, vacancy: Record<string, unknown> | null) {
  return {
    jobTitle: filled(offer?.jobTitle) ? String(offer!.jobTitle).trim() : filled(vacancy?.title) ? String(vacancy!.title).trim() : null,
    startDate: dayOk(offer?.startDate) ? String(offer!.startDate) : null,
    department: filled(vacancy?.department) ? String(vacancy!.department).trim() : null,
    employmentType: types[String(vacancy?.employmentType ?? "")] ?? "permanent",
  };
}
