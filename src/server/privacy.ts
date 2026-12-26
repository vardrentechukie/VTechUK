import "server-only";
import type { PoolClient } from "pg";
import yazl from "yazl";
import { z } from "zod";
import { toCsv } from "@/domain/csv-out";
import { answerBy, breachDuties, longestBy, removable, requestKinds, risks, type RequestKind, type Risk } from "@/domain/privacy";
import { dateText, fromLondon, localParts, whenText } from "@/domain/time";
import { action, inTenant, newReference } from "./action";
import { HttpError, notFoundError } from "./errors";
import { notify, peopleCovering } from "./notify";
import { zipResponse } from "./packs";
import { need, needRecentSignIn, type Principal } from "./principal";
import { loadRecord, visible } from "./records";

const today = () => localParts(new Date()).date, keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const day = z.iso.date("Enter a date"), maybe = day.nullish().or(z.literal("").transform(() => null)), text = (n: number) => z.string().trim().max(n).default("");
const past = (d: string, path: string) => { if (d > today()) throw new HttpError(400, "That date is in the future", { issues: [{ path, message: "That date is in the future" }] }); };
const stale = () => new HttpError(409, "Someone else has changed this. Reload the page to see the latest.", { code: "stale" });

// ------------------------------------------------------------------------------------------------------------------ Requests
export type RequestRow = { id: string; reference: string; kind: RequestKind; person_id: string | null; who: string; contact: string; detail: string; received_on: string; due_on: string; extended_why: string; acknowledged_on: string | null; status: "open" | "done" | "refused"; outcome: string; ended_at: Date | null; handler: string | null; created_at: Date; version: number };
const requestSql = "select r.*, to_char(r.received_on, 'YYYY-MM-DD') as received_on, to_char(r.due_on, 'YYYY-MM-DD') as due_on, to_char(r.acknowledged_on, 'YYYY-MM-DD') as acknowledged_on, h.display_name as handler from privacy_requests r left join people h on h.id = r.handled_by";
export type BreachRow = { id: string; reference: string; title: string; detail: string; found_at: Date; people: number | null; kinds: string; risk: Risk; why: string; ico_on: Date | null; ico_reference: string; told_on: string | null; done: string; closed_at: Date | null; version: number };
const breachSql = "select b.*, to_char(b.told_on, 'YYYY-MM-DD') as told_on from privacy_breaches b";
export const privacyBoard = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "admin.manage"); return { requests: (await db.query<RequestRow>(`${requestSql} order by r.status = 'open' desc, case when r.status = 'open' then r.due_on end, r.created_at desc limit 200`)).rows, breaches: (await db.query<BreachRow>(`${breachSql} order by b.closed_at is null desc, b.found_at desc limit 100`)).rows }; });
export const privacyRequest = (p: Principal, id: string) => inTenant(p, async ({ db }) => { need(p, "admin.manage"); const r = z.uuid().safeParse(id).success ? (await db.query<RequestRow>(`${requestSql} where r.id = $1`, [id])).rows[0] : null; if (!r) throw notFoundError("That request"); return r; });
export const myRequests = async (db: PoolClient, p: Principal) => (await db.query<RequestRow>(`${requestSql} where r.person_id = $1 and r.created_by = $1 and r.created_at > now() - interval '12 months' order by r.created_at desc limit 10`, [p.id])).rows;

const add = action(z.object({ kind: z.enum(keys(requestKinds), "Choose what they asked for"), who: z.string().trim().min(2, "Say who asked").max(160), contact: text(200), detail: text(4000), receivedOn: day }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage"); past(i.receivedOn, "receivedOn");
  const reference = await newReference(db, "privacy_requests", "PRV"), id = (await db.query("insert into privacy_requests (organisation_id, reference, kind, who, contact, detail, received_on, due_on, handled_by, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) returning id", [p.organisationId, reference, i.kind, i.who, i.contact, i.detail, i.receivedOn, answerBy(i.kind, i.receivedOn), p.id])).rows[0].id;
  await audit("privacy.request_added", { type: "privacy_request", id }, { reference, kind: i.kind }); return { id };
});
/** Anyone can ask from their own phone. Their manager does not need to know: only administrators are told. */
const ask = action(z.object({ kind: z.enum(keys(requestKinds), "Choose what you want"), detail: text(2000) }), async ({ p, db, audit }, i) => {
  if ((await db.query("select 1 from privacy_requests where person_id = $1 and kind = $2 and status = 'open'", [p.id, i.kind])).rowCount) throw new HttpError(409, "You have already asked for this. It is being dealt with.");
  if (i.kind !== "copy" && i.detail.length < 5) throw new HttpError(400, "Say a little more, so they know what to do", { issues: [{ path: "detail", message: "Say a little more" }] });
  const reference = await newReference(db, "privacy_requests", "PRV"), id = (await db.query("insert into privacy_requests (organisation_id, reference, kind, person_id, who, detail, received_on, due_on, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $4) returning id", [p.organisationId, reference, i.kind, p.id, p.name, i.detail, today(), answerBy(i.kind, today())])).rows[0].id;
  await notify(db, p.organisationId, await peopleCovering(db, null, ["administrator"]), { title: "Someone has made a privacy request", body: `${reference}. Answer by ${dateText(answerBy(i.kind, today()))}`, href: `/office/privacy/${id}` });
  await audit("privacy.request_made", { type: "privacy_request", id }, { reference, kind: i.kind }); return { reference };
});
const work = action(z.object({ id: z.uuid(), version: z.coerce.number().int(), status: z.enum(["open", "done", "refused"]), acknowledgedOn: maybe, extend: z.boolean().default(false), extendedWhy: text(1000), outcome: text(4000) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage");
  const r = (await db.query<RequestRow>(`${requestSql} where r.id = $1 for update of r`, [i.id])).rows[0];
  if (!r) throw notFoundError("That request"); if (r.version !== i.version) throw stale();
  if (i.acknowledgedOn) past(i.acknowledgedOn, "acknowledgedOn");
  if (i.status !== "open" && i.outcome.length < 5) throw new HttpError(400, i.status === "refused" ? "Say why, as you must tell them" : "Say what was done", { issues: [{ path: "outcome", message: i.status === "refused" ? "Say why" : "Say what was done" }] });
  if (i.extend && r.kind === "complaint") throw new HttpError(400, "Only a request can be extended. A complaint has to be acknowledged within 30 days.", { issues: [{ path: "extend", message: "A complaint cannot be extended" }] });
  if (i.extend && i.extendedWhy.length < 5) throw new HttpError(400, "Say why it needs longer. You must tell them within the first month.", { issues: [{ path: "extendedWhy", message: "Say why it needs longer" }] });
  if (i.extend && !r.extended_why && today() > r.due_on) throw new HttpError(409, "It is too late to extend this. They had to be told within the first month.");
  await db.query("update privacy_requests set status = $2, acknowledged_on = $3, extended_why = $4, due_on = $5, outcome = $6, handled_by = $7, ended_at = case when $2 = 'open' then null else coalesce(ended_at, now()) end, version = version + 1 where id = $1", [i.id, i.status, i.acknowledgedOn ?? null, i.extend ? i.extendedWhy : "", i.extend ? longestBy(r.received_on) : answerBy(r.kind, r.received_on), i.outcome, p.id]);
  if (r.person_id && i.status !== r.status && i.status !== "open") await notify(db, p.organisationId, [r.person_id], { title: "Your privacy request has been answered", body: r.reference, href: "/field/privacy" });
  await audit("privacy.request_changed", { type: "privacy_request", id: i.id }, { reference: r.reference, status: i.status });
});

// ------------------------------------------------------------------------------------------------------------------ Breaches
const breach = action(z.object({ id: z.uuid().nullish(), version: z.coerce.number().int().default(0), title: z.string().trim().min(3, "Say what happened in a few words").max(160), detail: text(4000), foundOn: day, foundAt: z.iso.time({ precision: -1, error: "Enter a time" }), people: z.union([z.literal("").transform(() => null), z.null(), z.coerce.number().int().min(0).max(10_000_000)]).default(null), kinds: text(500), risk: z.enum(keys(risks)).default("unknown"), why: text(2000), icoOn: maybe, icoAt: z.iso.time({ precision: -1 }).or(z.literal("")).default(""), icoReference: text(80), toldOn: maybe, done: text(4000), close: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage"); past(i.foundOn, "foundOn"); if (i.icoOn) past(i.icoOn, "icoOn"); if (i.toldOn) past(i.toldOn, "toldOn");
  const found = fromLondon(i.foundOn, i.foundAt), ico = i.icoOn ? fromLondon(i.icoOn, i.icoAt || "12:00") : null, closing = i.close ? new Date() : null;
  if (i.risk === "unlikely" && i.why.length < 10) throw new HttpError(400, "Say why it is unlikely to harm anyone. The ICO can ask to see this.", { issues: [{ path: "why", message: "Say how you decided" }] });
  if (i.close) { const left = breachDuties({ found_at: found, risk: i.risk, ico_on: ico, told_on: i.toldOn ?? null, closed_at: null }, new Date()); if (left.length) throw new HttpError(409, `Before you close it: ${left[0].text.toLowerCase()}.`, { issues: [{ path: "close", message: left[0].text }] }); }
  const values = [i.title, i.detail, found, i.people, i.kinds, i.risk, i.why, ico, i.icoReference, i.toldOn ?? null, i.done, closing];
  if (!i.id) {
    const reference = await newReference(db, "privacy_breaches", "BRE"), id = (await db.query("insert into privacy_breaches (organisation_id, created_by, reference, title, detail, found_at, people, kinds, risk, why, ico_on, ico_reference, told_on, done, closed_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id", [p.organisationId, p.id, reference, ...values])).rows[0].id;
    await notify(db, p.organisationId, (await peopleCovering(db, null, ["administrator"])).filter((x) => x !== p.id), { title: "A data breach has been recorded", body: `${reference}. The ICO may need to be told within 72 hours`, href: "/office/privacy", urgent: true });
    await audit("privacy.breach_added", { type: "privacy_breach", id }, { reference, risk: i.risk }); return { id };
  }
  const done = await db.query("update privacy_breaches set title = $3, detail = $4, found_at = $5, people = $6, kinds = $7, risk = $8, why = $9, ico_on = $10, ico_reference = $11, told_on = $12, done = $13, closed_at = $14, version = version + 1 where id = $1 and version = $2 returning reference", [i.id, i.version, ...values]);
  if (!done.rowCount) throw (await db.query("select 1 from privacy_breaches where id = $1", [i.id])).rowCount ? stale() : notFoundError("That breach");
  await audit("privacy.breach_changed", { type: "privacy_breach", id: i.id }, { reference: done.rows[0].reference, risk: i.risk, closed: i.close });
});
/** Each morning: anything due within five days, and any breach with something still to do. */
export async function remindRequests(db: PoolClient, org: string): Promise<number> {
  const due = (await db.query("select reference, to_char(due_on, 'YYYY-MM-DD') as due from privacy_requests where status = 'open' and due_on <= current_date + 5 and not (kind = 'complaint' and acknowledged_on is not null) order by due_on limit 20")).rows, open = (await db.query<BreachRow>(`${breachSql} where b.closed_at is null`)).rows.filter((b) => breachDuties(b, new Date()).length);
  if (!due.length && !open.length) return 0;
  await notify(db, org, await peopleCovering(db, null, ["administrator"]), { title: open.length ? "A data breach needs a decision" : "A privacy request is due", body: open[0]?.reference ?? `${due[0].reference}, by ${dateText(due[0].due)}`, href: "/office/privacy", urgent: open.length > 0 });
  return due.length + open.length;
}

// ------------------------------------------------------------------------------------------------------------------ Finding and removing
export type Found = { what: "record" | "item"; id: string; reference: string; title: string; when: Date | string; held: boolean; href: string; files: number };
/** Everywhere a name, number or address is written, in what this person may read. Sent as an action, so that the name is never part of a web address or a log. */
export type FoundAll = { found: Found[]; people: { id: string; name: string; stage: string }[]; clients: { id: string; name: string; email: string }[]; messages: number; hidden: boolean };
const find = action(z.object({ q: z.string().trim().min(3, "Type at least three letters or numbers").max(100) }), async ({ p, db, audit }, { q: words }) => {
  need(p, "admin.manage");
  const q = `%${words.trim().replace(/[\\%_]/g, "\\$&")}%`, v = visible(p, 2);
  const like = (cols: string) => `(${cols}) ilike $1`, records = (await db.query(`select r.id, r.reference, r.title, r.occurred_at as when, r.hold_at is not null as held, (select count(*)::int from evidence e where e.record_id = r.id) as files from records r where ${v.sql} and (${like("r.title || ' ' || r.body || ' ' || r.data::text")} or exists (select 1 from record_versions w where w.record_id = r.id and ${like("w.title || ' ' || w.body || ' ' || coalesce(w.data::text, '')")}) or exists (select 1 from incident_log l where l.record_id = r.id and ${like("l.note")}) or exists (select 1 from responses s where s.record_id = r.id and ${like("s.note")})) order by r.occurred_at desc limit 200`, [q, ...v.params])).rows;
  const items = (await db.query(`select i.id, i.kind, i.reference, i.title, i.updated_at as when from items i where (i.kind not in ('subject', 'vehicle', 'exclusion') or $2) and (${like("i.title || ' ' || i.data::text")} or exists (select 1 from item_versions w where w.item_id = i.id and ${like("w.title || ' ' || w.data::text")})) order by i.updated_at desc limit 200`, [q, p.intelOpen])).rows;
  const people = (await db.query(`select id, display_name as name, stage from people where ${like("display_name || ' ' || email || ' ' || phone")} order by 2 limit 50`, [q])).rows as { id: string; name: string; stage: string }[], clients = (await db.query(`select id, name, email from client_users where ${like("name || ' ' || email")} limit 50`, [q])).rows as { id: string; name: string; email: string }[], messages = (await db.query(`select count(*)::int as n from messages where ${like("body")}`, [q])).rows[0].n as number;
  // What was looked for is not kept: it is a name.
  await audit("privacy.searched", undefined, { found: records.length + items.length + people.length + clients.length });
  const found: Found[] = [...records.map((r) => ({ what: "record" as const, id: r.id, reference: r.reference, title: r.title, when: r.when, held: r.held, files: r.files, href: `/office/records/${r.id}` })), ...items.map((i) => ({ what: "item" as const, id: i.id, reference: i.reference, title: i.title, when: i.when, held: false, files: 0, href: `/office/registers/${i.kind}/${i.id}` }))];
  return { found, people, clients, messages, hidden: !(p.can("medical.read") && p.intelOpen) } satisfies FoundAll;
});
/** Takes words out of an entry, every earlier version of it and its follow-up. This is the one thing that changes history, so it says that it happened, and never what was taken out. */
const remove = action(z.object({ what: z.enum(["record", "item"]), id: z.uuid(), words: z.string().max(2000), why: z.string().trim().min(5, "Say why, without the person’s name").max(500), sure: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage"); needRecentSignIn(p);
  const words = removable(i.words);
  if (!words.length || words.length > 20 || words.some((w) => w.length < 3)) throw new HttpError(400, "Write up to 20 things to take out, one on each line, each at least three letters", { issues: [{ path: "words", message: "At least three letters each, one on each line" }] });
  if (words.some((w) => i.why.toLowerCase().includes(w.toLowerCase()))) throw new HttpError(400, "Leave the person out of the reason, as it is kept", { issues: [{ path: "why", message: "This repeats what you are taking out" }] });
  if (!i.sure) throw new HttpError(400, "Tick the box to say you understand it cannot be brought back", { issues: [{ path: "sure", message: "Tick this to go ahead" }] });
  let reference: string;
  if (i.what === "record") { const r = await loadRecord(db, p, i.id, true); reference = r.reference; if ((r as unknown as { hold_at: Date | null }).hold_at) throw new HttpError(409, "This record is being kept on purpose. Take off the hold first, if you should."); }
  else { const r = (await db.query("select reference, kind from items where id = $1 for update", [i.id])).rows[0]; if (!r || (["subject", "vehicle", "exclusion"].includes(r.kind) && !p.intelOpen)) throw notFoundError("That entry"); reference = r.reference; }
  await db.query("select redact_entry($1, $2, $3, $4)", [i.what, i.id, words, p.id]);
  await audit("privacy.details_removed", { type: i.what, id: i.id }, { reference, pieces: words.length, why: i.why });
});
const forget = action(z.object({ id: z.uuid(), name: z.boolean().default(false), sure: z.boolean().default(false) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage"); needRecentSignIn(p);
  const who = (await db.query("select stage, to_char(ends_on, 'YYYY-MM-DD') as ends, ends_on <= current_date - interval '24 months' as long from people where id = $1", [i.id])).rows[0];
  if (!who) throw notFoundError("That person");
  if (who.stage !== "left") throw new HttpError(409, "Only for people who have left");
  if (i.name && !who.long) throw new HttpError(409, "Their name has to stay for two years after their last day, because right-to-work checks do", { issues: [{ path: "name", message: "Not until two years after they left" }] });
  if (!i.sure) throw new HttpError(400, "Tick the box to say you understand it cannot be brought back", { issues: [{ path: "sure", message: "Tick this to go ahead" }] });
  await db.query("select forget_person($1, $2)", [i.id, i.name]);
  await audit("privacy.leaver_details_removed", { type: "person", id: i.id }, { name: i.name });
});
/** Stops anyone opening, sharing or bundling a file. The stored copy stays until its time is up. */
const withhold = action(z.object({ id: z.uuid(), on: z.boolean(), why: text(300) }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage"); needRecentSignIn(p);
  const e = (await db.query("select record_id, status from evidence where id = $1 for update", [i.id])).rows[0];
  if (!e) throw notFoundError("That file"); await loadRecord(db, p, e.record_id);
  if (e.status !== (i.on ? "verified" : "withheld")) throw new HttpError(409, "That has already been done, or the file did not pass its checks");
  if (i.on && i.why.length < 5) throw new HttpError(400, "Say why", { issues: [{ path: "why", message: "Say why" }] });
  await db.query("update evidence set status = $2 where id = $1 or (parent_id = $1 and status = $3)", [i.id, i.on ? "withheld" : "verified", e.status]);
  await db.query("insert into custody_events (organisation_id, evidence_id, actor_id, action, detail) values ($1, $2, $3, $4, $5)", [p.organisationId, i.id, p.id, i.on ? "Put out of use" : "Back in use", i.why]);
  await audit(i.on ? "evidence.withheld" : "evidence.released", { type: "evidence", id: i.id });
});
export const privacyActions = { "privacy.add": add, "privacy.ask": ask, "privacy.work": work, "privacy.breach": breach, "privacy.find": find, "privacy.remove": remove, "privacy.forget": forget, "evidence.withhold": withhold };

// ------------------------------------------------------------------------------------------------------------------ A copy for the person
/** Everything kept about someone who works here, as spreadsheets. The administrator reads it before it is handed over, because it can mention other people. */
export async function personCopy(p: Principal, id: string): Promise<Response> {
  need(p, "admin.manage"); needRecentSignIn(p);
  if (!z.uuid().safeParse(id).success) throw notFoundError("That person");
  const zip = new yazl.ZipFile(), sheets: string[] = [];
  await inTenant(p, async ({ db, audit }) => {
    const who = (await db.query("select * from people where id = $1", [id])).rows[0]; if (!who) throw notFoundError("That person");
    const sheet = (name: string, heads: string[], rows: unknown[][]) => { if (rows.length) { sheets.push(`${name}.csv: ${rows.length}`); zip.addBuffer(Buffer.from(toCsv(heads, rows)), `${name}.csv`); } };
    const rows = async (sql: string) => (await db.query({ text: sql, values: [id], rowMode: "array" })).rows as unknown[][];
    const said = (v: unknown): string => (v === null || v === undefined ? "" : Array.isArray(v) ? v.map(said).join(", ") : v instanceof Date ? whenText(v) : typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k}: ${said(x)}`).join("; ") : String(v));
    const hidden = new Set(["organisation_id", "identity_subject", "version", "site_ids"]), sites = (await db.query("select name from sites where id = any($1::uuid[]) order by 1", [who.site_ids])).rows.map((s) => s.name);
    sheet("about you", ["What", "Value"], [...Object.entries(who).filter(([k, v]) => !hidden.has(k) && said(v)).map(([k, v]) => [k.replaceAll("_", " "), said(v)]), ["sites", sites.join(", ")]]);
    sheet("papers, training, leave and requests", ["Reference", "Register", "Title", "Status", "Runs out", "Details", "Added"], (await rows("select reference, kind, title, status, to_char(expires_on, 'YYYY-MM-DD'), data, created_at from items where person_id = $1 order by created_at")).map((r) => r.map((x, n) => (n === 5 ? said(x) : x))));
    sheet("notes about you", ["Note", "Written"], await rows("select body, created_at from person_notes where person_id = $1 order by created_at"));
    sheet("shifts", ["Site", "Planned start", "Planned end", "Started", "Finished", "Worked minutes", "Status"], await rows("select s.name, h.starts_at, h.ends_at, h.started_at, h.finished_at, h.worked_minutes, h.status from shifts h join sites s on s.id = h.site_id where h.person_id = $1 and h.status <> 'draft' order by h.starts_at"));
    sheet("patrol points", ["Point", "When"], await rows("select i.title, c.scanned_at from patrol_scans c join items i on i.id = c.checkpoint_id where c.person_id = $1 order by c.scanned_at"));
    if (p.can("payroll.manage")) sheet("pay", ["Pay run", "From", "To", "Details"], (await rows("select r.reference, to_char(r.period_start, 'YYYY-MM-DD'), to_char(r.period_end, 'YYYY-MM-DD'), l.line from pay_lines l join pay_runs r on r.id = l.pay_run_id where l.person_id = $1 order by r.period_start")).map((r) => r.map((x, n) => (n === 3 ? said(x) : x))));
    sheet("reports you wrote", ["Reference", "Type", "Title", "What you wrote", "Happened"], await rows("select reference, type, title, body, occurred_at from records where author_id = $1 order by occurred_at"));
    sheet("messages you sent", ["Channel", "Message", "Sent"], await rows("select c.name, m.body, m.created_at from messages m join channels c on c.id = m.channel_id where m.author_id = $1 order by m.created_at"));
    sheet("documents you signed", ["Document", "Version", "Signed"], await rows("select d.title, g.version, g.signed_at from document_signatures g join documents d on d.id = g.document_id where g.person_id = $1 order by g.signed_at"));
    sheet("signing in", ["Signed in with", "Device", "When"], await rows("select method, device, auth_at from sessions where person_id = $1 order by auth_at"));
    sheet("what you did in Vardren", ["What", "When"], await rows("select action, created_at from audit_events where actor_id = $1 order by id"));
    sheet("what others did about you", ["What", "When"], await rows("select action, created_at from audit_events where target_id = $1 and actor_id is distinct from $1 order by id"));
    const mention = (await db.query("select count(*)::int as n from records where author_id <> $1 and (title || ' ' || body || ' ' || data::text) ilike '%' || $2 || '%'", [id, who.display_name.replace(/[\\%_]/g, "\\$&")])).rows[0].n;
    zip.addBuffer(Buffer.from([`Information about ${who.display_name}`, `Made by ${p.name} at ${p.organisationName}, ${whenText(new Date())}`, "", ...sheets.map((s) => `${s} ${s.endsWith(": 1") ? "line" : "lines"}`), "", "BEFORE YOU HAND THIS OVER, DELETE THIS FILE AFTER DOING WHAT IT SAYS", "1. Check who asked, if you are not sure.", "2. Read it. Take out other people’s details unless they agree or it is reasonable to leave them in.", `3. ${mention ? `Their name is written in ${mention} report${mention === 1 ? "" : "s"} by other people, which ${mention === 1 ? "is" : "are"} not in here. Find ${mention === 1 ? "it" : "them"} in Privacy, and add what is about them.` : "Their name is not written in anyone else’s reports."}`, "4. Photos, CCTV, paper files and email outside Vardren count too.", "5. Send it with your privacy notice, or tell them where that is, along with why you hold it, who you share it with, how long you keep it, their other rights, and that they can complain to the ICO.", ...(p.can("payroll.manage") ? [] : ["6. Pay is not in here, because you cannot open payroll. Ask someone who can."])].join("\r\n")), "READ THIS FIRST.txt");
    await audit("privacy.copy_made", { type: "person", id });
  });
  return zipResponse(zip, `information-${localParts(new Date()).date}.zip`);
}
