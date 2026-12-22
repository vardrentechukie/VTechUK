import type { Issue } from "./pay-calc.ts";

/** A pay run is a draft until it is approved, and locked once the payroll provider has been given its figures. A locked run never changes: corrections go into the next run as attributable adjustments. */
export type RunStatus = "draft" | "approved" | "locked";
export const runTransitions: Record<RunStatus, readonly RunStatus[]> = { draft: ["approved"], approved: ["draft", "locked"], locked: [] };
export const canMove = (from: RunStatus, to: RunStatus) => runTransitions[from].includes(to);

/** Reasons a draft run cannot be approved yet. An empty list means it can. */
export function approvalBlockers(input: { lineCount: number; lines: { employeeName: string; issues: readonly Issue[] }[]; stale: boolean; approverId: string; calculatorId: string | null; requireSecondPerson: boolean }): string[] {
  const out: string[] = [];
  if (!input.lineCount) out.push("The run has no employees. Recalculate it, or approve timesheets first.");
  if (input.stale) out.push("Timesheets, allowances, expenses or deductions have changed since this run was calculated. Recalculate it first.");
  for (const line of input.lines) for (const issue of line.issues) if (issue.severity === "blocking") out.push(`${line.employeeName}: ${issue.message}`);
  if (input.requireSecondPerson && input.calculatorId && input.calculatorId === input.approverId) out.push("A different person must approve this run.");
  return out;
}
