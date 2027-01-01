import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { cleared, personalGrants, roles } from "@/domain/access";
import { employmentTypes, missing, nextStages, onboarding, runsOut, splitName, stageOf, stages, type Paper, type Progress, type Stage, type Step } from "@/domain/people";
import { attendanceIssues, type Attended } from "@/domain/roster";
import { addDays, fromLondon, localParts } from "@/domain/time";
import { leaveBalance, leaveYear, monthNumber } from "@/domain/leave";
import { action, inTenant, type Ctx } from "./action";
import { askClearance, endAccess, queueInvite, underLimit, update } from "./admin";
import { HttpError, notFoundError, refuse } from "./errors";
import { invitation } from "./identity";
import { rate } from "./payroll";
import { need, needRecentSignIn, type Principal } from "./principal";
import { registerActions } from "./registers";
import { employmentTypes as engagements, twelveWeekReview } from "@/domain/security-laws";
import { notify, peopleCovering } from "./notify";
const keys = <T extends object>(o: T) => Object.keys(o) as [Extract<keyof T, string>, ...Extract<keyof T, string>[]];

const today = () => localParts(new Date()).date;
const wrong = (path: string, message: string, status: 400 | 409 = 400) => new HttpError(status, message, { issues: [{ path, message }] });
const text = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`).default("");
const day = z.iso.date("Enter a date").nullish().or(z.literal("").transform(() => null)), one = z.uuid().nullish().or(z.literal("").transform(() => null));
const phone = z.string().trim().regex(/^[+0-9 ()-]{0,24}$/, "Use numbers, spaces and + only").default("");
const details = {
  firstName: z.string().trim().min(1, "Enter their first name").max(60), lastName: z.string().trim().min(1, "Enter their last name").max(60), preferredName: text(60), employeeNo: text(40), phone, jobTitle: text(100), department: text(60), team: text(60),
  employmentType: z.enum(["", ...employmentTypes.map(([k]) => k)] as [string, ...string[]]).default(""), startsOn: day, endsOn: day, optedOutOn: day, lineManager: one,
  contractHours: z.union([z.literal("").transform(() => null), z.coerce.number("Enter a number of hours").min(0).max(100, "That is more than 100 hours a week")]).nullish(),
};
const access = {
  role: z.enum(roles), siteIds: z.array(z.uuid()).default([]), primarySite: one, capabilities: z.array(z.enum(personalGrants.map(([c]) => c) as [string, ...string[]])).default([]),
  seesOpen: z.boolean().default(true), maySwap: z.boolean().default(true), mfaRequired: z.boolean().default(false),
};
type Details = z.output<z.ZodObject<typeof details>>;
const fullName = (i: { firstName: string; lastName: string }) => `${i.firstName} ${i.lastName}`;
/** Rules that need the database: dates in order, a payroll number nobody else has, and a manager who works here. */
async function checkDetails(db: PoolClient, i: Details, self: string | null) {
  if (i.startsOn && i.endsOn && i.endsOn < i.startsOn) throw wrong("endsOn", "The last day is before the first");
  if (i.employeeNo) { const x = (await db.query("select display_name from people where lower(employee_no) = lower($1) and id is distinct from $2", [i.employeeNo, self])).rows[0]; if (x) throw wrong("employeeNo", `${x.display_name} already has that number`, 409); }
  if (i.lineManager && (i.lineManager === self || !(await db.query("select 1 from people where id = $1 and active", [i.lineManager])).rowCount)) throw wrong("lineManager", "Choose a manager from the list");
}
async function checkSites(db: PoolClient, i: { siteIds: string[]; primarySite?: string | null }): Promise<string[]> {
  const ids = [...new Set([...i.siteIds, ...(i.primarySite ? [i.primarySite] : [])])];
  if ((await db.query("select count(*)::int as n from sites where id = any($1::uuid[])", [ids])).rows[0].n !== ids.length) throw wrong("siteIds", "Choose sites from the list");
  return ids;
}

const paperDate = z.iso.date("Enter a date"), papers = {
  licence: z.object({ licenceType: z.string().min(1, "Choose the licence"), number: z.string().trim().transform((v) => v.replace(/\s/g, "")).pipe(z.string().regex(/^\d{16}$/, "An SIA licence number has 16 digits")), expiresOn: paperDate }).nullish(),
  rightToWork: z.object({ method: z.string().min(1, "Choose how it was checked"), checkedOn: paperDate, expiresOn: day, weeklyLimit: z.union([z.literal("").transform(() => undefined), z.coerce.number().min(1).max(100)]).optional(), checked: z.boolean().default(false) }).nullish(),
  screening: z.object({ standard: z.string().min(1), startedOn: paperDate }).nullish(),
  training: z.array(z.object({ course: z.string().trim().min(2, "Name the course").max(200), completedOn: paperDate, expiresOn: day, checked: z.boolean().default(false) })).max(10, "Add up to ten now, and the rest from their profile").default([]),
};
/** Adds a register entry by the same route as the register screens, so the same rules, history and audit apply. */
async function paper(ctx: Ctx, at: string, kind: string, person: string, data: Record<string, unknown>, expiresOn: string | null | undefined, checked = false) {
  try {
    const { id } = (await registerActions["item.create"].run(ctx, { kind, personId: person, expiresOn: expiresOn ?? null, siteId: null, data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== "")) } as never)) as { id: string };
    if (checked) await registerActions["item.move"].run(ctx, { id, to: "valid", note: "Original checked when they were added" } as never);
  } catch (e) { throw e instanceof HttpError ? new HttpError(e.status, e.message, { ...e.extra, issues: [{ path: at, message: e.message }] }) : e; }
}
/** One person, with everything known about them, saved together or not at all. The id is made in the browser, so sending it again finds the same person. */
const create = action(z.object({ id: z.uuid(), stage: z.enum(["applicant", "onboarding", "active"]), email: z.email("Enter their email address").transform((e) => e.toLowerCase()), ...details, ...access, ...papers, pay: z.object({ hourly: z.string().trim(), overtimeMultiplier: text(5) }).nullish(), invite: z.boolean().default(false) }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  need(p, "admin.manage");
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [`person:${i.id}`]);
  const had = (await db.query("select email from people where id = $1", [i.id])).rows[0];
  if (had) { if (had.email !== i.email) throw new HttpError(409, "That form has already been used for someone else. Start a new one."); return { id: i.id, repeat: true }; }
  if (i.role === "administrator" || i.pay) needRecentSignIn(p);
  if (i.stage !== "applicant") await underLimit(db, p, "seat", i.role);
  if ((await db.query("select 1 from people where email = $1", [i.email])).rowCount) throw wrong("email", "Someone with that email is already here", 409);
  await checkDetails(db, i, null);
  const sites = await checkSites(db, i);
  if (i.licence && (await db.query("select 1 from items where kind = 'licence' and status <> 'withdrawn' and regexp_replace(data->>'number', '[^0-9]', '', 'g') = $1", [i.licence.number])).rowCount) throw wrong("licence.number", "Someone here already holds that licence number", 409);
  await db.query(`insert into people (id, organisation_id, email, display_name, first_name, last_name, preferred_name, phone, department, employment_type, contract_hours, line_manager, primary_site, sees_open, may_swap, mfa_required, stage, job_title, role, capabilities, site_ids, opted_out_on, employee_no, team, starts_on, ends_on)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26)`,
    [i.id, p.organisationId, i.email, fullName(i), i.firstName, i.lastName, i.preferredName, i.phone, i.department, i.employmentType, i.contractHours ?? null, i.lineManager ?? null, i.primarySite ?? null, i.seesOpen, i.maySwap, i.mfaRequired, i.stage, i.jobTitle, i.role, i.capabilities.filter((c) => !cleared.includes(c)), sites, i.optedOutOn ?? null, i.employeeNo, i.team, i.startsOn ?? null, i.endsOn ?? null]);
  await askClearance(db, p, i.id, fullName(i), i.capabilities, []);
  if (i.licence) await paper(ctx, "licence.number", "licence", i.id, { licenceType: i.licence.licenceType, number: i.licence.number }, i.licence.expiresOn);
  if (i.rightToWork) await paper(ctx, "rightToWork.checkedOn", "right-to-work", i.id, { method: i.rightToWork.method, checkedOn: i.rightToWork.checkedOn, weeklyLimit: i.rightToWork.weeklyLimit }, i.rightToWork.expiresOn, i.rightToWork.checked);
  if (i.screening) await paper(ctx, "screening.startedOn", "screening", i.id, { standard: i.screening.standard, startedOn: i.screening.startedOn }, null);
  for (const [n, t] of i.training.entries()) await paper(ctx, `training.${n}.course`, "training", i.id, { course: t.course, completedOn: t.completedOn }, t.expiresOn, t.checked);
  if (i.pay) { try { await rate.run(ctx, { scope: "Employee", personId: i.id, jobTitle: "", hourly: i.pay.hourly, overtimeMultiplier: i.pay.overtimeMultiplier, nightMultiplier: "", weekendMultiplier: "", holidayMultiplier: "", startsOn: i.startsOn ?? today() } as never); } catch (e) { throw e instanceof HttpError && e.status === 400 ? wrong("pay.hourly", e.message) : e; } }
  const invited = i.invite && i.stage !== "applicant";
  if (invited) await queueInvite(db, p.organisationId, i.email, fullName(i), p.organisationName, p.organisationSlug, await invitation(db, p.organisationId, i.id));
  await audit("person.created", { type: "person", id: i.id }, { stage: i.stage, role: i.role, sites, invited });
  return { id: i.id };
});

type Row = { id: string; email: string; display_name: string; stage: Stage; role: string; version: number; capabilities: string[]; site_ids: string[]; ends_on: string | null; [k: string]: unknown };
async function lockPerson(db: PoolClient, id: string, version: number): Promise<Row> {
  const x = (await db.query<Row>("select *, to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on, to_char(opted_out_on, 'YYYY-MM-DD') as opted_out_on from people where id = $1 for update", [id])).rows[0];
  if (!x) throw notFoundError("That person");
  if (x.version !== version) throw new HttpError(409, "Someone else has changed this person since you opened the page. Reload it to see the latest.", { code: "stale" });
  return x;
}
const saveDetails = action(z.object({ id: z.uuid(), version: z.coerce.number().int(), email: z.email("Enter their email address").transform((e) => e.toLowerCase()).optional(), ...details }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  const x = await lockPerson(db, i.id, i.version);
  await checkDetails(db, i, i.id);
  if (i.email && i.email !== x.email) {
    // Once someone has joined, their email is how they sign in and where resets go, so it is not changed from here.
    needRecentSignIn(p);
    if ((await db.query("select 1 from logins where person_id = $1 and (password_hash is not null or last_sign_in_at is not null)", [i.id])).rowCount) throw wrong("email", "They already sign in with this email, so it cannot be changed", 409);
    if ((await db.query("select 1 from people where email = $1", [i.email])).rowCount) throw wrong("email", "Someone with that email is already here", 409);
    await db.query("delete from sign_in_steps where person_id = $1", [i.id]);
  }
  const next: Record<string, unknown> = { email: i.email ?? x.email, display_name: fullName(i), first_name: i.firstName, last_name: i.lastName, preferred_name: i.preferredName, employee_no: i.employeeNo, phone: i.phone, job_title: i.jobTitle, department: i.department, team: i.team, employment_type: i.employmentType, contract_hours: i.contractHours ?? null, line_manager: i.lineManager ?? null, starts_on: i.startsOn ?? null, ends_on: i.endsOn ?? null, opted_out_on: i.optedOutOn ?? null };
  const same = (a: unknown, b: unknown) => String(a ?? "") === String(b ?? "") || (a !== null && b !== null && a !== "" && b !== "" && Number(a) === Number(b)), changed = Object.keys(next).filter((k) => !same(x[k], next[k]));
  if (!changed.length) return { version: x.version };
  const { rows } = await db.query(`update people set ${changed.map((k, n) => `${k} = $${n + 2}`).join(", ")} where id = $1 returning version`, [i.id, ...changed.map((k) => next[k])]);
  // Which details changed, not what they were: a phone number does not belong in a trail that is never deleted.
  await audit("person.details_changed", { type: "person", id: i.id }, { changed });
  // The page saves as it goes, so it needs the new version for the next change.
  return { version: rows[0].version as number };
});
const saveAccess = action(z.object({ id: z.uuid(), version: z.coerce.number().int(), ...access }), async (ctx, i) => {
  const { p, db, audit } = ctx;
  need(p, "admin.manage");
  const x = await lockPerson(db, i.id, i.version), sites = await checkSites(db, i);
  await update.run(ctx, { id: i.id, displayName: x.display_name, jobTitle: x.job_title, employeeNo: x.employee_no, team: x.team, startsOn: x.starts_on, endsOn: x.ends_on, optedOutOn: x.opted_out_on, active: x.active, role: i.role, siteIds: sites, capabilities: i.capabilities } as never);
  const own = { sees_open: i.seesOpen, may_swap: i.maySwap, mfa_required: i.mfaRequired, primary_site: i.primarySite ?? null }, changed = Object.fromEntries(Object.entries(own).filter(([k, v]) => x[k] !== v));
  if (!Object.keys(changed).length) return;
  await db.query("update people set sees_open = $2, may_swap = $3, mfa_required = $4, primary_site = $5 where id = $1", [i.id, own.sees_open, own.may_swap, own.mfa_required, own.primary_site]);
  await audit("person.access_changed", { type: "person", id: i.id }, changed);
});
/** Moves someone along: taken on, ready, suspended, left, or back again. */
const moveStage = action(z.object({ id: z.uuid(), version: z.coerce.number().int(), to: z.enum(stages.map((s) => s.id) as [Stage, ...Stage[]]), reason: z.string().trim().max(500).default(""), lastDay: day, invite: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  const x = await lockPerson(db, i.id, i.version);
  if (!nextStages[x.stage].some((n) => n.to === i.to)) throw new HttpError(409, `${x.display_name} is ${stageOf(x.stage).label.toLowerCase()}, so that is not possible from here`);
  if (i.id === p.id && !["active", "onboarding"].includes(i.to)) throw new HttpError(409, "You cannot take away your own access. Ask another administrator.");
  if (["suspended", "left"].includes(i.to) && i.reason.length < 3) throw wrong("reason", "Say why. It is kept in the audit trail.");
  const now = today();
  if (i.to === "left" && x.stage !== "applicant") {
    const last = i.lastDay ?? now;
    if (last > now) {
      // They still work here until then. The rota stops at their last day by itself.
      await db.query("update people set ends_on = $2 where id = $1", [i.id, last]);
      return audit("person.leaving", { type: "person", id: i.id }, { lastDay: last, reason: i.reason });
    }
    await db.query("update people set stage = 'left', ends_on = $2, starts_on = case when starts_on > $2::date then null else starts_on end where id = $1", [i.id, last]);
  } else {
    const wasIn = ["onboarding", "active"].includes(x.stage);
    if (["onboarding", "active"].includes(i.to) && !wasIn) await underLimit(db, p, "seat", x.role);
    if (i.to === "active" && x.stage === "onboarding") {
      const left = missing((await progressFor(db, p, [i.id])).get(i.id)!.steps).filter((s) => s.rota);
      if (left.length && i.reason.length < 5) throw new HttpError(409, `Not everything is finished: ${left.map((s) => s.label.toLowerCase().replace(/^sia/, "SIA")).join(", ")}. Give a reason to go ahead. The rota will still refuse shifts they may not lawfully work.`, { code: "warnings", issues: [{ path: "reason", message: "Say why they are ready" }] });
    }
    await db.query("update people set stage = $2, ends_on = case when $3 then null else ends_on end where id = $1", [i.id, i.to, x.stage === "left"]);
  }
  if (["suspended", "left"].includes(i.to)) await endAccess(db, p, i.id, x.display_name, i.to === "left" ? "someone has left" : "someone is suspended");
  if (i.invite && i.to === "onboarding") await queueInvite(db, p.organisationId, x.email, x.display_name, p.organisationName, p.organisationSlug, await invitation(db, p.organisationId, i.id));
  await audit("person.stage_changed", { type: "person", id: i.id }, { from: x.stage, to: i.to, ...(i.reason && { reason: i.reason }) });
});
const reach = "($1 or people.id = $2 or people.site_ids && $3::uuid[])", mine = (p: Principal) => [p.role === "administrator", p.id, p.siteIds];
const note = action(z.object({ id: z.uuid(), body: z.string().trim().min(3, "Write the note").max(2000) }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  if (!(await db.query(`select 1 from people where ${reach} and id = $4`, [...mine(p), i.id])).rowCount) throw notFoundError("That person");
  await db.query("insert into person_notes (organisation_id, person_id, body, written_by) values ($1, $2, $3, $4)", [p.organisationId, i.id, i.body, p.id]);
  await audit("person.note_added", { type: "person", id: i.id });
});
/**
 * How they are engaged, the SIA overseas check, and the union rights notice. A personal-service-company worker and an unverified overseas
 * check both stop security shifts in the rota. Nobody marks their own overseas check as verified.
 */
const engagement = action(z.object({ id: z.uuid(), engagedAs: z.enum(keys(engagements)), overseasCheck: z.enum(["none", "needs_check", "verified"]), unionNoticeGiven: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "workforce.manage");
  const x = (await db.query(`select id, engaged_as, overseas_check, union_notice_at from people where ${reach} and id = $4 for update`, [...mine(p), i.id])).rows[0];
  if (!x) throw notFoundError("That person");
  if (i.overseasCheck === "verified" && x.overseas_check !== "verified") { need(p, "compliance.manage"); if (i.id === p.id) throw refuse("Someone else has to verify your own overseas check"); }
  await db.query("update people set engaged_as = $2, overseas_check = $3, union_notice_at = case when $4 then coalesce(union_notice_at, now()) else union_notice_at end where id = $1", [i.id, i.engagedAs, i.overseasCheck, i.unionNoticeGiven]);
  await audit("person.engagement_changed", { type: "person", id: i.id }, { before: { engagedAs: x.engaged_as, overseasCheck: x.overseas_check }, after: { engagedAs: i.engagedAs, overseasCheck: i.overseasCheck }, unionNotice: i.unionNoticeGiven && !x.union_notice_at ? "given" : undefined });
});
export const peopleActions = { "person.create": create, "person.details": saveDetails, "person.access": saveAccess, "person.stage": moveStage, "person.note": note, "person.engagement": engagement };

// Reading ----------------------------------------------------------------------------------------------------------------------------------

const kinds = ["licence", "training", "right-to-work", "screening", "induction"];
/** What each person still has to finish. Papers are read once for everyone, however many people there are. */
export async function progressFor(db: PoolClient, p: Principal, ids: readonly string[]): Promise<Map<string, { steps: Step[]; soon: Paper | null }>> {
  const now = today(), pay = p.can("payroll.manage") && p.has("payroll");
  const rows = (await db.query("select id, stage, phone, to_char(starts_on, 'YYYY-MM-DD') as starts, employment_type, job_title, role = 'administrator' as every, role = 'officer' as guards, site_ids, exists (select 1 from logins l where l.person_id = people.id and l.last_sign_in_at is not null) as joined from people where id = any($1::uuid[])", [ids])).rows;
  const papers = new Map<string, Paper[]>(), sites = new Map((await db.query("select id, name, licence_type, induction_required from sites where active")).rows.map((s) => [s.id as string, { id: s.id as string, name: s.name as string, licenceType: s.licence_type as string, inductionRequired: s.induction_required as boolean }]));
  if (p.has("compliance")) for (const i of (await db.query("select person_id, kind, title, status, site_id, to_char(expires_on, 'YYYY-MM-DD') as expires from items where person_id = any($1::uuid[]) and kind = any($2) and status <> 'withdrawn'", [ids, kinds])).rows) papers.set(i.person_id, [...(papers.get(i.person_id) ?? []), { kind: i.kind, title: i.title, status: i.status, siteId: i.site_id, expires: i.expires }]);
  const rates = pay ? (await db.query("select scope, person_id, job_title from pay_rates where active and starts_on <= $1::date + 366", [now])).rows : [];
  return new Map(rows.map((x) => {
    const facts: Progress = { stage: x.stage, phone: x.phone, startsOn: x.starts, employmentType: x.employment_type, every: x.every, guards: x.guards, sites: x.site_ids.flatMap((s: string) => sites.get(s) ?? []), joined: x.joined, papers: papers.get(x.id) ?? [], hasRate: pay ? rates.some((r) => r.scope === "Default" || r.person_id === x.id || (r.scope === "Role" && r.job_title === x.job_title)) : null, modules: { people: p.has("people"), compliance: p.has("compliance"), payroll: pay } };
    return [x.id as string, { steps: onboarding(facts, now), soon: runsOut(facts.papers, now) }];
  }));
}
export type DirectoryRow = { id: string; display_name: string; preferred_name: string; email: string; job_title: string; department: string; team: string; role: string; stage: Stage; site_ids: string[]; joined: boolean; invited: boolean; next_shift: Date | null; next_site: string | null; ends_on: string | null; missing: Step[]; soon: Paper | null };
export type Find = { stage?: string; q?: string; site?: string; team?: string };
export const directory = (p: Principal, f: Find) => inTenant(p, async ({ db }) => {
  if (p.role === "officer") throw new HttpError(403, "You do not have access to do that");
  const like = `%${(f.q ?? "").replace(/[\\%_]/g, "\\$&")}%`, params = [...mine(p), like, f.site ?? null, f.team ?? null], where = `${reach} and (display_name || ' ' || preferred_name || ' ' || email || ' ' || job_title || ' ' || employee_no) ilike $4 and ($5::uuid is null or role = 'administrator' or $5 = any(site_ids)) and ($6::text is null or team = $6)`;
  const counts = Object.fromEntries((await db.query(`select stage, count(*)::int as n from people where ${where} group by stage`, params)).rows.map((r) => [r.stage, r.n])) as Partial<Record<Stage, number>>;
  const wanted = stages.some((s) => s.id === f.stage) ? [f.stage] : ["onboarding", "active", "suspended"];
  const rows = (await db.query(`select id, display_name, preferred_name, email, job_title, department, team, role, stage, site_ids, to_char(ends_on, 'YYYY-MM-DD') as ends_on, exists (select 1 from logins l where l.person_id = people.id and l.last_sign_in_at is not null) as joined, exists (select 1 from sign_in_steps t where t.person_id = people.id and t.purpose = 'password' and t.expires_at > now()) as invited,
      h.starts_at as next_shift, h.site as next_site from people left join lateral (select h.starts_at, s.name as site from shifts h join sites s on s.id = h.site_id where h.person_id = people.id and h.status = 'scheduled' and h.starts_at > now() and h.site_id = any($3::uuid[]) order by h.starts_at limit 1) h on true
    where ${where} and stage = any($7) order by case stage when 'applicant' then 0 when 'onboarding' then 1 else 2 end, display_name limit 500`, [...params, wanted])).rows as Omit<DirectoryRow, "missing" | "soon">[];
  const sees = p.can("compliance.manage") || p.can("workforce.manage") ? await progressFor(db, p, rows.map((r) => r.id)) : null;
  const teams = (await db.query(`select distinct team from people where team <> '' and ${reach} order by 1`, mine(p))).rows.map((r) => r.team as string);
  return { counts, teams, sees: sees !== null, people: rows.map((r): DirectoryRow => ({ ...r, missing: missing(sees?.get(r.id)?.steps ?? []), soon: sees?.get(r.id)?.soon ?? null })) };
});

export type PersonFile = Row & { engaged_as: string; overseas_check: string; union_notice_at: Date | null; first_name: string; last_name: string; preferred_name: string; phone: string; department: string; job_title: string; employee_no: string; team: string; employment_type: string; contract_hours: string | null; line_manager: string | null; manager_name: string | null; primary_site: string | null; starts_on: string | null; opted_out_on: string | null; sees_open: boolean; may_swap: boolean; mfa_required: boolean; joined: boolean; app: boolean; invited: boolean; last_sign_in: Date | null };
export const personFile = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  if (!/^[0-9a-f-]{36}$/.test(id) || !(p.can("workforce.manage") || p.can("admin.manage"))) throw notFoundError("That person");
  const x = (await db.query<PersonFile>(`select people.id, people.email, people.display_name, people.stage, people.role, people.version, people.capabilities, people.site_ids, people.active, first_name, last_name, preferred_name, phone, department, job_title, employee_no, team, employment_type, engaged_as, overseas_check, union_notice_at, contract_hours, line_manager, primary_site, sees_open, may_swap, mfa_required,
      to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on, to_char(opted_out_on, 'YYYY-MM-DD') as opted_out_on, (select m.display_name from people m where m.id = people.line_manager) as manager_name,
      l.last_sign_in_at is not null as joined, l.totp_on_at is not null as app, l.last_sign_in_at as last_sign_in, exists (select 1 from sign_in_steps t where t.person_id = people.id and t.purpose = 'password' and t.expires_at > now()) as invited
    from people left join logins l on l.person_id = people.id where ${reach} and people.id = $4`, [...mine(p), id])).rows[0];
  if (!x) throw notFoundError("That person");
  if (!x.first_name && !x.last_name) { const n = splitName(x.display_name); x.first_name = n.first; x.last_name = n.last; }
  const { steps, soon } = (await progressFor(db, p, [id])).get(id)!;
  const notes = (await db.query("select n.id, n.body, n.created_at, w.display_name as who from person_notes n join people w on w.id = n.written_by where n.person_id = $1 order by n.created_at desc limit 100", [id])).rows as { id: string; body: string; created_at: Date; who: string }[];
  const accepted = p.can("workforce.manage") ? ((await db.query("select e.shift_id, e.rule, e.message, e.reason, e.created_at, w.display_name as who, h.starts_at, s.name as site from shift_exceptions e join people w on w.id = e.accepted_by join shifts h on h.id = e.shift_id join sites s on s.id = h.site_id where e.person_id = $1 and h.site_id = any($2::uuid[]) and h.status <> 'cancelled' order by h.starts_at desc limit 50", [id, p.siteIds])).rows as { shift_id: string; rule: string; message: string; reason: string; created_at: Date; who: string; starts_at: Date; site: string }[]) : [];
  const history = p.can("admin.manage") ? ((await db.query("select a.created_at as when, coalesce(w.display_name, 'Vardren') as who, a.action, a.detail from audit_events a left join people w on w.id = a.actor_id where a.target_id = $1 and a.target_type = 'person' order by a.id desc limit 100", [id])).rows as { when: Date; who: string; action: string; detail: Record<string, unknown> }[]) : null;
  const documents = p.has("documents") ? ((await db.query("select d.id, d.title, d.category, d.needs_signature, (select max(g.signed_at) from document_signatures g where g.document_id = d.id and g.version = d.current_version and g.person_id = $1) as signed_at from documents d where d.status = 'published' and (d.site_id is null or d.site_id = any($2::uuid[])) order by d.needs_signature desc, d.title limit 200", [id, x.role === "administrator" ? p.siteIds : x.site_ids])).rows as { id: string; title: string; category: string; needs_signature: boolean; signed_at: Date | null }[]) : null;
  const managers = p.can("admin.manage") ? ((await db.query("select id, display_name as name from people where active and role <> 'officer' and id <> $1 order by 2", [id])).rows as { id: string; name: string }[]) : [];
  return { x, steps, soon, notes, accepted, history, documents, managers };
});
/** Late starts, early finishes and missed shifts, worked out the same way as the attendance page. */
export const attendanceTrouble = (shifts: readonly (Attended & { id: string; site_name: string })[], grace: number, now = new Date()) => shifts.flatMap((s) => attendanceIssues(s, now, grace).map((i) => ({ ...i, id: s.id, site: s.site_name, at: s.starts_at })));
/** What the new-person form offers. */
export const personChoices = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "admin.manage");
  const list = async (column: string) => (await db.query(`select distinct ${column} as v from people where ${column} <> '' order by 1 limit 200`)).rows.map((r) => r.v as string);
  return {
    sites: (await db.query("select id, name, licence_type as \"licenceType\", induction_required as induction from sites where active order by name")).rows as { id: string; name: string; licenceType: string; induction: boolean }[],
    managers: (await db.query("select id, display_name as name from people where active and role <> 'officer' order by 2")).rows as { id: string; name: string }[],
    titles: await list("job_title"), departments: await list("department"), teams: await list("team"),
    courses: (await db.query("select distinct title as v from items where kind = 'training' order by 1 limit 200")).rows.map((r) => r.v as string),
    pay: p.can("payroll.manage") && p.has("payroll"), compliance: p.can("compliance.manage") && p.has("compliance"), organisation: p.organisationSlug,
  };
});

/**
 * A person's own holiday this leave year: what they are entitled to, what is booked and approved, and what is left. Zero-hours, casual and
 * agency workers build it up at 12.07% of the hours they have worked; everyone else from their weekly contract hours.
 */
export const myLeave = (p: Principal) => inTenant(p, async ({ db }) => {
  const x = (await db.query("select contract_hours, employment_type, to_char(starts_on, 'YYYY-MM-DD') as starts_on, to_char(ends_on, 'YYYY-MM-DD') as ends_on from people where id = $1", [p.id])).rows[0];
  if (!x) return null;
  const today = localParts(new Date()).date, year = leaveYear(today, monthNumber(p.settings.leaveYearStart ?? "January"));
  const irregular = ["zero-hours", "casual", "agency"].includes(String(x.employment_type ?? "")) || !Number(x.contract_hours);
  const worked = irregular ? Number((await db.query("select coalesce(sum(worked_minutes), 0)::int as n from shifts where person_id = $1 and status in ('finished', 'approved', 'paid') and starts_at >= $2 and starts_at < $3", [p.id, fromLondon(year.start, "00:00"), fromLondon(addDays(year.end, 1), "00:00")])).rows[0].n) / 60 : null;
  const requests = (await db.query("select status, data->>'startDate' as \"startDate\", data->>'endDate' as \"endDate\", coalesce((data->>'hours')::numeric, 0)::float as hours from items where kind = 'leave' and person_id = $1 and data->>'leaveType' = 'Annual leave' and status in ('submitted', 'approved', 'paid')", [p.id])).rows.map((r) => ({ ...r, status: r.status === "paid" ? "approved" : r.status }));
  return leaveBalance({ year, label: year.label, weeklyHours: Number(x.contract_hours) || 0, employmentStart: x.starts_on, employmentEnd: x.ends_on, irregularHoursWorked: worked, requests });
});

/**
 * Mondays: people whose last 12 weeks averaged well over their contracted hours. The Employment Rights Act 2025 will oblige offering
 * guaranteed hours that reflect what is really worked; until the regulations are made this is only a prompt to review, and changes nothing.
 */
export async function reviewTwelveWeeks(db: PoolClient, org: string): Promise<number> {
  const day = localParts(new Date()).date;
  if (new Date(`${day}T12:00:00Z`).getUTCDay() !== 1) return 0;
  const rows = (await db.query(`select p.id, p.display_name, p.contract_hours::float as contracted, array_agg(coalesce(w.hours, 0) order by g.week) as weeks
    from people p cross join generate_series(date_trunc('week', now()) - interval '12 weeks', date_trunc('week', now()) - interval '1 week', interval '1 week') g(week)
    left join lateral (select sum(extract(epoch from (least(s.ends_at, g.week + interval '1 week') - greatest(s.starts_at, g.week))) / 3600 - coalesce(s.break_minutes, 0) / 60.0)::float as hours from shifts s
      where s.person_id = p.id and s.status in ('finished', 'approved', 'paid') and s.starts_at < g.week + interval '1 week' and s.ends_at > g.week) w on true
    where p.active and p.stage = 'active' and p.contract_hours is not null group by p.id`)).rows;
  const flagged = rows.map((r) => ({ ...r, review: twelveWeekReview(r.weeks.map(Number), Number(r.contracted)) })).filter((r) => r.review.flag);
  if (flagged.length) await notify(db, org, await peopleCovering(db, null, ["administrator"]), { title: "Hours worth reviewing", body: `${flagged.length} ${flagged.length === 1 ? "person has" : "people have"} averaged at least 4 hours a week over their contract for 12 weeks: ${flagged.slice(0, 5).map((r) => `${r.display_name} (${r.review.average} against ${r.contracted})`).join(", ")}${flagged.length > 5 ? " and others" : ""}.`, href: "/office/people" });
  return flagged.length;
}
