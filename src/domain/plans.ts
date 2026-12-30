/**
 * Vardren's plans. Each is priced by active officers; office staff, supervisors and controllers are free. Prices are agreed with each customer
 * and shown to them from the organisation's price note, so the list prices here are only a guide for Vardren staff while they are tested.
 */
export const plans = [
  { id: "trial", label: "Trial", officers: 50, guide: "Free while you try it" },
  { id: "starter", label: "Starter", officers: 50, guide: "£149 a month" },
  { id: "professional", label: "Professional", officers: 100, guide: "£249 a month" },
  { id: "business", label: "Business", officers: 250, guide: "£499 a month" },
  { id: "enterprise", label: "Enterprise", officers: 500, guide: "£799 a month" },
] as const;
export type PlanId = (typeof plans)[number]["id"];
export const planIds = plans.map((p) => p.id) as [PlanId, ...PlanId[]];
export const planOf = (id: string) => plans.find((p) => p.id === id);
export const planLabel = (id: string) => planOf(id)?.label ?? id[0].toUpperCase() + id.slice(1);
