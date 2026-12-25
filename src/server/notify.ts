import "server-only";
import type { PoolClient } from "pg";
import type { Letter } from "@/domain/letter";
import { quietUntil, whenText } from "@/domain/time";

export type Note = { title: string; body?: string; href: string; urgent?: boolean; /** Send the phone alert at once even at night, without the email that urgent ones get. */ now?: boolean };

/**
 * Puts a notification in each person's list. Urgent ones are also queued as email and push. Those leave the platform, so they carry only the
 * title and a link: never names, places or details.
 */
export async function notify(db: PoolClient, org: string, people: readonly string[], note: Note): Promise<void> {
  const ids = [...new Set(people)];
  if (!ids.length) return;
  await db.query("insert into notifications (organisation_id, person_id, title, body, href, urgent) select $1, x, $3, $4, $5, $6 from unnest($2::uuid[]) x",
    [org, ids, note.title, note.body ?? "", note.href, note.urgent ?? false]);
  // Routine alerts wait for the morning, except for people who are working.
  const held = note.urgent || note.now ? null : quietUntil(new Date());
  await db.query(`insert into outbox (organisation_id, channel, payload, next_attempt_at) select $1, 'push', jsonb_build_object('endpoint', s.endpoint, 'title', $3::text, 'href', $4::text),
      case when $5::timestamptz is null or exists (select 1 from shifts h where h.person_id = s.person_id and h.status = 'on') or (select o.settings->>'quietHours' from organisations o where o.id = $1) = 'false' then now() else $5 end
    from push_subscriptions s where s.person_id = any($2::uuid[])`, [org, ids, note.title, note.href, held]);
  if (note.urgent) await db.query("insert into outbox (organisation_id, channel, payload) select $1, 'email', $3::jsonb || jsonb_build_object('to', email) from people where id = any($2::uuid[]) and active",
    [org, ids, JSON.stringify({ subject: note.title, urgent: true, text: "Open Vardren to see the details and respond. They are not in this email, to keep them private.", facts: [["Raised", whenText(new Date())]], action: "See the details", href: note.href } satisfies Omit<Letter, "link"> & { href: string })]);
}

/** Active people with one of these roles who cover the site. Administrators cover every site. */
export async function peopleCovering(db: PoolClient, siteId: string | null, roles: readonly string[]): Promise<string[]> {
  const { rows } = await db.query("select id from people where active and role = any($1) and (role = 'administrator' or $2::uuid is null or $2 = any(site_ids))", [roles, siteId]);
  return rows.map((r) => r.id);
}
