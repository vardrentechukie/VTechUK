import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { splitName } from "@/domain/people";
import { wageRatesOn } from "@/domain/minimum-wage";
import { parseEliCsv, validateTupeReadiness } from "@/domain/tupe";
import { action, inTenant, newReference } from "./action";
import { underLimit } from "./admin";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, needRecentSignIn, type Principal } from "./principal";

/**
 * TUPE transfers in: details and dates, the employee liability information, consultation and vetting checks, then one step that brings
 * everyone across with their continuous service, holiday and protected pay. Transfers out are recorded for the trail only.
 */
const day = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.iso.date().nullable());
const save = action(z.object({ id: z.uuid().optional(), direction: z.enum(["in", "out"]).default("in"), counterpartyName: z.string().trim().min(2, "Who is the other employer?").max(160), transferDate: z.iso.date("Enter the transfer date"), targetSiteId: z.preprocess((v) => (v === "" ? null : v), z.uuid().nullish()), eliReceivedOn: day.default(null), consultationStartedOn: day.default(null), notes: z.string().trim().max(4000).default("") }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  if (i.targetSiteId && p.role !== "administrator" && !p.siteIds.includes(i.targetSiteId)) throw refuse("You do not cover that site");
  const args = [i.direction, i.counterpartyName, i.transferDate, i.targetSiteId ?? null, i.eliReceivedOn, i.consultationStartedOn, i.notes];
  if (i.id) {
    const r = await db.query("update tupe_transfers set direction = $2, counterparty_name = $3, transfer_date = $4, target_site_id = $5, eli_received_on = $6, consultation_started_on = $7, notes = $8, status = case when $7::date is not null then 'consultation' when $6::date is not null then 'eli_verified' else status end where id = $1 and status not in ('completed', 'cancelled') returning id", [i.id, ...args]);
    if (!r.rowCount) throw new HttpError(409, "That transfer is finished, or was not found");
    await audit("tupe.changed", { type: "tupe_transfer", id: i.id });
    return { id: i.id };
  }
  const id = (await db.query("insert into tupe_transfers (reference, direction, counterparty_name, transfer_date, target_site_id, eli_received_on, consultation_started_on, notes, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id", [await newReference(db, "tupe_transfers", "TUPE"), ...args, p.id])).rows[0].id;
  await audit("tupe.started", { type: "tupe_transfer", id }, { direction: i.direction });
  return { id };
});

/** Reads the ELI spreadsheet and stages its rows. Rows with problems are reported, not staged; staging again replaces what was pending. */
const importEli = action(z.object({ id: z.uuid(), csv: z.string().min(10, "Paste or upload the spreadsheet").max(2_000_000) }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  const t = (await db.query("select status from tupe_transfers where id = $1 for update", [i.id])).rows[0];
  if (!t) throw notFoundError("That transfer");
  if (["completed", "cancelled"].includes(t.status)) throw new HttpError(409, "That transfer is finished");
  const { rows, errors } = parseEliCsv(i.csv);
  await db.query("update tupe_employees set status = 'skipped' where transfer_id = $1 and status = 'pending'", [i.id]);
  for (const r of rows) await db.query(`insert into tupe_employees (transfer_id, full_name, email, employee_no, job_title, continuous_service_date, protected_hourly_pence, holiday_basis, holiday_balance_minutes, sia_licence_number, sia_expiry, bs7858_carried_over, pre_transfer_vetting_ref, terms_notes)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) on conflict (organisation_id, transfer_id, email) do update set full_name = excluded.full_name, employee_no = excluded.employee_no, job_title = excluded.job_title, continuous_service_date = excluded.continuous_service_date, protected_hourly_pence = excluded.protected_hourly_pence, holiday_basis = excluded.holiday_basis, holiday_balance_minutes = excluded.holiday_balance_minutes, sia_licence_number = excluded.sia_licence_number, sia_expiry = excluded.sia_expiry, bs7858_carried_over = excluded.bs7858_carried_over, pre_transfer_vetting_ref = excluded.pre_transfer_vetting_ref, terms_notes = excluded.terms_notes, status = 'pending'`,
    [i.id, r.fullName, r.email, r.employeeNo, r.jobTitle, r.continuousServiceDate, r.protectedHourlyPence, r.holidayBasis, r.holidayBalanceMinutes, r.siaLicenceNumber, r.siaExpiry, r.bs7858CarriedOver, r.preTransferVettingRef, r.termsNotes]);
  await audit("tupe.eli_imported", { type: "tupe_transfer", id: i.id }, { staged: rows.length, refused: errors.length });
  return { staged: rows.length, errors };
});

/**
 * Completes a transfer in, all at once or not at all: each person is added (or matched by email) with their continuous service date,
 * employee number, holiday basis and carried-over holiday; their pay rate is protected; they cover the target site; and anything missing
 * from vetting becomes a note and a task for whoever manages the site.
 */
const complete = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage"); need(p, "payroll.manage"); needRecentSignIn(p);
  const t = (await db.query("select *, to_char(transfer_date, 'YYYY-MM-DD') as day, to_char(eli_received_on, 'YYYY-MM-DD') as eli, to_char(consultation_started_on, 'YYYY-MM-DD') as consulted from tupe_transfers where id = $1 for update", [i.id])).rows[0];
  if (!t) throw notFoundError("That transfer");
  if (t.status === "completed") throw new HttpError(409, "This transfer has already been completed");
  if (t.direction !== "in") throw new HttpError(409, "Only a transfer in brings people across");
  const staff = (await db.query("select *, to_char(continuous_service_date, 'YYYY-MM-DD') as csd, to_char(sia_expiry, 'YYYY-MM-DD') as expiry from tupe_employees where transfer_id = $1 and status = 'pending' order by full_name", [i.id])).rows;
  const check = validateTupeReadiness({ transferDate: t.day, eliReceivedOn: t.eli, consultationStartedOn: t.consulted }, staff.map((e) => ({ email: e.email, fullName: e.full_name, continuousServiceDate: e.csd, protectedHourlyPence: e.protected_hourly_pence, siaLicenceNumber: e.sia_licence_number, siaExpiry: e.expiry, bs7858CarriedOver: e.bs7858_carried_over, holidayBasis: e.holiday_basis })), wageRatesOn(t.day)?.adult);
  if (!check.ready) throw new HttpError(409, `Not ready to complete: ${check.blockers.join(" ")}`, { issues: check.blockers.map((message) => ({ path: "transfer", message })) });
  const created: string[] = [];
  for (const e of staff) {
    let person = (await db.query("select id from people where lower(email) = lower($1)", [e.email])).rows[0]?.id as string | undefined;
    if (!person) {
      await underLimit(db, p, "seat", "officer");
      person = randomUUID();
      const n = splitName(e.full_name);
      await db.query(`insert into people (id, organisation_id, email, display_name, first_name, last_name, stage, job_title, role, site_ids, primary_site, employee_no, starts_on, continuous_service_date, holiday_basis, holiday_carry_minutes, tupe_transfer_id, rate_protected)
        values ($1, $2, $3, $4, $5, $6, 'onboarding', $7, 'officer', $8, $9, $10, $11, $12, $13, $14, $15, true)`, [person, p.organisationId, e.email.toLowerCase(), e.full_name, n.first, n.last, e.job_title, t.target_site_id ? [t.target_site_id] : [], t.target_site_id, e.employee_no, t.day, e.csd, e.holiday_basis, e.holiday_balance_minutes, i.id]);
      created.push(person);
    } else {
      await db.query(`update people set continuous_service_date = least(coalesce(continuous_service_date, $2), $2), holiday_basis = $3, holiday_carry_minutes = holiday_carry_minutes + $4, tupe_transfer_id = $5, rate_protected = true, employee_no = coalesce(nullif(employee_no, ''), $6),
        site_ids = case when $7::uuid is null or $7 = any(site_ids) then site_ids else site_ids || $7 end where id = $1`, [person, e.csd, e.holiday_basis, e.holiday_balance_minutes, i.id, e.employee_no, t.target_site_id]);
    }
    await db.query("insert into pay_rates (organisation_id, reference, scope, person_id, hourly_pence, starts_on, tupe_protected) values ($1, $2, 'Employee', $3, $4, $5, true)", [p.organisationId, await newReference(db, "pay_rates", "RATE"), person, e.protected_hourly_pence, t.day]);
    const follow = check.followUps.filter((f) => f.email === e.email).map((f) => f.what);
    await db.query("insert into person_notes (organisation_id, person_id, body, written_by) values ($1, $2, $3, $4)", [p.organisationId, person, [`Joined by TUPE transfer ${t.reference} from ${t.counterparty_name} on ${t.day}. Continuous service from ${e.csd}. Pay protected at £${(e.protected_hourly_pence / 100).toFixed(2)} an hour.`, e.pre_transfer_vetting_ref && `Previous vetting reference: ${e.pre_transfer_vetting_ref}.`, e.sia_licence_number && `SIA licence ${e.sia_licence_number}${e.expiry ? `, expires ${e.expiry}` : ""}: check the register.`, ...follow.map((f) => `To do: ${f}`), e.terms_notes && `Terms: ${e.terms_notes}`].filter(Boolean).join("\n"), p.id]);
    await db.query("update tupe_employees set status = 'imported', person_id = $2 where id = $1", [e.id, person]);
  }
  await db.query("update tupe_transfers set status = 'completed', completed_by = $2, completed_at = now() where id = $1", [i.id, p.id]);
  if (check.followUps.length) await notify(db, p.organisationId, (await peopleCovering(db, t.target_site_id, ["supervisor", "administrator"])).filter((x) => x !== p.id), { title: `TUPE transfer ${t.reference}: vetting to follow up`, body: `${check.followUps.length} item${check.followUps.length === 1 ? "" : "s"} for people who transferred in.`, href: "/office/people/tupe" });
  await audit("tupe.completed", { type: "tupe_transfer", id: i.id }, { people: staff.length, created: created.length, followUps: check.followUps.length, warnings: check.warnings });
  return { people: staff.length, created: created.length, followUps: check.followUps.length };
});
const cancel = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  if (!(await db.query("update tupe_transfers set status = 'cancelled' where id = $1 and status <> 'completed' returning id", [i.id])).rowCount) throw new HttpError(409, "A completed transfer cannot be cancelled");
  await audit("tupe.cancelled", { type: "tupe_transfer", id: i.id });
});
export const tupeActions = { "tupe.save": save, "tupe.importEli": importEli, "tupe.complete": complete, "tupe.cancel": cancel };

export const tupeView = (p: Principal, id?: string) => inTenant(p, async ({ db }) => {
  need(p, "workforce.manage");
  const transfers = (await db.query("select t.id, t.reference, t.direction, t.counterparty_name, to_char(t.transfer_date, 'YYYY-MM-DD') as day, t.status, s.name as site, (select count(*)::int from tupe_employees e where e.transfer_id = t.id and e.status <> 'skipped') as people from tupe_transfers t left join sites s on s.id = t.target_site_id order by t.created_at desc limit 100")).rows;
  const sites = (await db.query("select id, name from sites where active and ($1 or id = any($2::uuid[])) order by name", [p.role === "administrator", p.siteIds])).rows;
  if (!id) return { transfers, sites, t: null, staff: [], check: null };
  const t = (await db.query("select *, to_char(transfer_date, 'YYYY-MM-DD') as day, to_char(eli_received_on, 'YYYY-MM-DD') as eli, to_char(consultation_started_on, 'YYYY-MM-DD') as consulted from tupe_transfers where id = $1", [id])).rows[0];
  if (!t) throw notFoundError("That transfer");
  const staff = (await db.query("select *, to_char(continuous_service_date, 'YYYY-MM-DD') as csd, to_char(sia_expiry, 'YYYY-MM-DD') as expiry from tupe_employees where transfer_id = $1 and status <> 'skipped' order by full_name", [id])).rows;
  const pending = staff.filter((e) => e.status === "pending");
  const check = validateTupeReadiness({ transferDate: t.day, eliReceivedOn: t.eli, consultationStartedOn: t.consulted }, pending.map((e) => ({ email: e.email, fullName: e.full_name, continuousServiceDate: e.csd, protectedHourlyPence: e.protected_hourly_pence, siaLicenceNumber: e.sia_licence_number, siaExpiry: e.expiry, bs7858CarriedOver: e.bs7858_carried_over, holidayBasis: e.holiday_basis })), wageRatesOn(t.day)?.adult);
  return { transfers, sites, t, staff, check };
});
