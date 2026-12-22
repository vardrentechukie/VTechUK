/** Recurring jobs the app server runs itself. Listed here so a job that never reports still shows up as "never ran". */
export const knownJobs = [
  { job: "lone-worker-sweep", label: "Lone-worker check", everySeconds: 60, safety: true },
  { job: "duty-sweep", label: "Book-on and check-call check", everySeconds: 60, safety: true },
  { job: "candidate-retention", label: "Candidate retention", everySeconds: 3600, safety: false },
  { job: "policy-reminders", label: "Policy reminders", everySeconds: 3600, safety: false },
] as const;
export type KnownJob = (typeof knownJobs)[number]["job"];

export type JobRow = { job: string; last_success_at: string | null; last_failure_at: string | null; last_started_at: string | null; expected_every_seconds: number };
export type JobHealth = "ok" | "late" | "failing" | "never";

/**
 * "never": it has not reported. "failing": its latest run failed. "late": it has not succeeded within three times its usual gap
 * (and at least two minutes), for example because the app server stopped. Otherwise "ok".
 */
export function jobHealth(row: JobRow | null, now: number): JobHealth {
  if (!row || (!row.last_success_at && !row.last_failure_at)) return "never";
  const success = row.last_success_at ? Date.parse(row.last_success_at) : -Infinity;
  const failure = row.last_failure_at ? Date.parse(row.last_failure_at) : -Infinity;
  if (failure > success) return "failing";
  const grace = Math.max(row.expected_every_seconds * 3, 120) * 1000;
  return now - success > grace ? "late" : "ok";
}
