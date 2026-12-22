/**
 * How long candidate records are kept. Unsuccessful candidates are kept for 6 months after the outcome, then erased.
 * The talent pool is for people who have given explicit, recorded, opt-in consent: up to 12 months, renewable, withdrawable
 * at any time, never assumed from an application. A legal hold stops erasure. Defaults to be confirmed with a data protection adviser.
 */
export const UNSUCCESSFUL_MONTHS = 6;
export const POOL_MONTHS = 12;
export const CONSENT_EVIDENCE = ["Written (email or form)", "Verbal, noted at the time"] as const;
/** Statuses that are still being decided. The clock only starts when a person is not progressed. */
const LIVE = new Set(["applied", "screening", "interview", "offer", "vetting"]);

export function addMonths(day: string, months: number): string {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  const month = d.getUTCMonth() + months, target = new Date(Date.UTC(d.getUTCFullYear(), month, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return target.toISOString().slice(0, 10);
}

export type Retention = {
  status: string; outcomeAt: string | null; legalHold: boolean;
  consentAt: string | null; consentEvidence: string | null; withdrawnAt: string | null; poolUntil: string | null;
};
export type RetentionDecision = { action: "keep" | "erase" | "leave-pool"; reason: string; dueOn: string | null };

/** Consent counts only if it was recorded with evidence, has not been withdrawn since, and has not run out. */
export function consentValid(r: Pick<Retention, "consentAt" | "consentEvidence" | "withdrawnAt" | "poolUntil">, today: string): boolean {
  if (!r.consentAt || !r.consentEvidence || !r.poolUntil) return false;
  if (r.withdrawnAt && r.withdrawnAt >= r.consentAt) return false;
  return r.poolUntil >= today;
}

export function retentionDecision(r: Retention, today: string): RetentionDecision {
  if (r.status === "hired") return { action: "keep", reason: "Hired: the employee record applies.", dueOn: null };
  if (LIVE.has(r.status)) return { action: "keep", reason: "Still being considered.", dueOn: null };
  const due = r.outcomeAt ? addMonths(r.outcomeAt, UNSUCCESSFUL_MONTHS) : null;
  if (r.legalHold) return { action: "keep", reason: "Legal hold: not erased until it is lifted.", dueOn: due };
  if (r.status === "talent-pool" && consentValid(r, today)) return { action: "keep", reason: "Talent pool with current consent.", dueOn: r.poolUntil };
  if (!due) return { action: "keep", reason: "No outcome date recorded, so the clock has not started. Set one.", dueOn: null };
  if (today >= due) return { action: "erase", reason: r.status === "talent-pool" ? "Consent missing, withdrawn or expired and the 6 months have passed." : "6 months since the outcome.", dueOn: due };
  if (r.status === "talent-pool") return { action: "leave-pool", reason: "Consent missing, withdrawn or expired: back to unsuccessful.", dueOn: due };
  return { action: "keep", reason: "Within 6 months of the outcome.", dueOn: due };
}

/** Consent runs for 12 months from the day it is recorded or renewed. */
export const poolUntilFor = (consentAt: string) => addMonths(consentAt, POOL_MONTHS);

/** What a person may be told about a candidate pool decision when it is moved into the pool. */
export function poolBlockers(r: Pick<Retention, "consentAt" | "consentEvidence" | "withdrawnAt" | "poolUntil">, today: string): string[] {
  const out: string[] = [];
  if (!r.consentAt) out.push("Record the date the candidate agreed to be kept in the talent pool.");
  if (!r.consentEvidence) out.push("Record how consent was given.");
  if (r.consentAt && r.withdrawnAt && r.withdrawnAt >= r.consentAt) out.push("Consent was withdrawn. Record fresh consent to add them again.");
  if (r.consentAt && r.consentEvidence && !consentValid({ ...r, poolUntil: r.poolUntil ?? poolUntilFor(r.consentAt) }, today) && !(r.withdrawnAt && r.withdrawnAt >= r.consentAt)) out.push("Consent has run out. Record that the candidate has renewed it.");
  return out;
}

/** The data change a status move makes to the retention clock: starts when someone is not progressed, restarts if they are reconsidered. */
export function outcomePatch(to: string, data: Record<string, unknown>, today: string): Record<string, unknown> {
  if (to === "rejected" || (to === "talent-pool" && !data.outcomeAt)) return { outcomeAt: data.outcomeAt && to !== "rejected" ? data.outcomeAt : today };
  if (to === "screening") return { outcomeAt: null };
  return {};
}
