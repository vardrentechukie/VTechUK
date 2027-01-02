import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { recheckDays } from "@/domain/licence-check";
import { daysUntil } from "@/domain/register-kinds";
import { localParts } from "@/domain/time";
import { action, inTenant, writeAudit } from "./action";
import { HttpError } from "./errors";
import { notify, peopleCovering } from "./notify";
import { need, type Principal } from "./principal";
import { saveVersion } from "./registers";

export type LicenceRow = { id: string; person: string; type: string; number: string; status: string; expires: string | null; checked: Date | null; result: string | null; who: string | null; due: boolean; /** Has shifts coming up. */ shifts: number };
const mine = "i.kind = 'licence' and i.status in ('valid', 'unchecked') and i.data->>'licenceType' like 'SIA%' and i.data->>'licenceType' <> 'SIA licence dispensation notice' and x.active and ($1 or x.site_ids && $2::uuid[])";
const params = (p: Principal) => [p.role === "administrator", p.siteIds];
export const licenceBoard = (p: Principal) => inTenant(p, async ({ db }): Promise<LicenceRow[]> => {
  need(p, "compliance.manage", "compliance");
  return (await db.query<LicenceRow>(`select i.id, x.display_name as person, i.data->>'licenceType' as type, coalesce(i.data->>'number', '') as number, i.status, to_char(i.expires_on, 'YYYY-MM-DD') as expires, c.checked_at as checked, c.result, w.display_name as who,
      (c.checked_at is null or c.checked_at < now() - make_interval(days => $3)) as due, (select count(*)::int from shifts s where s.person_id = x.id and s.status in ('scheduled', 'on') and s.ends_at > now()) as shifts
    from items i join people x on x.id = i.person_id left join lateral (select * from licence_checks k where k.item_id = i.id order by k.id desc limit 1) c on true left join people w on w.id = c.checked_by
    where ${mine} order by due desc, c.checked_at nulls first, x.display_name limit 1000`, [...params(p), recheckDays(p.settings)])).rows;
});
const check = action(z.object({ source: z.enum(["register", "bulk"]), results: z.array(z.object({ id: z.uuid(), result: z.enum(["active", "not-active"]) })).min(1, "There is nothing to save").max(1000) }), async ({ p, db, audit }, { source, results }) => {
  need(p, "compliance.manage", "compliance");
  const want = new Map(results.map((r) => [r.id, r.result]));
  const rows = (await db.query(`select i.id, i.status, i.title, i.person_id, i.expires_on < current_date as over, x.site_ids from items i join people x on x.id = i.person_id where i.id = any($3::uuid[]) and ${mine} order by i.id for update of i`, [...params(p), [...want.keys()]])).rows;
  if (rows.length !== want.size) throw new HttpError(409, "One of those licences has changed or is not yours to check. Load the page again.");
  let stopped = 0;
  for (const r of rows) {
    const result = want.get(r.id)!;
    await db.query("insert into licence_checks (organisation_id, item_id, result, source, checked_by) values ($1, $2, $3, $4, $5)", [p.organisationId, r.id, result, source, p.id]);
    const to = result === "not-active" ? "withdrawn" : r.status === "unchecked" && !r.over ? "valid" : null;
    if (to) { await db.query("update items set status = $2, version = version + 1, updated_at = now() where id = $1", [r.id, to]); await saveVersion(db, r.id, p.id, to === "valid" ? "Found active on the SIA register" : "Not active on the SIA register"); }
    if (result === "active") continue;
    stopped += 1;
    const over = new Set<string>(); for (const s of [null, ...(r.site_ids as string[])]) for (const id of await peopleCovering(db, s, s ? ["supervisor"] : ["administrator"])) over.add(id);
    await notify(db, p.organisationId, [...over].filter((id) => id !== p.id), { title: "A licence is not active: check their shifts", body: r.title, href: `/office/people/${r.person_id}`, urgent: true });
  }
  await audit("licences.checked", undefined, { source, active: rows.length - stopped, notActive: stopped });
  return { active: rows.length - stopped, notActive: stopped };
});
export const licenceActions = { "licence.check": check };
/** Each Monday morning: a reminder if any check has run out of date. */
export async function remindLicences(db: PoolClient, org: string, now = new Date()): Promise<number> {
  if (new Date(`${localParts(now).date}T12:00:00Z`).getUTCDay() !== 1) return 0;
  const o = (await db.query("select settings, modules from organisations where id = $1", [org])).rows[0];
  if (!o?.modules.includes("compliance")) return 0;
  const n = (await db.query("select count(*)::int as n from items i join people x on x.id = i.person_id where i.kind = 'licence' and i.status in ('valid', 'unchecked') and i.data->>'licenceType' like 'SIA%' and i.data->>'licenceType' <> 'SIA licence dispensation notice' and x.active and not exists (select 1 from licence_checks c where c.item_id = i.id and c.checked_at > now() - make_interval(days => $1))", [recheckDays(o.settings)])).rows[0].n;
  if (n) { await notify(db, org, await peopleCovering(db, null, ["administrator"]), { title: `${n} SIA licence${n === 1 ? " needs" : "s need"} checking again`, href: "/office/licences" }); await writeAudit(db, org, null, "licences.reminded", undefined, { due: n }); }
  return n;
}
export const lateBy = (expires: string | null) => (expires ? daysUntil(expires, new Date()) : null);
