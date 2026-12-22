/**
 * Leaving rules. Completing a leaver records them as left and removes their access, so it cannot happen early or with the loose ends open.
 * Pure and deterministic. Holiday pay and final pay are calculated by payroll, never here.
 */
const filled = (v: unknown) => typeof v === "string" && v.trim().length > 0;
const dayOk = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** What must be true before the leaver can be completed. An empty list means it can be. */
export function offboardingBlockers(data: Record<string, unknown>, today: string): string[] {
  const out: string[] = [];
  if (!dayOk(data.lastDay)) out.push("the last working day");
  else if (data.lastDay > today) out.push(`to wait until the last working day (${data.lastDay}), because completing removes their access`);
  if (!data.equipmentReturned) out.push("confirmation that equipment and uniform have been returned");
  if (!data.holidayPaid) out.push("confirmation that outstanding holiday has been settled");
  if (!filled(data.finalPay)) out.push("final payroll instructions");
  return out;
}
