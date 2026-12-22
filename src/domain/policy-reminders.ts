/**
 * When to remind someone to acknowledge a policy. Defaults: first reminder 7 days after the policy version was issued,
 * then weekly, at most 3 reminders, then the line manager is told once. Nobody is reminded once they have acknowledged,
 * while they are on approved leave, or after they have left. Pure and deterministic: the sweep only asks "what is due now".
 */
export type ReminderRules = { firstAfterDays: number; everyDays: number; max: number };
export const DEFAULT_RULES: ReminderRules = { firstAfterDays: 7, everyDays: 7, max: 3 };

const whole = (value: unknown, fallback: number, min: number, max: number) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
/** Reads optional per-policy settings and falls back to the defaults for anything missing or out of range. */
export const reminderRules = (raw: { reminderFirstDays?: unknown; reminderEveryDays?: unknown; reminderMax?: unknown } | null | undefined): ReminderRules => ({
  firstAfterDays: whole(raw?.reminderFirstDays, DEFAULT_RULES.firstAfterDays, 1, 90),
  everyDays: whole(raw?.reminderEveryDays, DEFAULT_RULES.everyDays, 1, 90),
  max: whole(raw?.reminderMax, DEFAULT_RULES.max, 1, 10),
});

export type ReminderInput = {
  issuedAt: string; now: string; rules: ReminderRules;
  acknowledged: boolean; active: boolean; onApprovedLeave: boolean;
  remindersSent: number; lastReminderAt: string | null; escalated: boolean;
};
export type ReminderAction = "none" | "remind" | "escalate";
const DAY = 86_400_000;

export function nextReminderAction(input: ReminderInput): ReminderAction {
  if (input.acknowledged || !input.active || input.onApprovedLeave) return "none";
  const now = Date.parse(input.now), issued = Date.parse(input.issuedAt);
  if (!Number.isFinite(now) || !Number.isFinite(issued)) return "none";
  if (input.remindersSent < input.rules.max) {
    const due = input.remindersSent === 0 || !input.lastReminderAt ? issued + input.rules.firstAfterDays * DAY : Date.parse(input.lastReminderAt) + input.rules.everyDays * DAY;
    return now >= due ? "remind" : "none";
  }
  if (input.escalated) return "none";
  const last = input.lastReminderAt ? Date.parse(input.lastReminderAt) : issued;
  return now >= last + input.rules.everyDays * DAY ? "escalate" : "none";
}

/** Fixed per policy version and person, so a second sweep running at the same moment cannot create a second state record. */
export const reminderReference = (policyReference: string, version: string, employeeNumber: string) => `PRM-${policyReference}-v${version.replace(/[^A-Za-z0-9.]+/g, "_")}-${employeeNumber}`.slice(0, 120);
