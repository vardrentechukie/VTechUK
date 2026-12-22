/**
 * The onboarding plan for a new employee: what has to happen, who owns it and when it is due, counted from the start date.
 * Steps marked mandatory must be complete before the employee can be activated and rostered. The rest (buddy, welcome, check-ins)
 * are good practice and never block deployment. Pure and deterministic.
 */
export type PlanStep = { order: number; step: string; mandatory: boolean; owner: string; dueDate: string | null; phase: "Before day one" | "Day one" | "First weeks" };

const DAY = 86_400_000;
const valid = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

const template: { step: string; mandatory: boolean; owner: string; offset: number; phase: PlanStep["phase"] }[] = [
  { step: "Personal information", mandatory: true, owner: "HR", offset: -7, phase: "Before day one" },
  { step: "Right to work", mandatory: true, owner: "HR", offset: -7, phase: "Before day one" },
  { step: "Vetting", mandatory: true, owner: "Compliance", offset: -7, phase: "Before day one" },
  { step: "Licensing", mandatory: true, owner: "Compliance", offset: -7, phase: "Before day one" },
  { step: "Employment contract", mandatory: true, owner: "HR", offset: -7, phase: "Before day one" },
  { step: "Payroll information", mandatory: true, owner: "Payroll", offset: -5, phase: "Before day one" },
  { step: "Buddy assigned", mandatory: false, owner: "Line manager", offset: -3, phase: "Before day one" },
  { step: "Equipment", mandatory: false, owner: "Operations", offset: -2, phase: "Before day one" },
  { step: "Induction", mandatory: true, owner: "Operations", offset: 0, phase: "Day one" },
  { step: "Activation", mandatory: true, owner: "HR", offset: 0, phase: "Day one" },
  { step: "First-week plan agreed", mandatory: false, owner: "Line manager", offset: 5, phase: "First weeks" },
  { step: "30-day check-in", mandatory: false, owner: "Line manager", offset: 30, phase: "First weeks" },
  { step: "60-day check-in", mandatory: false, owner: "Line manager", offset: 60, phase: "First weeks" },
  { step: "90-day check-in", mandatory: false, owner: "Line manager", offset: 90, phase: "First weeks" },
];

export const planStepNames = template.map((t) => t.step);

export function onboardingPlan(startDate: string | null | undefined): PlanStep[] {
  return template.map((t, i) => ({
    order: i + 1, step: t.step, mandatory: t.mandatory, owner: t.owner, phase: t.phase,
    dueDate: valid(startDate) ? new Date(Date.parse(`${startDate}T00:00:00Z`) + t.offset * DAY).toISOString().slice(0, 10) : null,
  }));
}
