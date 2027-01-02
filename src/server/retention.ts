import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import { graceDays, keepRules, readChoices, type KeepChoices, type KeepRule } from "@/domain/retention";
import { action, inTenant, writeAudit } from "./action";
import { HttpError, notFoundError } from "./errors";
import { need, needRecentSignIn, type Principal } from "./principal";

type Saved = { choices: KeepChoices; from: string | null };
const saved = (settings: Record<string, unknown>): Saved => { const r = (settings.retention ?? {}) as { choices?: unknown; from?: string }; return { choices: readChoices(r.choices), from: r.from ?? null }; };
const cutoff = "now() - make_interval(months => $1)";
/** The same tests the deleting functions make, only counting. */
const counts: Record<KeepRule, string> = {
  records: `select count(*)::int as n from records r where occurred_at < ${cutoff} and updated_at < ${cutoff} and hold_at is null and sensitivity = 'standard' and status in ('approved', 'rejected', 'resolved', 'locked', 'archived') and not exists (select 1 from evidence e where e.record_id = r.id) and not exists (select 1 from incident_cases k where k.record_id = r.id and k.stage <> 'closed')`,
  restricted: `select count(*)::int as n from records r where occurred_at < ${cutoff} and updated_at < ${cutoff} and hold_at is null and sensitivity <> 'standard' and status in ('approved', 'rejected', 'resolved', 'locked', 'archived') and not exists (select 1 from evidence e where e.record_id = r.id) and not exists (select 1 from incident_cases k where k.record_id = r.id and k.stage <> 'closed')`,
  intelligence: `select count(*)::int as n from items where kind in ('subject', 'vehicle', 'exclusion') and updated_at < ${cutoff} and (status = 'closed' or expires_on < (${cutoff})::date)`,
  leavers: `select count(*)::int as n from items i join people p on p.id = i.person_id where i.kind in ('licence', 'training', 'right-to-work', 'screening', 'induction', 'absence', 'leave', 'availability', 'restriction', 'onboarding') and p.stage = 'left' and p.ends_on < (${cutoff})::date`,
  messages: `select count(*)::int as n from messages where created_at < ${cutoff}`,
  fm_logs: `select ((select count(*) from work_orders where status = 'closed' and closed_at < ${cutoff}) + (select count(*) from permits_to_work where status in ('closed', 'cancelled') and coalesce(closed_at, created_at) < ${cutoff}) + (select count(*) from legionella_logs where taken_at < ${cutoff}))::int as n`,
};
const purge: Record<KeepRule, string> = { records: `select purge_records(${cutoff}, false, 500) as n`, restricted: `select purge_records(${cutoff}, true, 500) as n`, intelligence: `select purge_items('intelligence', ${cutoff}, 500) as n`, leavers: `select purge_items('leavers', ${cutoff}, 500) as n`, messages: `select purge_messages(${cutoff}, 5000) as n`, fm_logs: `select purge_fm_logs(${cutoff}, 2000) as n` };
export const retentionView = (p: Principal) => inTenant(p, async ({ db }) => {
  need(p, "admin.manage");
  const s = saved(p.settings), waiting: Partial<Record<KeepRule, number>> = {};
  for (const r of keepRules) if (s.choices[r.id]) waiting[r.id] = (await db.query(counts[r.id], [s.choices[r.id]])).rows[0].n;
  const held = (await db.query("select count(*)::int as n from records where hold_at is not null")).rows[0].n as number;
  return { ...s, waiting, held };
});
const month = z.preprocess((v) => (v === "" || v === null || v === undefined ? 0 : Number(v)), z.number());
const save = action(z.object({ choices: z.object(Object.fromEntries(keepRules.map((r) => [r.id, month.refine((v) => v === 0 || (r.months as readonly number[]).includes(v), "Choose from the list")])) as Record<KeepRule, typeof month>), sure: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  needRecentSignIn(p);
  const now = saved((await db.query("select settings from organisations where id = $1 for update", [p.organisationId])).rows[0].settings), choices = readChoices(i.choices);
  // Any rule that is new, or shorter than before, waits a week, so a slip can be put right before anything is gone.
  const sooner = keepRules.some((r) => choices[r.id] && (!now.choices[r.id] || choices[r.id]! < now.choices[r.id]!));
  if (sooner && !i.sure) throw new HttpError(400, "Tick the box to say you understand that deleted records cannot be brought back", { issues: [{ path: "sure", message: "Tick this to go ahead" }] });
  const from = Object.keys(choices).length ? (sooner ? new Date(Date.now() + graceDays * 86_400_000).toISOString() : now.from) : null;
  await db.query("update organisations set settings = settings || jsonb_build_object('retention', $2::jsonb) where id = $1", [p.organisationId, JSON.stringify({ choices, from })]);
  await audit("retention.changed", { type: "organisation", id: p.organisationId }, { before: now.choices, after: choices, from });
});
/** Keeps one record whatever the rules say, for a claim, a complaint or a police request. Putting one on is easy. Taking one off needs an administrator. */
const hold = action(z.object({ id: z.uuid(), on: z.boolean(), reason: z.string().trim().max(500).default("") }), async ({ p, db, audit }, i) => {
  need(p, i.on ? "record.review" : "admin.manage");
  if (i.on && i.reason.length < 5) throw new HttpError(400, "Say why it has to be kept");
  const done = await db.query("update records set hold_at = case when $2 then now() end, hold_by = case when $2 then $3::uuid end, hold_reason = case when $2 then $4 end where id = $1 and (hold_at is null) = $2 and sensitivity = 'standard' and (site_id is null or site_id = any($5::uuid[]))", [i.id, i.on, p.id, i.reason, p.siteIds]);
  if (!done.rowCount) throw notFoundError("That record");
  await audit(i.on ? "record.held" : "record.released", { type: "record", id: i.id }, i.on ? { reason: i.reason } : {});
});
export const retentionActions = { "retention.save": save, "record.hold": hold };
/** Each morning, once the week's wait is over. Up to 500 of each kind a day, and the audit trail says how many went, never what they were. */
export async function applyRetention(db: PoolClient, org: string, now = Date.now()): Promise<number> {
  const s = saved((await db.query("select settings from organisations where id = $1", [org])).rows[0]?.settings ?? {});
  // A conversation's own keeping period applies whatever the company's rules are, and never while it is held.
  const own = (await db.query("select purge_channel_messages(5000) as n")).rows[0].n as number;
  if (own) await writeAudit(db, org, null, "retention.deleted", undefined, { channelMessages: own });
  if (!s.from || Date.parse(s.from) > now) return own;
  const gone: Partial<Record<KeepRule, number>> = {};
  for (const r of keepRules) if (s.choices[r.id]) { const n = (await db.query(purge[r.id], [s.choices[r.id]])).rows[0].n as number; if (n) gone[r.id] = n; }
  const total = Object.values(gone).reduce((a, b) => a + b, 0);
  if (total) await writeAudit(db, org, null, "retention.deleted", undefined, gone);
  return total;
}
