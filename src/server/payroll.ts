import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { z } from "zod";
import { amountForMinutes, calculateLine, fingerprint, pickRate, poundsToPence, type Issue, type PayElement, type RateRecord } from "@/domain/pay-calc";
import { bankHolidays, type Region } from "@/domain/bank-holidays";
import { holidayHours, wageRatesOn } from "@/domain/minimum-wage";
import { premiumMinutes, type PremiumRules } from "@/domain/premiums";
import { approvalBlockers, canMove } from "@/domain/pay-run";
import { formatHours, formatPence } from "@/domain/payroll-math";
import { toCsv } from "@/domain/csv-out";
import { localParts, addDays, dateText, fromLondon } from "@/domain/time";
import { action, inTenant, newReference } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify } from "./notify";
import { need, needRecentSignIn, type Principal } from "./principal";

export type Line = { name: string; employeeNo: string; /** Holiday built up, for people whose hours are irregular. */ holidayHours: number; elements: PayElement[]; issues: Issue[]; regularMinutes: number; overtimeMinutes: number; grossPence: number; reimbursementPence: number; deductionPence: number; shiftIds: string[]; itemIds: string[] };
export type RunRow = { id: string; reference: string; period_start: string; period_end: string; status: "draft" | "approved" | "locked"; calculated_by: string | null; approved_by: string | null; updated_at: Date };
const runSelect = "select id, reference, to_char(period_start, 'YYYY-MM-DD') as period_start, to_char(period_end, 'YYYY-MM-DD') as period_end, status, calculated_by, approved_by, updated_at from pay_runs";

/** Works out gross pay from approved hours and approved pay items not yet paid. Tax, National Insurance and pension are the payroll provider's job. */
async function calculate(db: PoolClient, run: Pick<RunRow, "period_start" | "period_end">, settings: Record<string, unknown>): Promise<Map<string, Line>> {
  const shifts = (await db.query("select id, person_id, site_id, starts_at, worked_minutes, overtime, coalesce(greatest(started_at, starts_at), starts_at) as began, coalesce(finished_at, ends_at) as ended from shifts where status = 'approved' and starts_at >= $1 and starts_at < $2 order by starts_at", [fromLondon(run.period_start, "00:00"), fromLondon(addDays(run.period_end, 1), "00:00")])).rows;
  const items = (await db.query("select id, kind, reference, title, person_id, data from items where kind in ('allowance', 'expense', 'deduction') and status = 'approved' and data->>'onDate' <= $1 order by reference", [run.period_end])).rows;
  const rates: RateRecord[] = (await db.query("select id, reference, scope, person_id, job_title, site_id, hourly_pence, overtime_multiplier, night_multiplier, weekend_multiplier, holiday_multiplier, to_char(starts_on, 'YYYY-MM-DD') as day, active from pay_rates")).rows.map((r) => ({ id: r.id, reference: r.reference, scope: r.scope, employeeId: r.person_id, role: r.job_title, siteId: r.site_id, hourly: r.hourly_pence / 100, overtimeMultiplier: r.overtime_multiplier, premiums: { night: r.night_multiplier, weekend: r.weekend_multiplier, holiday: r.holiday_multiplier }, from: r.day, status: r.active ? "active" : "ended" }));
  const people = (await db.query("select id, display_name, job_title, employee_no from people")).rows;
  const taken = (await db.query("select person_id, (data->>'hours')::numeric as hours from items where kind = 'leave' and status = 'approved' and data->>'leaveType' = 'Annual leave' and data->>'startDate' between $1 and $2", [run.period_start, run.period_end])).rows as { person_id: string; hours: string }[];
  const region = (settings.region ?? "england-and-wales") as Region, year = Number(run.period_start.slice(0, 4));
  const rules: PremiumRules = { nightFrom: String(settings.nightFrom ?? "23:00"), nightTo: String(settings.nightTo ?? "06:00"), holidays: new Set([...bankHolidays(year, region), ...bankHolidays(year + 1, region), ...((settings.extraHolidays as string[] | undefined) ?? [])]) };
  const floor = wageRatesOn(run.period_start), money = (pence: number) => `£${formatPence(pence)}`;
  const out = new Map<string, Line>();
  for (const person of people) {
    const own = shifts.filter((s) => s.person_id === person.id), extra = items.filter((i) => i.person_id === person.id);
    if (!own.length && !extra.length) continue;
    const of = (kind: string) => extra.filter((i) => i.kind === kind).map((i) => ({ id: i.id, reference: i.reference, label: i.title, amountPence: poundsToPence(String(i.data.amount), i.reference) }));
    const minutes = (list: typeof own) => list.reduce((n, s) => n + s.worked_minutes, 0);
    const total = minutes(own), who = { id: person.id, jobTitle: person.job_title || null };
    // Each shift is paid at the rate for its own day and site, so one person can have several rates in a period.
    const groups = new Map<string, { rate: ReturnType<typeof pickRate>; shifts: typeof own }>();
    for (const sh of own) { const r = pickRate(rates, who, localParts(sh.starts_at).date, sh.site_id); const k = r?.id ?? "none"; groups.set(k, { rate: r, shifts: [...(groups.get(k)?.shifts ?? []), sh] }); }
    if (!groups.size) groups.set("none", { rate: pickRate(rates, who, run.period_end), shifts: [] });
    const parts = [...groups.values()].map((g, n) => {
      const higher = new Map<string, { label: string; percent: number; minutes: number }>(), got = minutes(g.shifts), extraTime = minutes(g.shifts.filter((x) => x.overtime));
      if (g.rate) for (const sh of g.shifts.filter((x) => !x.overtime)) for (const x of premiumMinutes(sh.began, sh.ended, sh.worked_minutes, g.rate.premiums, rules)) higher.set(x.label, { ...x, minutes: x.minutes + (higher.get(x.label)?.minutes ?? 0) });
      const label = groups.size > 1 && g.rate ? ` at ${g.rate.reference}` : "";
      return { rate: g.rate, minutes: got, line: calculateLine({ premium: [...higher.values()], timesheets: g.shifts.length ? [{ id: `${person.id}-${n}`, reference: `${g.shifts.length} approved shift${g.shifts.length === 1 ? "" : "s"}${label}`, hours: got / 60, overtimeHours: extraTime / 60 }] : [],
        rate: g.rate, allowances: n === 0 ? of("allowance") : [], expenses: n === 0 ? of("expense") : [], deductions: n === 0 ? of("deduction") : [], adjustments: [], newId: randomUUID }) };
    });
    const line = { elements: parts.flatMap((x) => x.line.elements), issues: [...new Map(parts.flatMap((x) => x.line.issues).map((x) => [x.message, x])).values()], regularMinutes: parts.reduce((n, x) => n + x.line.regularMinutes, 0), overtimeMinutes: parts.reduce((n, x) => n + x.line.overtimeMinutes, 0), grossPence: parts.reduce((n, x) => n + x.line.grossPence, 0), reimbursementPence: parts.reduce((n, x) => n + x.line.reimbursementPence, 0), deductionPence: parts.reduce((n, x) => n + x.line.deductionPence, 0) };
    for (const { rate, minutes: got } of parts) if (rate && floor && got) {
      if (rate.ratePence < floor.under21) line.issues.push({ severity: "blocking", message: `${money(rate.ratePence)} an hour (${rate.reference}) is below the minimum wage for any adult, which is ${money(floor.under21)}.` });
      else if (rate.ratePence < floor.adult) line.issues.push({ severity: "warning", message: `${money(rate.ratePence)} an hour (${rate.reference}) is below the National Living Wage of ${money(floor.adult)}. It is only lawful if they were under 21 or an apprentice in this period.` });
    }
    // Higher rates for nights, weekends and overtime do not count towards the minimum wage. Some deductions reduce it.
    const basic = parts.reduce((n, x) => n + (x.rate ? amountForMinutes(x.minutes, x.rate.ratePence) : 0), 0);
    if (floor && total && line.deductionPence && Math.floor(((basic - line.deductionPence) * 60) / total) < floor.adult) line.issues.push({ severity: "warning", message: `After deductions they are paid less than the National Living Wage of ${money(floor.adult)} an hour. Check that each deduction is one the law allows to do that.` });
    const off = taken.filter((l) => l.person_id === person.id).reduce((n, l) => n + Number(l.hours), 0);
    if (off) line.issues.push({ severity: "warning", message: `They have ${off} hours of annual leave starting in this period. Holiday pay is not worked out here: add it as an allowance, or let your payroll provider do it.` });
    out.set(person.id, { name: person.display_name, employeeNo: person.employee_no, holidayHours: holidayHours(total), elements: line.elements, issues: line.issues, regularMinutes: line.regularMinutes, overtimeMinutes: line.overtimeMinutes, grossPence: line.grossPence, reimbursementPence: line.reimbursementPence, deductionPence: line.deductionPence, shiftIds: own.map((s) => s.id), itemIds: extra.map((i) => i.id) });
  }
  return out;
}
const mark = (l: Line) => fingerprint(l) + JSON.stringify([l.shiftIds, l.itemIds]);
async function saveLines(db: PoolClient, p: Principal, run: RunRow) {
  await db.query("delete from pay_lines where pay_run_id = $1", [run.id]);
  for (const [person, line] of await calculate(db, run, p.settings)) await db.query("insert into pay_lines (organisation_id, pay_run_id, person_id, line, fingerprint) values ($1, $2, $3, $4, $5)", [p.organisationId, run.id, person, JSON.stringify(line), mark(line)]);
  await db.query("update pay_runs set calculated_by = $2, updated_at = now() where id = $1", [run.id, p.id]);
}
async function load(db: PoolClient, id: string, lock = false): Promise<RunRow> {
  const run = (await db.query<RunRow>(`${runSelect} where id = $1${lock ? " for update" : ""}`, [id])).rows[0];
  if (!run) throw notFoundError("That pay run");
  return run;
}
const lines = async (db: PoolClient, run: string) => (await db.query("select person_id, line, fingerprint from pay_lines where pay_run_id = $1 order by line->>'name'", [run])).rows as { person_id: string; line: Line; fingerprint: string }[];

export const listRuns = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "payroll.manage", "payroll");
  const runs = (await db.query<RunRow & { people: number; gross: string }>(`select r.*, (select count(*)::int from pay_lines l where l.pay_run_id = r.id) as people, (select coalesce(sum((line->>'grossPence')::bigint), 0) from pay_lines l where l.pay_run_id = r.id) as gross from (${runSelect}) r order by period_start desc`)).rows;
  const rates = (await db.query("select r.id, r.reference, r.scope, r.job_title, s.name as site, r.hourly_pence, r.overtime_multiplier, r.night_multiplier, r.weekend_multiplier, r.holiday_multiplier, to_char(r.starts_on, 'YYYY-MM-DD') as starts_on, r.active, x.display_name as who from pay_rates r left join people x on x.id = r.person_id left join sites s on s.id = r.site_id order by r.active desc, r.scope, r.starts_on desc")).rows as { id: string; reference: string; scope: string; job_title: string | null; site: string | null; hourly_pence: number; overtime_multiplier: string | null; night_multiplier: string | null; weekend_multiplier: string | null; holiday_multiplier: string | null; starts_on: string; active: boolean; who: string | null }[];
  return { runs, rates };
});
export const runDetail = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  need(p, "payroll.manage", "payroll");
  const run = await load(db, id);
  return { run, lines: await lines(db, id) };
});
const period = z.object({ from: z.iso.date(), to: z.iso.date() }).refine((v) => v.to >= v.from, { path: ["to"], message: "The last day must be after the first" });
const create = action(period, async ({ p, db, audit }, i) => {
  need(p, "payroll.manage", "payroll");
  const reference = await newReference(db, "pay_runs", "PAY");
  const { rows } = await db.query("insert into pay_runs (organisation_id, reference, period_start, period_end) values ($1, $2, $3, $4) returning id", [p.organisationId, reference, i.from, i.to]);
  await saveLines(db, p, await load(db, rows[0].id, true));
  await audit("pay_run.created", { type: "pay_run", id: rows[0].id }, i);
  return { id: rows[0].id };
});
const recalculate = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "payroll.manage", "payroll");
  const run = await load(db, id, true);
  if (run.status !== "draft") throw new HttpError(409, "Only a draft run can be recalculated");
  await saveLines(db, p, run);
  await audit("pay_run.recalculated", { type: "pay_run", id });
});
const move = action(z.object({ id: z.uuid(), to: z.enum(["draft", "approved", "locked"]) }), async ({ p, db, audit }, { id, to }) => {
  need(p, "payroll.manage", "payroll");
  needRecentSignIn(p);
  const run = await load(db, id, true);
  if (!canMove(run.status, to)) throw new HttpError(409, "That pay run cannot move to that state from here");
  if (to !== "draft") {
    // Lock what is being paid, then make sure it is still what was calculated.
    await db.query("select 1 from shifts where status = 'approved' for update");
    await db.query("select 1 from items where kind in ('allowance', 'expense', 'deduction') and status = 'approved' for update");
    const now = await calculate(db, run, p.settings), saved = await lines(db, id);
    const stale = now.size !== saved.length || saved.some((s) => !now.has(s.person_id) || mark(now.get(s.person_id)!) !== s.fingerprint);
    const blockers = approvalBlockers({ lineCount: saved.length, lines: saved.map((s) => ({ employeeName: s.line.name, issues: s.line.issues })), stale, approverId: p.id, calculatorId: to === "approved" ? run.calculated_by : null, requireSecondPerson: true });
    if (blockers.length) throw new HttpError(409, blockers.join(" "));
    if (to === "locked") {
      await db.query("update shifts set status = 'paid' where id = any($1::uuid[])", [saved.flatMap((s) => s.line.shiftIds)]);
      await db.query("update items set status = 'paid', version = version + 1, updated_at = now() where id = any($1::uuid[])", [saved.flatMap((s) => s.line.itemIds)]);
      await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) select organisation_id, id, version, title, data, status, $2, $3 from items where id = any($1::uuid[])", [saved.flatMap((s) => s.line.itemIds), p.id, `Included in ${run.reference}`]);
      await notify(db, p.organisationId, saved.map((s) => s.person_id), { title: "Your pay statement is ready", href: "/field/me" });
    }
  }
  await db.query("update pay_runs set status = $2, approved_by = $3, updated_at = now() where id = $1", [id, to, to === "draft" ? null : to === "approved" ? p.id : run.approved_by]);
  await audit("pay_run.moved", { type: "pay_run", id }, { from: run.status, to });
});
const multiplier = z.string().trim().regex(/^([1-5](\.\d{1,2})?)?$/, "Use a number between 1 and 5, such as 1.5").default("");
export const rate = action(z.object({ nightMultiplier: multiplier, weekendMultiplier: multiplier, holidayMultiplier: multiplier, scope: z.enum(["Default", "Role", "Employee", "Site"]), personId: z.uuid().nullish().or(z.literal("").transform(() => null)), siteId: z.uuid().nullish().or(z.literal("").transform(() => null)), jobTitle: z.string().trim().max(100).default(""), siteJobTitle: z.string().trim().max(100).default(""), hourly: z.string(), overtimeMultiplier: multiplier, startsOn: z.iso.date() }), async ({ p, db, audit }, i) => {
  need(p, "payroll.manage", "payroll");
  needRecentSignIn(p);
  if (i.scope === "Employee" && !i.personId) throw new HttpError(400, "Choose the person");
  if (i.scope === "Role" && !i.jobTitle) throw new HttpError(400, "Give the job title this rate is for");
  if (i.scope === "Site" && !i.siteId) throw new HttpError(400, "Choose the site");
  if (i.scope === "Site" && !p.siteIds.includes(i.siteId!)) throw refuse("You do not cover that site");
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(i.hourly.trim())) throw new HttpError(400, "Enter an hourly rate in pounds, for example 13.75");
  const reference = await newReference(db, "pay_rates", "RATE");
  const { rows } = await db.query("insert into pay_rates (organisation_id, reference, scope, person_id, job_title, hourly_pence, overtime_multiplier, starts_on, night_multiplier, weekend_multiplier, holiday_multiplier, site_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id", [p.organisationId, reference, i.scope, i.scope === "Employee" ? i.personId : null, i.scope === "Role" ? i.jobTitle : i.scope === "Site" && i.siteJobTitle ? i.siteJobTitle : null, poundsToPence(i.hourly, "Hourly rate"), i.overtimeMultiplier || null, i.startsOn, i.nightMultiplier || null, i.weekendMultiplier || null, i.holidayMultiplier || null, i.scope === "Site" ? i.siteId : null]);
  await audit("pay_rate.created", { type: "pay_rate", id: rows[0].id }, { scope: i.scope, reference });
});
export const payrollActions = { "pay.create": create, "pay.recalculate": recalculate, "pay.move": move, "pay.rate": rate };

/** Gross figures for the payroll provider. Available once the run is approved. */
export type PayrollFormat = "totals" | "lines" | "brightpay" | "sage";
export const payrollCsv = (p: Principal, id: string, format: PayrollFormat = "totals") => inTenant(p, async ({ db, audit }) => {
  const detailed = format === "lines";
  need(p, "payroll.manage", "payroll");
  const run = await load(db, id);
  if (run.status === "draft") throw new HttpError(409, "Approve the run before exporting it");
  await audit("pay_run.exported", { type: "pay_run", id }, { format });
  const all = await lines(db, id);
  const people = new Map((await db.query("select id, display_name, employee_no from people where id = any($1::uuid[])", [all.map((x) => x.person_id)])).rows.map((x) => [x.id as string, x as { display_name: string; employee_no: string | null }]));
  const names = (personId: string) => { const n = (people.get(personId)?.display_name ?? "").trim().split(/\s+/); return { first: n.length > 1 ? n.slice(0, -1).join(" ") : n[0] ?? "", last: n.length > 1 ? n[n.length - 1] : "" }; };
  if (format === "brightpay") {
    // BrightPay's "Import Hourly Payments" CSV: one row per employee, up to six payments, each with its own rate and hours.
    // Its "Match Header Row" button matches these headings. Allowances, expenses and deductions are not hourly, so they are left out.
    const head = ["Employee first name", "Employee surname", "Employee works number"];
    for (let n = 1; n <= 6; n += 1) head.push(`Payment ${n} Description`, `Payment ${n} Rate per hour`, `Payment ${n} Number of normal hours`);
    const rows = all.map(({ person_id, line: l }) => { const hourly = l.elements.filter((e) => e.minutes && e.ratePence).slice(0, 6), n = names(person_id);
      return [n.first, n.last, l.employeeNo ?? "", ...hourly.flatMap((e) => [e.label, formatPence(Math.round((e.ratePence! * (e.multiplierPercent ?? 100)) / 100)), formatHours(e.minutes!)]), ...Array((6 - hourly.length) * 3).fill("")]; });
    return { name: `${run.reference}-brightpay.csv`, csv: toCsv(head, rows) };
  }
  if (format === "sage") {
    // For Sage 50 Payroll's timesheet import: employee reference, then hours under each kind of payment. Match each column once to a
    // payment type set up in Sage, then the same file layout imports every period.
    const kinds = [...new Set(all.flatMap(({ line: l }) => l.elements.filter((e) => e.minutes).map((e) => e.label)))];
    const rows = all.map(({ person_id, line: l }) => { const n = names(person_id); return [l.employeeNo ?? "", n.last, n.first, ...kinds.map((k) => { const m = l.elements.filter((e) => e.label === k).reduce((t, e) => t + (e.minutes ?? 0), 0); return m ? formatHours(m) : ""; })]; });
    return { name: `${run.reference}-sage.csv`, csv: toCsv(["Employee Reference", "Surname", "Forename", ...kinds.map((k) => `${k} hours`)], rows) };
  }
  if (detailed) return { name: `${run.reference}-lines.csv`, csv: toCsv(["Employee number", "Employee", "Period start", "Period end", "Element", "Description", "Hours", "Rate", "Multiplier", "Amount"], all.flatMap(({ line: l }) => l.elements.map((e) => [l.employeeNo, l.name, run.period_start, run.period_end, e.code, e.label, e.minutes ? formatHours(e.minutes) : "", e.ratePence ? formatPence(e.ratePence) : "", e.multiplierPercent ? e.multiplierPercent / 100 : "", `${e.kind === "deduction" ? "-" : ""}${formatPence(e.amountPence)}`]))) };
  return { name: `${run.reference}.csv`, csv: toCsv(["Employee number", "Employee", "Basic hours", "Overtime hours", "Gross pay", "Reimbursements", "Deductions", "Holiday hours built up"], all.map(({ line: l }) => [l.employeeNo, l.name, formatHours(l.regularMinutes), formatHours(l.overtimeMinutes), formatPence(l.grossPence), formatPence(l.reimbursementPence), formatPence(l.deductionPence), l.holidayHours])) };
});
export const myStatements = (p: Principal) => inTenant(p, async ({ db }) => (await db.query("select r.id, r.reference, to_char(r.period_start, 'YYYY-MM-DD') as period_start, to_char(r.period_end, 'YYYY-MM-DD') as period_end, (l.line->>'grossPence')::int as gross from pay_lines l join pay_runs r on r.id = l.pay_run_id where l.person_id = $1 and r.status = 'locked' order by r.period_end desc", [p.id])).rows as { id: string; reference: string; period_start: string; period_end: string; gross: number }[]);

/** A statement of gross pay. It is not a payslip: it says so, because it does not show tax, National Insurance or pension. */
export const statementPdf = (p: Principal, runId: string, personId: string) => inTenant(p, async ({ db }): Promise<Uint8Array> => {
  if (personId !== p.id && !(p.can("payroll.manage") && p.has("payroll"))) throw refuse();
  const run = await load(db, runId);
  const row = (await lines(db, runId)).find((l) => l.person_id === personId);
  if (!row || (run.status !== "locked" && !p.can("payroll.manage"))) throw notFoundError("That statement");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const safe = (s: string) => Array.from(s, (c) => { try { font.encodeText(c); return c; } catch { return "?"; } }).join("");
  const text = (s: string, x: number, y: number, size = 10.5, f = font) => page.drawText(safe(s), { x, y, size, font: f, color: rgb(0, 0, 0) });
  const right = (s: string, y: number, f = font) => page.drawText(s, { x: 545 - f.widthOfTextAtSize(s, 10.5), y, size: 10.5, font: f });
  page.drawRectangle({ x: 0, y: 762, width: 595, height: 80, color: rgb(0.98, 0.945, 0.004) });
  text(p.organisationName, 50, 806, 11); text("Statement of gross pay", 50, 780, 20, bold);
  text(row.line.name, 50, 730, 13, bold); text(`${dateText(run.period_start)} to ${dateText(run.period_end)}    ${run.reference}${run.status === "locked" ? "" : "    DRAFT"}`, 50, 712);
  let y = 676;
  for (const e of row.line.elements) {
    text(e.label.slice(0, 60), 50, y);
    if (e.minutes) text(`${formatHours(e.minutes)} h at £${formatPence(e.ratePence ?? 0)}${e.multiplierPercent && e.multiplierPercent !== 100 ? ` x ${e.multiplierPercent / 100}` : ""}`, 260, y);
    right(`${e.kind === "deduction" ? "-" : ""}£${formatPence(e.amountPence)}`, y);
    y -= 20;
    if (y < 200) throw new HttpError(409, "This statement has too many lines to print");
  }
  y -= 6; page.drawLine({ start: { x: 50, y: y + 14 }, end: { x: 545, y: y + 14 }, thickness: 1 });
  for (const [label, amount] of [["Gross pay", row.line.grossPence], ["Reimbursements", row.line.reimbursementPence], ["Agreed deductions", row.line.deductionPence]] as const) { text(label, 50, y, 10.5, bold); right(`£${formatPence(amount)}`, y, bold); y -= 20; }
  if (row.line.holidayHours) text(`Holiday built up in this period, if your hours are irregular: ${row.line.holidayHours} hours.`, 50, y);
  text("This is not a payslip. It does not include tax, National Insurance, pension or student loan.", 50, y - 16);
  text("Your payslip comes from your employer's payroll provider.", 50, y - 32);
  return pdf.save();
});
