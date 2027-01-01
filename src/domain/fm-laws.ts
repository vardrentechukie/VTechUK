/**
 * UK facilities management rules: statutory maintenance, water hygiene, F-Gas, permits to work and higher-risk buildings. Pure and tested.
 * Intervals are the usual statutory or guidance maxima; a competent person's written scheme can set shorter ones, and those take priority.
 */
import { addDays } from "./time.ts";

const addMonths = (day: string, months: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10); };

// ------------------------------------------------------------------------------------------------ Statutory maintenance
export type Regime = { id: string; label: string; law: string; every: { months?: number; days?: number }; note?: string };
export const regimes: readonly Regime[] = [
  { id: "loler-people", label: "Lifting equipment for people", law: "LOLER 1998", every: { months: 6 } },
  { id: "loler-loads", label: "Lifting equipment for loads", law: "LOLER 1998", every: { months: 12 } },
  { id: "puwer", label: "Work equipment inspection", law: "PUWER 1998", every: { months: 12 }, note: "Set by risk assessment." },
  { id: "gas", label: "Gas safety check", law: "Gas Safety (Installation and Use) Regulations 1998", every: { months: 12 }, note: "By a Gas Safe registered engineer." },
  { id: "eicr", label: "Fixed wiring (EICR)", law: "Electricity at Work Regulations 1989", every: { months: 60 }, note: "Five years for most commercial premises; shorter where the last report says." },
  { id: "tm44", label: "Air conditioning energy inspection (TM44)", law: "Energy Performance of Buildings Regulations 2012", every: { months: 60 }, note: "Systems over 12 kW." },
  { id: "fgas", label: "F-Gas leak check", law: "F-Gas Regulations", every: { months: 12 }, note: "Interval set by the CO2-equivalent charge." },
  { id: "legionella-ra", label: "Legionella risk assessment review", law: "ACOP L8 / HSG274", every: { months: 24 } },
  { id: "legionella-temps", label: "Sentinel outlet temperatures", law: "ACOP L8 / HSG274", every: { months: 1 } },
  { id: "fire-alarm", label: "Fire alarm test", law: "Regulatory Reform (Fire Safety) Order 2005", every: { days: 7 } },
  { id: "emergency-lighting", label: "Emergency lighting test", law: "Regulatory Reform (Fire Safety) Order 2005", every: { months: 1 } },
  { id: "fire-doors", label: "Fire door checks", law: "Fire Safety (England) Regulations 2022", every: { months: 3 }, note: "Quarterly for communal doors in buildings over 11 m." },
  { id: "sfg20", label: "Planned maintenance (SFG20 style)", law: "Good practice", every: { months: 12 } },
];
export const regimeOf = (id: string) => regimes.find((r) => r.id === id);
export const nextDue = (doneOn: string, every: Regime["every"]) => (every.days ? addDays(doneOn, every.days) : addMonths(doneOn, every.months ?? 12));
export type Rag = "overdue" | "due_soon" | "compliant" | "unknown";
export const ragWords: Record<Rag, [string, "bad" | "warn" | "good" | ""]> = { overdue: ["Overdue", "bad"], due_soon: ["Due within 30 days", "warn"], compliant: ["In date", "good"], unknown: ["Never done", "bad"] };
export function rag(dueOn: string | null, today: string, soonDays = 30): Rag {
  if (!dueOn) return "unknown";
  return dueOn < today ? "overdue" : dueOn <= addDays(today, soonDays) ? "due_soon" : "compliant";
}

// ------------------------------------------------------------------------------------------------ Water hygiene
/** HSG274: cold below 20°C, hot at least 50°C (55°C in healthcare), thermostatic mixing valves within the set range. */
export const waterLimits = { coldBelow: 20, hotAtLeast: 50, tmvFrom: 38, tmvTo: 43 };
export type Outlet = "cold" | "hot" | "tmv";
export function evaluateWaterTemp(outlet: Outlet, celsius: number, l = waterLimits): { compliant: boolean; rule: string } {
  if (outlet === "cold") return { compliant: celsius < l.coldBelow, rule: `Cold water must be below ${l.coldBelow}°C` };
  if (outlet === "hot") return { compliant: celsius >= l.hotAtLeast, rule: `Hot water must be at least ${l.hotAtLeast}°C` };
  return { compliant: celsius >= l.tmvFrom && celsius <= l.tmvTo, rule: `Mixed water must be between ${l.tmvFrom}°C and ${l.tmvTo}°C` };
}

// ------------------------------------------------------------------------------------------------ F-Gas
/** Global warming potentials used for the thresholds (AR4 values, as the regulations use). */
export const gwp = { R410A: 2088, R32: 675, R134a: 1430, R407C: 1774, R404A: 3922, R407F: 1825, R449A: 1397 } as const;
export type Refrigerant = keyof typeof gwp;
export function calculateFGas(refrigerant: Refrigerant, chargeKg: number, leakDetection: boolean): { co2eTonnes: number; intervalMonths: number | null; band: string } {
  const t = Math.round(((chargeKg * gwp[refrigerant]) / 1000) * 100) / 100;
  const [interval, band] = t < 5 ? [null, "Under 5 tonnes: no mandatory leak check"] : t < 50 ? [12, "5 to 50 tonnes"] : t < 500 ? [6, "50 to 500 tonnes"] : [3, "500 tonnes or more"];
  return { co2eTonnes: t, intervalMonths: interval === null ? null : leakDetection ? interval * 2 : interval, band };
}

// ------------------------------------------------------------------------------------------------ Permits to work
export const permitTypes = ["Hot works", "Working at height", "Confined space", "Electrical isolation", "Intrusive fabric"] as const;
export type PermitType = (typeof permitTypes)[number];
export type GateInput = {
  type: PermitType; today: string;
  contractor: { insuranceExpires: string | null; isSecurity: boolean; acsApproved: boolean; active: boolean } | null;
  rams: { status: string; validUntil: string | null } | null;
  fireWatch: boolean; isolationConfirmed: boolean; asbestosSignOff: boolean;
  /** High-risk asbestos recorded at the site without a refurbishment and demolition survey. */
  asbestosNeedsSurvey: boolean;
};
/** Every reason a permit must not go live. The server refuses activation while any remain; a person cannot override it. */
export function evaluatePermitGate(g: GateInput): string[] {
  const out: string[] = [];
  if (!g.contractor || !g.contractor.active) out.push("Choose an active contractor.");
  else {
    if (!g.contractor.insuranceExpires || g.contractor.insuranceExpires < g.today) out.push("The contractor's insurance has run out, or is not recorded.");
    if (g.contractor.isSecurity && !g.contractor.acsApproved) out.push("This security subcontractor is not ACS approved (indicator 2.4.1).");
  }
  if (!g.rams || g.rams.status !== "approved") out.push("The RAMS for this job have not been approved.");
  else if (g.rams.validUntil && g.rams.validUntil < g.today) out.push("The approved RAMS have run out.");
  if (g.type === "Hot works" && !g.fireWatch) out.push("Hot works need a fire watch confirmed.");
  if (g.type === "Electrical isolation" && !g.isolationConfirmed) out.push("Electrical work needs lock-out and tag-out confirmed.");
  if (g.type === "Intrusive fabric" && !g.asbestosSignOff) out.push("Intrusive work needs the asbestos register checked and signed off (CAR 2012).");
  if (g.type === "Intrusive fabric" && g.asbestosNeedsSurvey) out.push("High-risk asbestos is recorded here without a refurbishment and demolition survey.");
  return out;
}

// ------------------------------------------------------------------------------------------------ Work orders
export const priorities = { P1: { label: "P1 Emergency", hours: 2 }, P2: { label: "P2 Urgent", hours: 4 }, P3: { label: "P3 Standard", hours: 24 }, P4: { label: "P4 Routine", hours: 72 } } as const;
export type Priority = keyof typeof priorities;
export const slaDue = (created: Date, p: Priority) => new Date(+created + priorities[p].hours * 3_600_000);
export const workOrderFlow = { open: ["assigned", "in_progress", "closed"], assigned: ["in_progress", "open"], in_progress: ["awaiting_signoff", "assigned"], awaiting_signoff: ["closed", "in_progress"], closed: [] } as const;
export type WorkOrderStatus = keyof typeof workOrderFlow;
export const workOrderWords: Record<WorkOrderStatus, [string, string]> = { open: ["Open", "warn"], assigned: ["Assigned", "warn"], in_progress: ["In progress", "warn"], awaiting_signoff: ["Awaiting sign-off", "warn"], closed: ["Closed", "good"] };

// ------------------------------------------------------------------------------------------------ Building Safety Act 2022
/** Higher-risk building: at least 18 metres or seven storeys, with at least two residential units. */
export const isHigherRisk = (b: { heightMetres?: number | null; storeys?: number | null; residentialUnits?: number | null }) => ((b.heightMetres ?? 0) >= 18 || (b.storeys ?? 0) >= 7) && (b.residentialUnits ?? 0) >= 2;
export const goldenThread = ["Accountable person named", "Registered with the Building Safety Regulator", "Safety case report (s.85)", "Fire risk assessment (type 4)", "Secure information box with floor plans", "Flat entrance fire door checks", "Resident engagement strategy (s.91)"] as const;

// ------------------------------------------------------------------------------------------------ Asbestos
/** CAR 2012 material assessment scores run 2 to 12; with priority assessment, up to 24. 10 or more is high risk. */
export const asbestosRisk = (score: number) => (score >= 10 ? "high" : score >= 7 ? "medium" : score >= 5 ? "low" : "very low");
