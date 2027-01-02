/**
 * Pay by exception: a finished shift that matches its plan is approved automatically, so supervisors only look at the ones that do not.
 * Any doubt keeps it for a person to check, with the reasons.
 */
export type ShiftForApproval = { startedAt: Date | null; finishedAt: Date | null; scheduledMinutes: number; workedMinutes: number; breakMinutes: number; plannedBreakMinutes: number; overtime: boolean; adHoc: boolean; openIncident: boolean; geofenceOk: boolean | null; missedLoneChecks: number; startReview: string | null };
export type SiteApprovalRule = { autoApprove: boolean; toleranceMinutes: number; requireGeofence: boolean };
export function evaluateShiftAutoApproval(s: ShiftForApproval, rule: SiteApprovalRule): { autoApprove: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!rule.autoApprove) reasons.push("This site does not approve shifts automatically.");
  if (!s.startedAt || !s.finishedAt) reasons.push("Clock-in or clock-out is missing.");
  if (Math.abs(s.workedMinutes - s.scheduledMinutes) > rule.toleranceMinutes) reasons.push(`Worked ${s.workedMinutes} minutes against ${s.scheduledMinutes} planned, more than ${rule.toleranceMinutes} minutes out.`);
  if (rule.requireGeofence && s.geofenceOk !== true) reasons.push(s.geofenceOk === false ? "Clocked in away from the site." : "Clock-in location was not checked.");
  if (s.overtime) reasons.push("Marked as overtime.");
  if (s.adHoc) reasons.push("Unplanned cover.");
  if (s.openIncident) reasons.push("An incident from this shift is still open.");
  if (s.breakMinutes !== s.plannedBreakMinutes) reasons.push(`Break of ${s.breakMinutes} minutes against ${s.plannedBreakMinutes} planned.`);
  if (s.missedLoneChecks > 0) reasons.push(`${s.missedLoneChecks} lone-worker check-in${s.missedLoneChecks === 1 ? " was" : "s were"} missed.`);
  if (s.startReview && s.startReview !== "accepted") reasons.push("The clock-in is waiting for a supervisor.");
  return { autoApprove: reasons.length === 0, reasons };
}
