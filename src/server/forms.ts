import "server-only";
import { z } from "zod";
import { formQuestion, type FormQuestion, type SentForm } from "@/domain/forms";
import { action, inTenant } from "./action";
import { HttpError, refuse } from "./errors";
import type { Principal } from "./principal";
import { need } from "./principal";

export type FormTemplate = { id: string; name: string; guidance: string; site_ids: string[]; questions: FormQuestion[]; needs_photo: boolean; client_visible: boolean; version: number; used?: number };

/** Every form, for the people who build them. */
export const listForms = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "ops.manage");
  return (await db.query<FormTemplate>("select t.id, t.name, t.guidance, t.site_ids, t.questions, t.needs_photo, t.client_visible, t.version, (select count(*)::int from records r where r.type = 'form_submission' and r.data->'form'->>'templateId' = t.id::text) as used from form_templates t where t.active order by t.name")).rows;
});
/** The forms an officer can fill in at the sites they work at. */
export const formsForMe = (p: Principal) => inTenant(p, async ({ db }) => (await db.query<FormTemplate>("select id, name, guidance, site_ids, questions, needs_photo, client_visible, version from form_templates where active and (site_ids = '{}' or site_ids && $1::uuid[]) order by name", [p.siteIds])).rows);

const one = z.uuid().nullish().or(z.literal("").transform(() => null));
const save = action(z.object({ id: one, version: z.coerce.number().int().default(0), name: z.string().trim().min(2, "Give it a name").max(80), guidance: z.string().trim().max(1000).default(""), siteIds: z.array(z.uuid()).max(500).default([]), needsPhoto: z.boolean().default(false), clientVisible: z.boolean().default(false), questions: z.array(formQuestion).min(1, "Add at least one question").max(40) }), async ({ p, db, audit }, i) => {
  need(p, "ops.manage");
  if (new Set(i.questions.map((x) => x.q.toLowerCase())).size !== i.questions.length) throw new HttpError(400, "Two of the questions are the same", { issues: [{ path: "questions", message: "Two of the questions are the same" }] });
  if (i.siteIds.some((s) => !p.siteIds.includes(s))) throw refuse("You do not cover one of those sites");
  if ((await db.query("select 1 from form_templates where active and lower(name) = lower($1) and id is distinct from $2", [i.name, i.id ?? null])).rowCount) throw new HttpError(409, "There is already a form with that name", { issues: [{ path: "name", message: "There is already a form with that name" }] });
  const values = [i.name, i.guidance, i.siteIds, JSON.stringify(i.questions), i.needsPhoto, i.clientVisible];
  if (!i.id) {
    const id = (await db.query("insert into form_templates (name, guidance, site_ids, questions, needs_photo, client_visible) values ($1, $2, $3, $4, $5, $6) returning id", values)).rows[0].id as string;
    await audit("form_template.added", { type: "form_template", id }, { name: i.name });
    return { id };
  }
  const done = await db.query("update form_templates set name = $3, guidance = $4, site_ids = $5, questions = $6, needs_photo = $7, client_visible = $8, version = version + 1, updated_at = now() where id = $1 and version = $2 and active", [i.id, i.version, ...values]);
  if (!done.rowCount) throw new HttpError(409, "Someone else has changed this. Reload the page to see the latest.", { code: "stale" });
  await audit("form_template.changed", { type: "form_template", id: i.id }, { name: i.name });
  return { id: i.id };
});
const remove = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "ops.manage");
  if (!(await db.query("update form_templates set active = false, version = version + 1, updated_at = now() where id = $1 and active", [id])).rowCount) throw new HttpError(404, "That form has already gone");
  await audit("form_template.removed", { type: "form_template", id });
});

/** The client, or someone in the office, signs off a form that was sent: they have seen it. It can only be signed once. */
export async function signOffForm(db: import("pg").PoolClient, recordId: string, by: string, note: string) {
  const r = (await db.query("select data from records where id = $1 and type = 'form_submission' for update", [recordId])).rows[0] as { data: { form?: SentForm } } | undefined;
  if (!r?.data.form) throw new HttpError(404, "That form was not found");
  if (r.data.form.signedOff) throw new HttpError(409, "That form has already been signed off");
  await db.query("update records set data = jsonb_set(data, '{form,signedOff}', $2::jsonb), updated_at = now() where id = $1", [recordId, JSON.stringify({ by, at: new Date().toISOString(), note })]);
}
export const formActions = { "form.template": save, "form.template_remove": remove };
