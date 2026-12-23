import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { daysUntil, dataSchema, kindDef, registerKinds, type RegisterKindDef } from "@/domain/register-kinds";
import { action, inTenant, newReference, parse, writeAudit } from "./action";
import { HttpError, notFoundError, refuse } from "./errors";
import { notify, peopleCovering } from "./notify";
import type { Principal } from "./principal";

export type ItemRow = {
  id: string; kind: string; reference: string; title: string; data: Record<string, string | number>; status: string; site_id: string | null; site_name: string | null;
  person_id: string | null; person_name: string | null; expires_on: string | null; version: number; updated_at: Date;
};

export const mayManage = (p: Principal, k: RegisterKindDef) => p.can(k.manage) && (!k.module || p.has(k.module));
export const mayOpen = (p: Principal, k: RegisterKindDef) => (!k.module || p.has(k.module)) && (p.can(k.manage) || !!k.open || !!k.self);
/** Kinds shown in the office rail: only what this person manages. */
export const managedKinds = (p: Principal) => registerKinds.filter((k) => mayManage(p, k));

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
async function saveVersion(db: PoolClient, id: string, actor: string | null, reason: string) {
  await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) select organisation_id, id, version, title, data, status, $2, $3 from items where id = $1", [id, actor, reason]);
}

const common = { siteId: z.uuid().nullish().or(z.literal("").transform(() => null)), personId: z.uuid().nullish().or(z.literal("").transform(() => null)), expiresOn: z.iso.date().nullish().or(z.literal("").transform(() => null)) };
const nameOf = (k: RegisterKindDef, data: Record<string, unknown>) => String(data[k.titleFrom] ?? k.label).slice(0, 200);
async function checkPersonInReach(db: PoolClient, p: Principal, personId: string | null) {
  if (!personId || p.role === "administrator" || personId === p.id) return;
  if (!(await db.query("select 1 from people where id = $1 and site_ids && $2::uuid[]", [personId, p.siteIds])).rowCount) throw refuse("That person does not work at your sites");
}

const create = action(z.object({ kind: z.string(), data: z.record(z.string(), z.unknown()).default({}), ...common }), async ({ p, db, audit }, input) => {
  const k = kindFor(p, input.kind);
  const manage = mayManage(p, k);
  if (!manage && k.self !== "create") throw refuse();
  const data = parse(dataSchema(k), input.data);
  const personId = k.person ? (manage ? input.personId ?? null : p.id) : null;
  if (k.person && k.self && !personId) throw new HttpError(400, "Choose the person this is about");
  await checkPersonInReach(db, p, personId);
  const siteId = k.site ? input.siteId ?? null : null;
  if (siteId && !p.siteIds.includes(siteId)) throw refuse("You are not assigned to that site");
  if (k.expiryNeeded && !input.expiresOn) throw new HttpError(400, `Set a date for "${k.expiry}"`);
  if (["right-to-work", "screening", "restriction"].includes(k.id) && !personId) throw new HttpError(400, "Choose the person this is about");
  if ((k.id === "checkpoint" || k.id === "induction") && !siteId) throw new HttpError(400, "Choose the site");
  const reference = await newReference(db, "items", k.prefix);
  const { rows } = await db.query("insert into items (organisation_id, kind, reference, title, data, status, site_id, person_id, expires_on, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id",
    [p.organisationId, k.id, reference, nameOf(k, data), JSON.stringify(data), k.statuses[0].id, siteId, personId, k.expiry ? input.expiresOn ?? null : null, p.id]);
  await saveVersion(db, rows[0].id, p.id, "Created");
  await audit("item.created", { type: "item", id: rows[0].id }, { kind: k.id, reference });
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
});

const move = action(z.object({ id: z.uuid(), to: z.string(), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, { id, to, note }) => {
  const { item, kind } = await loadItem(db, p, id, true);
  const step = kind.moves.find((m) => m.to === to && m.from.includes(item.status));
  const ownTask = kind.id === "task" && item.person_id === p.id;
  if (!mayManage(p, kind) && !ownTask) throw refuse();
  if (!step || to === "paid") throw new HttpError(409, "That entry cannot move to that state from here");
  if (item.person_id === p.id && kind.self && to === "approved") throw refuse("Someone else has to approve your own request");
  if (to === "valid" && item.expires_on && daysUntil(item.expires_on, new Date()) < 0) throw new HttpError(409, "The expiry date has passed. Change the date before marking it as checked.");
  await db.query("update items set status = $2, version = version + 1, updated_at = now() where id = $1", [id, to]);
  await saveVersion(db, id, p.id, note || step.label);
  await audit("item.moved", { type: "item", id }, { from: item.status, to });
  if (item.person_id && item.person_id !== p.id && kind.self) await notify(db, p.organisationId, [item.person_id], { title: `${kind.label}: ${kind.statuses.find((s) => s.id === to)?.label ?? to}`, body: item.title, href: "/field/me" });
});
export const registerActions = { "item.create": create, "item.update": update, "item.move": move };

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
