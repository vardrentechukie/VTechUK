import "server-only";
import { inTenant } from "./action";
import type { Principal } from "./principal";
export type Note = { id: string; title: string; body: string; href: string; urgent: boolean; read_at: Date | null; created_at: Date };
export const myNotes = (p: Principal) => inTenant(p, async ({ db }) => (await db.query<Note>("select id, title, body, href, urgent, read_at, created_at from notifications where person_id = $1 order by id desc limit 60", [p.id])).rows);
export const counts = (p: Principal) => inTenant(p, async ({ db }) => (await db.query(`select
  (select count(*)::int from notifications where person_id = $1 and read_at is null) as notes,
  (select count(*)::int from messages m join channels c on c.id = m.channel_id left join channel_reads r on r.channel_id = c.id and r.person_id = $1 where m.author_id <> $1 and m.created_at > coalesce(r.read_at, '-infinity') and (case when c.members is not null then $1 = any(c.members) else c.site_id is null or c.site_id = any($2::uuid[]) end)) as chat`, [p.id, p.siteIds])).rows[0] as { notes: number; chat: number });
