import "server-only";
import type { PoolClient } from "pg";

export type Note = { title: string; body?: string; href: string; urgent?: boolean };

/**
 * Puts a notification in each person's list. Urgent ones are also queued as email and push. Those leave the platform, so they carry only the
 * title and a link: never names, places or details.
 */
export async function notify(db: PoolClient, org: string, people: readonly string[], note: Note): Promise<void> {
  const ids = [...new Set(people)];
  if (!ids.length) return;
  await db.query("insert into notifications (organisation_id, person_id, title, body, href, urgent) select $1, x, $3, $4, $5, $6 from unnest($2::uuid[]) x",
    [org, ids, note.title, note.body ?? "", note.href, note.urgent ?? false]);
  await db.query("insert into outbox (organisation_id, channel, payload) select $1, 'push', jsonb_build_object('endpoint', endpoint, 'title', $3::text, 'href', $4::text) from push_subscriptions where person_id = any($2::uuid[])",
    [org, ids, note.title, note.href]);
  if (note.urgent) await db.query("insert into outbox (organisation_id, channel, payload) select $1, 'email', jsonb_build_object('to', email, 'subject', $3::text, 'text', 'Open Vardren to see the details and respond.', 'href', $4::text) from people where id = any($2::uuid[]) and active",
    [org, ids, note.title, note.href]);
}

/** Active people with one of these roles who cover the site. Administrators cover every site. */
export async function peopleCovering(db: PoolClient, siteId: string | null, roles: readonly string[]): Promise<string[]> {
  const { rows } = await db.query("select id from people where active and role = any($1) and (role = 'administrator' or $2::uuid is null or $2 = any(site_ids))", [roles, siteId]);
  return rows.map((r) => r.id);
}
