import { parseCsv } from "./csv-in.ts";
import type { HolidayBasis } from "./pay-calc.ts";

/**
 * TUPE transfers. Employee liability information (ELI) arrives as a spreadsheet from the outgoing employer; this reads it, checks it, and
 * says what must be followed up. Nothing is dropped quietly: every problem row is reported with its line number.
 */
export type EliRow = { line: number; fullName: string; email: string; employeeNo: string; jobTitle: string; continuousServiceDate: string; protectedHourlyPence: number; holidayBasis: HolidayBasis; holidayBalanceMinutes: number; siaLicenceNumber: string; siaExpiry: string | null; bs7858CarriedOver: boolean; preTransferVettingRef: string; termsNotes: string };
export type EliError = { line: number; message: string };

const aliases: Record<string, string[]> = {
  fullName: ["full name", "name", "employee name"], email: ["email", "email address", "work email"], employeeNo: ["employee number", "employee no", "payroll number", "works number"],
  jobTitle: ["job title", "role", "position"], continuousServiceDate: ["continuous service date", "continuous service", "start date", "service date"],
  hourlyRate: ["hourly rate", "rate", "hourly pay", "pay rate"], holidayBasis: ["holiday basis", "holiday type"], holidayBalance: ["holiday balance hours", "holiday balance", "holiday hours"],
  siaLicence: ["sia licence number", "sia licence", "sia number", "licence number"], siaExpiry: ["sia expiry", "sia licence expiry", "licence expiry"],
  bs7858: ["bs 7858 carried over", "bs7858 carried over", "bs7858", "vetting carried over"], vettingRef: ["vetting reference", "pre-transfer vetting ref", "vetting ref"], terms: ["terms notes", "terms", "contract notes"],
};
const tidy = (s: string) => s.trim().toLowerCase().replace(/[_\s]+/g, " ");
/** A date as YYYY-MM-DD or DD/MM/YYYY, checked to be a real day. */
export function eliDate(v: string): string | null {
  const s = v.trim(), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) ?? (() => { const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); return d ? [s, d[3], d[2].padStart(2, "0"), d[1].padStart(2, "0")] : null; })();
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`, t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === iso ? iso : null;
}
const pounds = (v: string) => { const s = v.replace(/[£,\s]/g, ""); return /^\d{1,4}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null; };
const yes = (v: string) => /^(y|yes|true|1)$/i.test(v.trim());

export function parseEliCsv(text: string): { rows: EliRow[]; errors: EliError[] } {
  const grid = parseCsv(text).filter((r) => r.some((c) => c.trim()));
  if (!grid.length) return { rows: [], errors: [{ line: 1, message: "The file is empty." }] };
  const head = grid[0].map(tidy), col = (k: string) => head.findIndex((h) => aliases[k].includes(h));
  const at = Object.fromEntries(Object.keys(aliases).map((k) => [k, col(k)])) as Record<string, number>;
  const missing = ["fullName", "email", "continuousServiceDate", "hourlyRate"].filter((k) => at[k] < 0);
  if (missing.length) return { rows: [], errors: [{ line: 1, message: `Columns missing: ${missing.map((k) => aliases[k][0]).join(", ")}.` }] };
  const rows: EliRow[] = [], errors: EliError[] = [], seen = new Set<string>();
  grid.slice(1).forEach((r, i) => {
    const line = i + 2, get = (k: string) => (at[k] >= 0 ? (r[at[k]] ?? "").trim() : ""), bad = (message: string) => errors.push({ line, message });
    const fullName = get("fullName"), email = get("email").toLowerCase(), csd = eliDate(get("continuousServiceDate")), rate = pounds(get("hourlyRate"));
    const basisText = tidy(get("holidayBasis")), basis: HolidayBasis = /rolled/.test(basisText) ? "rolled_up_1207" : /irregular|accru/.test(basisText) ? "irregular_accrued" : "fixed";
    const balance = get("holidayBalance") ? Number(get("holidayBalance").replace(",", ".")) : 0, expiryText = get("siaExpiry"), expiry = expiryText ? eliDate(expiryText) : null;
    const before = errors.length;
    if (fullName.length < 2) bad("Name missing.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad(`Email "${email || "blank"}" is not valid.`); else if (seen.has(email)) bad(`${email} appears twice.`);
    if (!csd) bad(`Continuous service date "${get("continuousServiceDate") || "blank"}" is not a date. Use YYYY-MM-DD or DD/MM/YYYY.`);
    if (rate === null || rate < 1) bad(`Hourly rate "${get("hourlyRate") || "blank"}" is missing or not an amount in pounds.`);
    if (!Number.isFinite(balance) || balance < 0 || balance > 1000) bad("Holiday balance must be a number of hours.");
    if (expiryText && !expiry) bad(`SIA expiry "${expiryText}" is not a date.`);
    if (errors.length > before) return;
    seen.add(email);
    rows.push({ line, fullName, email, employeeNo: get("employeeNo"), jobTitle: get("jobTitle"), continuousServiceDate: csd!, protectedHourlyPence: rate!, holidayBasis: basis, holidayBalanceMinutes: Math.round(balance * 60), siaLicenceNumber: get("siaLicence").replace(/\s/g, ""), siaExpiry: expiry, bs7858CarriedOver: yes(get("bs7858")), preTransferVettingRef: get("vettingRef"), termsNotes: get("terms").slice(0, 2000) });
  });
  return { rows, errors };
}

export type TupeTransfer = { transferDate: string; eliReceivedOn: string | null; consultationStartedOn: string | null };
export type TupeReadiness = { ready: boolean; blockers: string[]; warnings: string[]; followUps: { email: string; what: string }[] };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/**
 * Whether a transfer can be completed, and what to follow up. Missing vetting never blocks silently: it becomes a follow-up for each person.
 * The outgoing employer must give ELI at least 28 days before the transfer (TUPE 2006, regulation 11).
 */
export function validateTupeReadiness(t: TupeTransfer, employees: readonly Pick<EliRow, "email" | "fullName" | "continuousServiceDate" | "protectedHourlyPence" | "siaLicenceNumber" | "siaExpiry" | "bs7858CarriedOver" | "holidayBasis">[], minimumPence?: number): TupeReadiness {
  const blockers: string[] = [], warnings: string[] = [], followUps: TupeReadiness["followUps"] = [];
  if (!employees.length) blockers.push("No employees have been imported.");
  if (!t.eliReceivedOn) blockers.push("Record when the employee liability information was received.");
  else if (daysBetween(t.eliReceivedOn, t.transferDate) < 28) warnings.push("The employee liability information arrived less than 28 days before the transfer. Record this with the outgoing employer.");
  if (!t.consultationStartedOn) blockers.push("Record when consultation with the affected employees began.");
  for (const e of employees) {
    if (!e.continuousServiceDate) blockers.push(`${e.fullName}: continuous service date missing.`);
    else if (e.continuousServiceDate > t.transferDate) blockers.push(`${e.fullName}: continuous service starts after the transfer date.`);
    if (!(e.protectedHourlyPence > 0)) blockers.push(`${e.fullName}: protected hourly rate missing.`);
    else if (minimumPence && e.protectedHourlyPence < minimumPence) warnings.push(`${e.fullName}: the protected rate is below the National Living Wage. TUPE does not allow paying below the legal minimum.`);
    if (e.holidayBasis === "rolled_up_1207") warnings.push(`${e.fullName}: rolled-up holiday pay carries over only if they work irregular hours or part of the year.`);
    if (!e.siaLicenceNumber) followUps.push({ email: e.email, what: "SIA licence number missing: check the register before any licensable shift." });
    else if (e.siaExpiry && e.siaExpiry < t.transferDate) followUps.push({ email: e.email, what: "SIA licence runs out before the transfer." });
    if (!e.bs7858CarriedOver) followUps.push({ email: e.email, what: "BS 7858 screening not carried over: complete screening." });
  }
  return { ready: !blockers.length, blockers, warnings, followUps };
}
