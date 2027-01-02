import "server-only";
import type { PoolClient } from "pg";
import { judge, notesFor, type Candidate, type Note, type Conflict, type Held, type Item, type PersonFacts, type Rules, type SiteFacts } from "@/domain/shift-eligibility";
import { averagingWeeks } from "@/domain/working-time";
import { recheckDays } from "@/domain/licence-check";

export type { Conflict } from "@/domain/shift-eligibility";
export type OrgRules = Rules;
export const rulesFor = (settings: Record<string, unknown>, has: (module: "people" | "compliance") => boolean): Rules => ({ permanentPresence: settings.permanentPresence === true, people: has("people"), compliance: has("compliance"), minRestHours: 11, maxShiftHours: Number(settings.maxShiftHours ?? 13), recheckDays: recheckDays(settings) });

/** Everything the rules need about these people for any shift between two moments. Loaded once, however many shifts are being checked. */
export async function loadFacts(db: PoolClient, people: readonly string[], from: Date, to: Date, rules: Rules): Promise<Map<string, PersonFacts>> {
  const ids = [...new Set(people)];
  const rows = (await db.query("select id, display_name, active, stage, role, site_ids, to_char(starts_on, 'YYYY-MM-DD') as starts, to_char(ends_on, 'YYYY-MM-DD') as ends, opted_out_on is not null as opted, engaged_as, overseas_check from people where id = any($1::uuid[])", [ids])).rows;
  const shifts = (await db.query("select id, person_id, site_id, starts_at, ends_at, break_minutes from shifts where person_id = any($1::uuid[]) and status not in ('cancelled', 'missed') and starts_at > $2::timestamptz - make_interval(weeks => $4) and starts_at < $3::timestamptz + interval '8 days'", [ids, from, to, averagingWeeks(rules.permanentPresence) + 1])).rows;
  const items = (await db.query("select person_id, kind, title, status, data, site_id, to_char(expires_on, 'YYYY-MM-DD') as expires, (select to_char(max(c.checked_at), 'YYYY-MM-DD') from licence_checks c where c.item_id = items.id and c.result = 'active') as checked from items where person_id = any($1::uuid[]) and kind in ('leave', 'absence', 'licence', 'training', 'right-to-work', 'induction', 'restriction', 'screening', 'availability')", [ids])).rows;
  const held = new Map<string, Held[]>(), papers = new Map<string, Item[]>();
  for (const s of shifts) held.set(s.person_id, [...(held.get(s.person_id) ?? []), { id: s.id, siteId: s.site_id, start: s.starts_at, end: s.ends_at, breakMinutes: s.break_minutes }]);
  for (const i of items) papers.set(i.person_id, [...(papers.get(i.person_id) ?? []), { kind: i.kind, title: i.title, status: i.status, data: i.data, siteId: i.site_id, expires: i.expires, checked: i.checked }]);
  return new Map(rows.map((x) => [x.id as string, { name: x.display_name, active: x.active, stage: x.stage, everySite: x.role === "administrator", siteIds: x.site_ids, startsOn: x.starts, endsOn: x.ends, optedOut: x.opted, employmentType: x.engaged_as, overseasCheck: x.overseas_check, others: held.get(x.id) ?? [], items: papers.get(x.id) ?? [] }]));
}
export async function loadSites(db: PoolClient, ids: readonly string[]): Promise<Map<string, SiteFacts>> {
  return new Map((await db.query(`select ${siteColumns} from sites where id = any($1::uuid[])`, [ids])).rows.map((s) => [s.id as string, siteFacts(s)]));
}
/** The columns and shape every rule that looks at a site needs. */
export const siteColumns = "id, name, licence_type, induction_required, required_training, no_conditional, vulnerable, keyholding, lone_minutes, sia_in_house";
export const siteFacts = (s: Record<string, unknown>): SiteFacts => ({ licenceType: String(s.licence_type ?? ""), inHouse: s.sia_in_house === true, inductionRequired: s.induction_required === true, requiredTraining: (s.required_training as string[]) ?? [], noConditional: s.no_conditional === true, vulnerable: s.vulnerable === true, keyholding: s.keyholding === true, loneWorking: s.lone_minutes !== null && s.lone_minutes !== undefined });
/** Several people against one shift, or one person against it. */
export async function checkPeople(db: PoolClient, people: readonly string[], c: Candidate, rules: Rules): Promise<Map<string, Conflict[]>> {
  const facts = await loadFacts(db, people, c.start, c.end, rules), site = (await loadSites(db, [c.siteId])).get(c.siteId);
  return new Map([...facts].map(([id, f]) => [id, site ? judge(c, f, site, rules) : []]));
}
/** Two managers planning the same person at once would each see them free. The lock makes the second wait and see the first one's shift. Sorted, so two bulk runs cannot deadlock. */
export async function lockPeople(db: PoolClient, people: readonly string[]): Promise<void> {
  for (const id of [...new Set(people)].sort()) await db.query("select pg_advisory_xact_lock(hashtext($1))", [id]);
}

/** The same as checkPeople, with the notes that colour the rota: amber for papers running out, blue for conditions someone works under. */
export async function checkPeopleNoted(db: PoolClient, people: readonly string[], c: Candidate, rules: Rules): Promise<Map<string, { conflicts: Conflict[]; notes: Note[] }>> {
  const facts = await loadFacts(db, people, c.start, c.end, rules), site = (await loadSites(db, [c.siteId])).get(c.siteId);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(c.start);
  return new Map([...facts].map(([id, f]) => [id, site ? { conflicts: judge(c, f, site, rules), notes: notesFor(f, c.siteId, site, day, rules) } : { conflicts: [], notes: [] }]));
}
