import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { historyKinds } from "./registers";
import { localParts } from "@/domain/time";
import { vettingCase } from "@/domain/vetting";
import { limit, newReference, parse, writeAudit } from "./action";
import { withTenant } from "./db";
import { HttpError, notFoundError } from "./errors";
import { requestReference } from "./recruit";
import { beginFile, fileMeta, finishFile, loadTemplates, logEvent, notifyReviewers, syncIssues } from "./vetting";

/**
 * The page a person being vetted fills in, reached through the link they were emailed. No account: the link is the key, only its hash is
 * stored, it stops when the office closes it or after 30 days, and it only ever reaches that one person's own case.
 */
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
type Link = { org: string; id: string; person_id: string; created_by: string; email: string; details: Record<string, unknown>; declarations: Record<string, unknown>; submitted_at: Date | null; company: string; name: string; template_id: string | null };
async function withLink<T>(token: string, work: (db: PoolClient, l: Link) => Promise<T>): Promise<T | null> {
  const [org, secret] = token.split(".");
  if (!z.uuid().safeParse(org).success || !secret || secret.length < 20 || secret.length > 100) return null;
  return withTenant(org, async (db) => {
    const l = (await db.query("select l.id, l.person_id, l.created_by, l.email, l.details, l.declarations, l.submitted_at, o.legal_name as company, x.display_name as name, x.template_id from vetting_links l join people x on x.id = l.person_id join organisations o on o.id = l.organisation_id where l.token_hash = $1 and l.closed_at is null and l.expires_at > now() and o.status = 'active' and x.stage <> 'left'", [hash(secret)])).rows[0];
    if (!l) return null;
    await db.query("update vetting_links set last_seen_at = now() where id = $1", [l.id]);
    return work(db, { org, ...l });
  });
}

async function screeningFor(db: PoolClient, l: Link, create: boolean): Promise<string | null> {
  const s = (await db.query("select id, status from items where person_id = $1 and kind = 'screening' order by (status in ('open', 'conditional')) desc, created_at desc limit 1", [l.person_id])).rows[0];
  if (s && ["open", "conditional", "limited", "expired"].includes(s.status)) return s.id;
  if (!create) return null;
  const standard = String(((await db.query("select settings from organisations where id = $1", [l.org])).rows[0]?.settings ?? {}).vettingStandard ?? "").includes("BS 7858") ? "BS 7858" : "Client's own standard";
  const data = { standard, startedOn: localParts(new Date()).date }, reference = await newReference(db, "items", "SCR");
  const id = (await db.query("insert into items (organisation_id, kind, reference, title, data, status, person_id, created_by) values ($1, 'screening', $2, $3, $4, 'open', $5, $6) returning id", [l.org, reference, standard, JSON.stringify(data), l.person_id, l.created_by])).rows[0].id as string;
  await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) values ($1, $2, 1, $3, $4, 'open', $5, 'Started when the person began their vetting page')", [l.org, id, standard, JSON.stringify(data), l.created_by]);
  return id;
}

/** What the person sees: what is still needed, in plain words, and what they have already given. Nothing an office person wrote about them. */
export const openPortal = (token: string) => withLink(token, async (db, l) => {
  const template = l.template_id ? (await loadTemplates(db, true)).find((t) => t.id === l.template_id) ?? null : null;
  const items = (await db.query("select kind, title, status, data, site_id, to_char(expires_on, 'YYYY-MM-DD') as expires from items where person_id = $1 and kind in ('licence', 'right-to-work', 'screening', 'training')", [l.person_id])).rows.map((i) => ({ kind: i.kind, title: i.title, status: i.status, data: i.data, siteId: i.site_id, expires: i.expires }));
  const referees = (await db.query("select id, title, status, data->>'organisation' as organisation, data->>'email' as email, data from items where person_id = $1 and kind = 'reference' order by created_at", [l.person_id])).rows;
  const files = (await db.query("select id, doc_type, filename, status, review_note, created_at from vetting_files where person_id = $1 and status not in ('uploading') order by created_at desc", [l.person_id])).rows;
  const addresses = (await db.query("select id, to_char(from_day, 'YYYY-MM-DD') as from, to_char(to_day, 'YYYY-MM-DD') as to, address, postcode, verified_at is not null as checked from address_history where person_id = $1 order by from_day desc", [l.person_id])).rows;
  const scr = await screeningFor(db, l, false);
  const history = scr ? (await db.query("select id, to_char(from_day, 'YYYY-MM-DD') as from, to_char(to_day, 'YYYY-MM-DD') as to, activity, detail, verified_at is not null as checked from screening_history where item_id = $1 order by from_day desc", [scr])).rows : [];
  const messages = (await db.query("select from_candidate, body, created_at from vetting_messages where person_id = $1 order by created_at", [l.person_id])).rows;
  const scrData = scr ? (await db.query("select data from items where id = $1", [scr])).rows[0]?.data : null;
  const steps = vettingCase({ createdOn: "", template, items, references: referees.map((r) => ({ status: r.status, data: r.data })), files: files.map((f) => ({ docType: f.doc_type, status: f.status })), addresses: addresses.map((a) => ({ from: a.from, to: a.to, verified: a.checked })), employment: history.map((h) => ({ from: h.from, to: h.to, activity: h.activity, detail: h.detail, verified: h.checked })), screeningStarted: scrData?.startedOn ?? null, historyFrom: scrData?.historyFrom ?? null, openExceptions: 0, approvals: [], manual: {} }, localParts(new Date()).date);
  const mine = ["identity", "address", "employment", "references", "documents", "licence", "right-to-work"];
  return {
    company: l.company, first: l.name.split(" ")[0], details: l.details, declared: l.declarations, submitted: l.submitted_at,
    needs: { documents: template?.documents ?? ["Identity document", "Right-to-work evidence"], historyYears: template?.historyYears ?? 5, addressYears: template?.addressYears ?? 5, references: template?.referencesNeeded ?? 2, licence: template?.licenceType ?? "" },
    steps: steps.filter((s) => mine.includes(s.id)).map((s) => ({ id: s.id, label: s.label, done: ["done", "not_needed"].includes(s.state), next: s.candidate, detail: s.detail })),
    referees: referees.map((r) => ({ id: r.id, name: r.title, organisation: r.organisation ?? "", status: r.status })), files: files.map((f) => ({ id: f.id, type: f.doc_type, filename: f.filename, status: f.status, note: f.status === "rejected" ? f.review_note : "" })),
    addresses, history, messages, historyKinds,
  };
});

const text = (max: number) => z.string().trim().max(max).default("");
const day = z.iso.date("Enter a date");
const inputs = {
  details: z.object({ legalName: z.string().trim().min(2, "Enter your full name as it appears on your passport or licence").max(120), otherNames: text(200), dateOfBirth: day, phone: text(30) }),
  "address.add": z.object({ from: day, to: day.or(z.literal("")).default(""), address: z.string().trim().min(3, "Enter the address").max(300), postcode: text(12) }),
  "address.remove": z.object({ id: z.uuid() }),
  "history.add": z.object({ from: day, to: day, activity: z.enum(historyKinds), detail: z.string().trim().min(2, "Say who you worked for, or what you were doing").max(300) }),
  "history.remove": z.object({ id: z.uuid() }),
  "referee.add": z.object({ name: z.string().trim().min(2, "Enter the referee's name").max(120), email: z.email("Enter the referee's email address"), organisation: text(120), relationship: text(120), from: day.or(z.literal("")).default(""), to: day.or(z.literal("")).default("") }),
  declare: z.object({ signedAs: z.string().trim().min(3, "Type your full name").max(120), truthful: z.literal(true, "Confirm that what you have given is true"), consent: z.literal(true, "Confirm you agree to the checks") }),
  message: z.object({ body: z.string().trim().min(1, "Write your question").max(2000) }),
  "file.begin": fileMeta,
  "file.done": z.object({ id: z.uuid() }),
  submit: z.object({}),
};
export type PortalAction = keyof typeof inputs;
export const portalInput = z.object({ token: z.string().min(20).max(200), action: z.enum(Object.keys(inputs) as [PortalAction, ...PortalAction[]]), data: z.unknown().default({}) });

/** One change from the person's page. Every change is recorded in their case, marked as coming from them. */
export async function portalAct(raw: unknown, ip: string): Promise<object> {
  const { token, action, data } = parse(portalInput, raw);
  await limit(`vetting:${ip}`, 300, 3600);
  if (action === "file.done") {
    const found = await withLink(token, async (_db, l) => l);
    if (!found) throw new HttpError(410, "This link has stopped working. Ask the company for a new one.");
    const i = parse(inputs["file.done"], data);
    return { status: await finishFile((work) => withTenant(found.org, work), i.id, { link: found.id }) };
  }
  const done = await withLink(token, async (db, l) => {
    const log = (what: string, step: string, detail: object = {}) => logEvent(db, l.org, l.person_id, what, { step, candidate: true, detail });
    switch (action) {
      case "details": {
        const i = parse(inputs.details, data);
        await db.query("update vetting_links set details = $2 where id = $1", [l.id, JSON.stringify(i)]);
        await log("gave their details", "identity"); await syncIssues(db, l.org, l.person_id); return {};
      }
      case "address.add": {
        const i = parse(inputs["address.add"], data);
        if (i.to && i.to < i.from) throw new HttpError(400, "You must have moved out after you moved in", { issues: [{ path: "to", message: "You must have moved out after you moved in" }] });
        if ((await db.query("select count(*)::int as n from address_history where person_id = $1", [l.person_id])).rows[0].n >= 30) throw new HttpError(409, "That is as many addresses as the page can take. Ask the office to help.");
        await db.query("insert into address_history (organisation_id, person_id, from_day, to_day, address, postcode, source) values ($1, $2, $3, $4, $5, $6, 'candidate')", [l.org, l.person_id, i.from, i.to || null, i.address, i.postcode.toUpperCase()]);
        await log("added an address", "address"); await syncIssues(db, l.org, l.person_id); return {};
      }
      case "address.remove": {
        const i = parse(inputs["address.remove"], data);
        if (!(await db.query("delete from address_history where id = $1 and person_id = $2 and source = 'candidate' and verified_at is null", [i.id, l.person_id])).rowCount) throw notFoundError("That address");
        await log("removed an address", "address"); await syncIssues(db, l.org, l.person_id); return {};
      }
      case "history.add": {
        const i = parse(inputs["history.add"], data);
        if (i.to < i.from) throw new HttpError(400, "The end must be after the start", { issues: [{ path: "to", message: "The end must be after the start" }] });
        const scr = await screeningFor(db, l, true);
        if ((await db.query("select count(*)::int as n from screening_history where item_id = $1", [scr])).rows[0].n >= 40) throw new HttpError(409, "That is as many entries as the page can take. Ask the office to help.");
        await db.query("insert into screening_history (organisation_id, item_id, from_day, to_day, activity, detail) values ($1, $2, $3, $4, $5, $6)", [l.org, scr, i.from, i.to, i.activity, i.detail]);
        await log("added to their history", "employment"); await syncIssues(db, l.org, l.person_id); return {};
      }
      case "history.remove": {
        const i = parse(inputs["history.remove"], data);
        if (!(await db.query("delete from screening_history h using items i where h.id = $1 and i.id = h.item_id and i.person_id = $2 and h.verified_at is null and i.status in ('open', 'conditional')", [i.id, l.person_id])).rowCount) throw notFoundError("That entry");
        await log("removed part of their history", "employment"); await syncIssues(db, l.org, l.person_id); return {};
      }
      case "referee.add": {
        const i = parse(inputs["referee.add"], data);
        if ((await db.query("select count(*)::int as n from items where person_id = $1 and kind = 'reference'", [l.person_id])).rows[0].n >= 6) throw new HttpError(409, "That is as many referees as the page can take.");
        const reference = await newReference(db, "items", "REF"), body = { referee: i.name, email: i.email, organisation: i.organisation, relationship: i.relationship, from: i.from, to: i.to };
        const id = (await db.query("insert into items (organisation_id, kind, reference, title, data, status, person_id, created_by) values ($1, 'reference', $2, $3, $4, 'to_request', $5, $6) returning id", [l.org, reference, i.name, JSON.stringify(body), l.person_id, l.created_by])).rows[0].id as string;
        await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) values ($1, $2, 1, $3, $4, 'to_request', $5, 'Given by the person on their vetting page')", [l.org, id, i.name, JSON.stringify(body), l.created_by]);
        // The request goes straight away, with reminders after 3 and 7 days.
        await requestReference(db, l.org, l.company, id, l.created_by);
        await log("gave a referee, and the request was sent", "references", { referee: i.name }); await syncIssues(db, l.org, l.person_id); return {};
      }
      case "declare": {
        const i = parse(inputs.declare, data);
        await db.query("update vetting_links set declarations = $2 where id = $1", [l.id, JSON.stringify({ signedAs: i.signedAs, truthful: true, consent: true, at: new Date().toISOString() })]);
        await log("signed the declaration", "documents", { signedAs: i.signedAs }); return {};
      }
      case "message": {
        const i = parse(inputs.message, data);
        await db.query("insert into vetting_messages (organisation_id, person_id, from_candidate, body) values ($1, $2, true, $3)", [l.org, l.person_id, i.body]);
        await notifyReviewers(db, l.org, l.person_id, "A question about vetting"); return {};
      }
      case "file.begin": {
        const i = parse(inputs["file.begin"], data);
        if ((await db.query("select count(*)::int as n from vetting_files where person_id = $1 and link_id = $2", [l.person_id, l.id])).rows[0].n >= 30) throw new HttpError(409, "That is as many files as the page can take.");
        return beginFile(db, l.org, l.person_id, i, { link: l.id }, `/api/vetting/file/${i.id}`);
      }
      case "submit": {
        if (!l.declarations.signedAs) throw new HttpError(409, "Sign the declaration first");
        await db.query("update vetting_links set submitted_at = now() where id = $1", [l.id]);
        await log("said they have finished", "application"); await notifyReviewers(db, l.org, l.person_id, "Vetting page finished"); await writeAudit(db, l.org, null, "vetting.submitted", { type: "person", id: l.person_id });
        return {};
      }
    }
    return {};
  });
  if (done === null) throw new HttpError(410, "This link has stopped working. Ask the company for a new one.");
  return done;
}
/** Development only: the file itself, for a link that started this upload. */
export const localUploadKey = (token: string, id: string) => withLink(token, async (db, l) => (await db.query("select object_key from vetting_files where id = $1 and link_id = $2 and status = 'uploading'", [id, l.id])).rows[0]?.object_key as string | undefined);
