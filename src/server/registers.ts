import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { daysUntil, dataSchema, kindDef, registerKinds, timeLimitedMethods, type RegisterKindDef } from "@/domain/register-kinds";
import { syncIssues } from "./vetting";
import { historyGaps, historyStarts } from "@/domain/screening";
import { addDays, fromLondon } from "@/domain/time";
import { action, inTenant, newReference, parse, writeAudit } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import type { Principal } from "./principal";

export const historyKinds = ["Employment", "Self-employment", "Education", "Unemployed", "Travel or time abroad", "Caring for someone", "Other"] as const;

export type ItemRow = {
  id: string; kind: string; reference: string; title: string; data: Record<string, string | number>; status: string; site_id: string | null; site_name: string | null;
  person_id: string | null; person_name: string | null; expires_on: string | null; version: number; updated_at: Date;
};

export const mayManage = (p: Principal, k: RegisterKindDef) => p.can(k.manage) && (!k.module || p.has(k.module));
export const mayOpen = (p: Principal, k: RegisterKindDef) => (!k.module || p.has(k.module)) && (p.can(k.manage) || !!k.open || !!k.self);
/** Kinds shown in the office rail: only what this person manages. */
export const managedKinds = (p: Principal) => registerKinds.filter((k) => mayManage(p, k));

/** Clearance is not enough on its own: the person must have said why, in the last 30 minutes. */
function intelGate(p: Principal, k: RegisterKindDef) {
  if (k.group === "Intelligence" && !p.intelOpen) throw new HttpError(403, "Say why you need intelligence first.", { code: "intel-reason" });
}
function kindFor(p: Principal, id: string): RegisterKindDef {
  const k = kindDef(id);
  if (!k || !mayOpen(p, k)) throw notFoundError("That register");
  return k;
}
const select = `select i.id, i.kind, i.reference, i.title, i.data, i.status, i.site_id, s.name as site_name, i.person_id, p.display_name as person_name,
  to_char(i.expires_on, 'YYYY-MM-DD') as expires_on, i.version, i.updated_at from items i left join sites s on s.id = i.site_id left join people p on p.id = i.person_id`;

/** Managers see entries for their sites and for people who share a site with them. Everyone else sees their own, or open ones for their sites. */
function visible(p: Principal, k: RegisterKindDef, first: number): { sql: string; params: unknown[] } {
  const atSites = `(i.site_id is null or i.site_id = any($${first}::uuid[]))`;
  if (mayManage(p, k)) return p.role === "administrator" ? { sql: "true", params: [] } : { sql: `(${atSites} and (i.person_id is null or i.person_id = $${first + 1} or exists (select 1 from people x where x.id = i.person_id and x.site_ids && $${first}::uuid[])))`, params: [p.siteIds, p.id] };
  if (k.open) return { sql: `${atSites} and i.status <> 'closed'`, params: [p.siteIds] };
  return { sql: `i.person_id = $${first}`, params: [p.id] };
}
export async function findItems(db: PoolClient, p: Principal, kind: string, f: { status?: string; text?: string; mine?: boolean } = {}): Promise<ItemRow[]> {
  const k = kindFor(p, kind);
  intelGate(p, k);
  if (k.group === "Intelligence" && f.text) await writeAudit(db, p.organisationId, p.id, "intel.searched", undefined, { register: k.id, text: f.text });
  const v = visible(p, k, 2);
  const params: unknown[] = [kind, ...v.params];
  let where = `i.kind = $1 and ${v.sql}`;
  const add = (sql: (n: string) => string, value: unknown) => { params.push(value); where += ` and ${sql(`$${params.length}`)}`; };
  if (f.status) add((n) => `i.status = ${n}`, f.status);
  if (f.mine) add((n) => `i.person_id = ${n}`, p.id);
  if (f.text) add((n) => `(i.title || ' ' || i.reference || ' ' || i.data::text || ' ' || coalesce(p.display_name, '')) ilike ${n}`, `%${f.text.replace(/[\\%_]/g, "\\$&")}%`);
  const rows = (await db.query<ItemRow>(`${select} where ${where} order by i.expires_on nulls last, i.updated_at desc limit 500`, params)).rows;
  // A checkpoint's code proves someone was there, so only the people who set it up can see it.
  return kind === "checkpoint" && !mayManage(p, k) ? rows.map((r) => ({ ...r, data: { ...r.data, code: r.data.code ? "set" : "" } })) : rows;
}
export const listItems = (p: Principal, kind: string, f?: Parameters<typeof findItems>[3]) => inTenant(p, ({ db }) => findItems(db, p, kind, f));

async function loadItem(db: PoolClient, p: Principal, id: string, lock = false): Promise<{ item: ItemRow; kind: RegisterKindDef }> {
  const found = (await db.query("select kind from items where id = $1", [id])).rows[0];
  const kind = found && kindDef(found.kind);
  if (!kind || !mayOpen(p, kind)) throw notFoundError();
  intelGate(p, kind);
  const v = visible(p, kind, 2);
  const item = (await db.query<ItemRow>(`${select} where i.id = $1 and ${v.sql}${lock ? " for update of i" : ""}`, [id, ...v.params])).rows[0];
  if (!item) throw notFoundError();
  return { item, kind };
}
export const itemDetail = (p: Principal, id: string) => inTenant(p, async (ctx) => {
  const { item, kind } = await loadItem(ctx.db, p, id);
  const manage = mayManage(p, kind);
  if (kind.id === "checkpoint" && !manage) throw notFoundError();
  const versions = (await ctx.db.query(`select v.version, v.title, v.status, v.reason, v.created_at, p.display_name as who from item_versions v left join people p on p.id = v.changed_by where v.item_id = $1 order by v.version desc`, [id])).rows as
    { version: number; title: string; status: string; reason: string; created_at: Date; who: string | null }[];
  if (kind.group === "Intelligence") await ctx.audit("item.read", { type: "item", id });
  return { item, kind, versions, manage, moves: manage ? kind.moves.filter((m) => m.from.includes(item.status) && m.to !== "paid") : [] };
});
export async function saveVersion(db: PoolClient, id: string, actor: string | null, reason: string) {
  await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) select organisation_id, id, version, title, data, status, $2, $3 from items where id = $1", [id, actor, reason]);
}

const common = { siteId: z.uuid().nullish().or(z.literal("").transform(() => null)), personId: z.uuid().nullish().or(z.literal("").transform(() => null)), expiresOn: z.iso.date().nullish().or(z.literal("").transform(() => null)) };
/** Records whose changes can raise or settle something in a vetting file. */
const vetted = ["licence", "right-to-work", "training", "screening", "reference", "restriction"];
const nameOf = (k: RegisterKindDef, data: Record<string, unknown>) => String(data[k.titleFrom] ?? k.label).slice(0, 200);
async function checkPersonInReach(db: PoolClient, p: Principal, personId: string | null) {
  if (!personId || p.role === "administrator" || personId === p.id) return;
  if (!(await db.query("select 1 from people where id = $1 and site_ids && $2::uuid[]", [personId, p.siteIds])).rowCount) throw refuse("That person does not work at your sites");
}

const create = action(z.object({ kind: z.string(), data: z.record(z.string(), z.unknown()).default({}), ...common }), async ({ p, db, audit }, input) => {
  const k = kindFor(p, input.kind);
  intelGate(p, k);
  const manage = mayManage(p, k);
  if (!manage && k.self !== "create") throw refuse();
  const data = parse(dataSchema(k), input.data) as Record<string, unknown>;
  if (!manage) for (const f of k.fields) if (f.office) delete data[f.key];
  const personId = k.person ? (manage ? input.personId ?? null : p.id) : null;
  if (k.person && k.self && !personId) throw new HttpError(400, "Choose the person this is about");
  await checkPersonInReach(db, p, personId);
  const siteId = k.site ? input.siteId ?? null : null;
  if (siteId && !p.siteIds.includes(siteId)) throw refuse("You are not assigned to that site");
  if (k.expiryNeeded && !input.expiresOn) throw new HttpError(400, `Set a date for "${k.expiry}"`);
  if (["right-to-work", "screening", "restriction"].includes(k.id) && !personId) throw new HttpError(400, "Choose the person this is about");
  if (k.id === "right-to-work" && timeLimitedMethods.includes(String(data.method)) && !input.expiresOn) throw new HttpError(400, "A time-limited permission needs the date of the follow-up check", { issues: [{ path: "expiresOn", message: "Set the follow-up date" }] });
  if (["checkpoint", "induction", "patrol_round"].includes(k.id) && !siteId) throw new HttpError(400, "Choose the site");
  const reference = await newReference(db, "items", k.prefix);
  const { rows } = await db.query("insert into items (organisation_id, kind, reference, title, data, status, site_id, person_id, expires_on, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id",
    [p.organisationId, k.id, reference, nameOf(k, data), JSON.stringify(data), k.statuses[0].id, siteId, personId, k.expiry ? input.expiresOn ?? null : null, p.id]);
  await saveVersion(db, rows[0].id, p.id, "Created");
  await audit("item.created", { type: "item", id: rows[0].id }, { kind: k.id, reference });
  if (personId && vetted.includes(k.id)) await syncIssues(db, p.organisationId, personId);
  if (!manage) await notify(db, p.organisationId, (await peopleCovering(db, p.siteIds[0] ?? null, ["supervisor", "administrator"])).filter((id) => id !== p.id), { title: `${k.label} to review`, body: p.name, href: `/office/registers/${k.id}/${rows[0].id}` });
  else if (personId && personId !== p.id && k.id === "task") await notify(db, p.organisationId, [personId], { title: "You have a new task", body: nameOf(k, data), href: "/field/me" });
  return { id: rows[0].id, reference };
});

const update = action(z.object({ id: z.uuid(), data: z.record(z.string(), z.unknown()), expiresOn: common.expiresOn, reason: z.string().trim().min(5, "Say why this is being changed").max(500) }), async ({ p, db, audit }, input) => {
  const { item, kind } = await loadItem(db, p, input.id, true);
  if (!mayManage(p, kind)) throw refuse();
  if (item.status === "paid") throw new HttpError(409, "This has been paid. Add a new entry to correct it.");
  if (kind.expiryNeeded && !input.expiresOn) throw new HttpError(400, `Set a date for "${kind.expiry}"`);
  const data = parse(dataSchema(kind), input.data);
  await db.query("update items set data = $2, title = $3, expires_on = $4, version = version + 1, updated_at = now() where id = $1", [item.id, JSON.stringify(data), nameOf(kind, data), kind.expiry ? input.expiresOn ?? null : null]);
  await saveVersion(db, item.id, p.id, input.reason);
  await audit("item.changed", { type: "item", id: item.id }, { fromVersion: item.version, reason: input.reason });
  if (item.person_id && vetted.includes(kind.id)) await syncIssues(db, p.organisationId, item.person_id);
});

const move = action(z.object({ id: z.uuid(), to: z.string(), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, { id, to, note }) => {
  const { item, kind } = await loadItem(db, p, id, true);
  const step = kind.moves.find((m) => m.to === to && m.from.includes(item.status));
  const ownTask = kind.id === "task" && item.person_id === p.id;
  if (!mayManage(p, kind) && !ownTask) throw refuse();
  if (!step || to === "paid") throw new HttpError(409, "That entry cannot move to that state from here");
  if (step.reasonNeeded && note.length < 5) throw new HttpError(400, kind.id === "screening" ? "Write the conditions they work under" : "Say why", { issues: [{ path: "note", message: kind.id === "screening" ? "Write the conditions they work under" : "Say why" }] });
  if (item.person_id === p.id && kind.self && to === "approved") throw refuse("Someone else has to approve your own request");
  if (to === "valid" && item.expires_on && daysUntil(item.expires_on, new Date()) < 0) throw new HttpError(409, "The expiry date has passed. Change the date before marking it as checked.");
  if (kind.id === "screening" && to === "conditional") {
    if (!item.expires_on) throw new HttpError(409, "Set “Screen again by” to the last day of conditional deployment first.");
    const t = (await db.query("select t.conditional, t.name from people x join screening_templates t on t.id = x.template_id where x.id = $1", [item.person_id])).rows[0];
    if (t && !t.conditional) throw new HttpError(409, `The ${t.name} template does not allow conditional deployment.`);
  }
  if (kind.id === "screening" && to === "cleared") {
    const t = (await db.query("select t.approval from people x join screening_templates t on t.id = x.template_id where x.id = $1", [item.person_id])).rows[0];
    if (t?.approval === "two" && !(await db.query("select 1 from vetting_events where person_id = $1 and what = 'approved' and actor_id <> $2", [item.person_id, p.id])).rowCount) throw new HttpError(409, "Their role needs two people. Someone else must approve their vetting before you clear it.");
  }
  if (kind.id === "screening" && to === "cleared" && item.data.standard === "BS 7858") {
    const h = await screeningHistory(db, item);
    if (h.gaps.length) throw new HttpError(409, `The history has ${h.gaps.length === 1 ? "a gap" : `${h.gaps.length} gaps`} of more than 31 days. Account for ${h.gaps.length === 1 ? "it" : "them"}, or clear with limits.`);
    if (h.entries.some((e) => !e.verified_at)) throw new HttpError(409, "Part of the history has not been checked yet.");
  }
  if (kind.id === "screening" && ["conditional", "limited"].includes(to) && note) await db.query("update items set data = data || jsonb_build_object('conditions', $2::text) where id = $1", [id, note]);
  await db.query("update items set status = $2, version = version + 1, updated_at = now() where id = $1", [id, to]);
  await saveVersion(db, id, p.id, note || step.label);
  if (item.person_id && ["screening", "reference", "right-to-work", "licence"].includes(kind.id)) await db.query("insert into vetting_events (person_id, step, actor_id, what, detail) values ($1, $2, $3, $4, $5)", [item.person_id, { screening: to === "conditional" ? "conditional" : "cleared", reference: "references", "right-to-work": "right-to-work", licence: "licence" }[kind.id], p.id, `${kind.label}: ${kind.statuses.find((x) => x.id === to)?.label ?? to}`, JSON.stringify({ note: note || undefined })]);
  await audit("item.moved", { type: "item", id }, { from: item.status, to });
  if (item.person_id && vetted.includes(kind.id)) await syncIssues(db, p.organisationId, item.person_id);
  if (item.person_id && item.person_id !== p.id && kind.self) await notify(db, p.organisationId, [item.person_id], { title: `${kind.label}: ${kind.statuses.find((s) => s.id === to)?.label ?? to}`, body: item.title, href: "/field/me" });
});
export type HistoryRow = { id: string; from: string; to: string; activity: string; detail: string; verified_at: Date | null; verifier: string | null };
/** The years a screening file covers, and what is still unaccounted for. */
export async function screeningHistory(db: PoolClient, item: ItemRow): Promise<{ entries: HistoryRow[]; from: string; to: string; gaps: ReturnType<typeof historyGaps> }> {
  const entries = (await db.query(`select h.id, to_char(h.from_day, 'YYYY-MM-DD') as "from", to_char(h.to_day, 'YYYY-MM-DD') as "to", h.activity, h.detail, h.verified_at, p.display_name as verifier from screening_history h left join people p on p.id = h.verified_by where h.item_id = $1 order by h.from_day desc`, [item.id])).rows as HistoryRow[];
  const to = String(item.data.startedOn), from = historyStarts(to, item.data.historyFrom ? String(item.data.historyFrom) : undefined);
  return { entries, from, to, gaps: historyGaps(entries, from, to) };
}
async function openScreening(db: PoolClient, p: Principal, id: string) {
  const { item, kind } = await loadItem(db, p, id, true);
  if (kind.id !== "screening" || !mayManage(p, kind)) throw refuse();
  if (!["open", "limited", "expired"].includes(item.status)) throw new HttpError(409, "This screening has been decided. Start a new one to change the history.");
  return item;
}
const historyAdd = action(z.object({ itemId: z.uuid(), from: z.iso.date(), to: z.iso.date(), activity: z.enum(historyKinds), detail: z.string().trim().min(2, "Say who with, or what they were doing").max(300) }), async ({ p, db, audit }, i) => {
  const item = await openScreening(db, p, i.itemId);
  if (i.to < i.from) throw new HttpError(400, "The last day must be after the first", { issues: [{ path: "to", message: "The last day must be after the first" }] });
  await db.query("insert into screening_history (organisation_id, item_id, from_day, to_day, activity, detail) values ($1, $2, $3, $4, $5, $6)", [p.organisationId, item.id, i.from, i.to, i.activity, i.detail]);
  await audit("screening.history_added", { type: "item", id: item.id }, { from: i.from, to: i.to });
  if (item.person_id) await syncIssues(db, p.organisationId, item.person_id);
});
const historyMark = action(z.object({ itemId: z.uuid(), id: z.uuid(), to: z.enum(["verified", "removed"]) }), async ({ p, db, audit }, i) => {
  const item = await openScreening(db, p, i.itemId);
  if (item.person_id === p.id) throw refuse("Someone else has to check your own history");
  const done = i.to === "verified" ? await db.query("update screening_history set verified_by = $3, verified_at = now() where id = $1 and item_id = $2", [i.id, item.id, p.id]) : await db.query("delete from screening_history where id = $1 and item_id = $2", [i.id, item.id]);
  if (!done.rowCount) throw notFoundError("That entry");
  await audit(`screening.history_${i.to}`, { type: "item", id: item.id }, { entry: i.id });
  if (item.person_id) await syncIssues(db, p.organisationId, item.person_id);
});
/** An officer says they have read a briefing. Changing the briefing asks everyone again. */
const briefingRead = action(z.object({ id: z.uuid() }), async ({ p, db }, { id }) => {
  const { item } = await loadItem(db, p, id);
  if (item.kind !== "briefing") throw notFoundError();
  await db.query("insert into briefing_reads (organisation_id, item_id, person_id, version) values ($1, $2, $3, $4) on conflict do nothing", [p.organisationId, id, p.id, item.version]);
});
export const briefingsRead = async (db: PoolClient, p: Principal, ids: string[]) => new Set((await db.query("select r.item_id from briefing_reads r join items i on i.id = r.item_id and i.version = r.version where r.person_id = $1 and r.item_id = any($2::uuid[])", [p.id, ids])).rows.map((r) => r.item_id as string));
/** What a manager needs beside an entry: who has read a briefing, the gaps in a screening file, or the shifts that a leave request leaves empty. */
export const itemExtras = (p: Principal, item: ItemRow) => inTenant(p, async ({ db }) => ({
  readers: item.kind !== "briefing" ? null : (await db.query("select x.display_name as name, (select r.read_at from briefing_reads r where r.item_id = $1 and r.version = $2 and r.person_id = x.id) as read_at from people x where x.active and x.role = 'officer' and ($3::uuid is null or $3 = any(x.site_ids)) order by read_at nulls first, x.display_name", [item.id, item.version, item.site_id])).rows as { name: string; read_at: Date | null }[],
  screening: item.kind === "screening" && item.data.standard === "BS 7858" ? await screeningHistory(db, item) : null,
  uncovered: item.kind !== "leave" || !["submitted", "approved"].includes(item.status) ? null : (await db.query("select h.id, h.starts_at, h.ends_at, s.name as site from shifts h join sites s on s.id = h.site_id where h.person_id = $1 and h.status in ('draft', 'scheduled') and h.starts_at < $3 and h.ends_at > $2 order by h.starts_at", [item.person_id, fromLondon(String(item.data.startDate), "00:00"), fromLondon(addDays(String(item.data.endDate), 1), "00:00")])).rows as { id: string; starts_at: Date; ends_at: Date; site: string }[],
}));
export const registerActions = { "screening.add": historyAdd, "screening.mark": historyMark, "briefing.read": briefingRead, "item.create": create, "item.update": update, "item.move": move };

/** Daily, for one organisation: anything past its date is marked expired, and people are warned 60, 30, 14 and 7 days ahead. */
export async function sweepExpiries(db: PoolClient, org: string, now = new Date()): Promise<{ expired: number; warned: number }> {
  let expired = 0, warned = 0;
  const { rows } = await db.query("select id, kind, title, person_id, site_id, status, to_char(expires_on, 'YYYY-MM-DD') as day from items where expires_on is not null and status in ('valid', 'unchecked', 'cleared', 'limited') and expires_on < current_date + 61");
  for (const r of rows) {
    const k = kindDef(r.kind);
    if (!k?.expiry) continue;
    const days = daysUntil(r.day, now);
    const roles = ["supervisor", "administrator"];
    if (days < 0 && k.statuses.some((s) => s.id === "expired")) {
      await db.query("update items set status = 'expired', version = version + 1, updated_at = now() where id = $1", [r.id]);
      await saveVersion(db, r.id, null, "Expiry date passed");
      await writeAudit(db, org, null, "item.expired", { type: "item", id: r.id });
      await notify(db, org, [...(await peopleCovering(db, r.site_id, roles)), ...(r.person_id && k.self ? [r.person_id] : [])], { title: `${k.label} expired`, body: r.title, href: `/office/registers/${k.id}/${r.id}`, urgent: true });
      expired += 1;
    } else if ([60, 30, 14, 7].includes(days)) {
      await notify(db, org, [...(await peopleCovering(db, r.site_id, roles)), ...(r.person_id && k.self ? [r.person_id] : [])], { title: `${k.label}: ${k.expiry.toLowerCase()} in ${days} days`, body: r.title, href: `/office/registers/${k.id}/${r.id}` });
      warned += 1;
    }
  }
  return { expired, warned };
}
/** For other modules: the item, if this person may see it. Otherwise "not found", the same as for an item that does not exist. */
export const visibleItem = (db: PoolClient, p: Principal, id: string) => loadItem(db, p, id);
