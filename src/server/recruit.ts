import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { action, limit, newReference, writeAudit } from "./action";
import { withTenant } from "./db";
import { HttpError } from "./errors";
import { realmFor } from "./identity";
import { notify } from "./notify";
import { need } from "./principal";
import { visibleItem } from "./registers";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const text = (max: number) => z.string().trim().max(max).default("");

/** What the public application page shows: whether the company is taking applications, and for what. */
export async function applyPage(slug: string | null): Promise<{ open: boolean; name: string; intro: string; roles: string[] } | null> {
  const org = slug && (await realmFor(slug));
  if (!org || org === "platform") return null;
  return withTenant(org, async (db) => {
    const o = (await db.query("select legal_name, settings from organisations where id = $1", [org])).rows[0];
    const s = (o?.settings ?? {}) as Record<string, unknown>;
    return { open: s.applyOpen === true, name: o.legal_name, intro: String(s.applyIntro ?? ""), roles: String(s.applyRoles ?? "Security officer").split("\n").map((r) => r.trim()).filter(Boolean).slice(0, 20) };
  });
}

const referee = z.object({ name: z.string().trim().min(2, "Give the referee's name").max(120), email: z.email("Give the referee's email address").max(200).transform((e) => e.toLowerCase()), organisation: text(120), relationship: text(120), from: z.iso.date().or(z.literal("")).default(""), to: z.iso.date().or(z.literal("")).default("") });
export const applicationInput = z.object({
  org: z.string().trim().max(60).nullable().default(null),
  role: z.string().trim().min(2, "Choose the job").max(80),
  firstName: z.string().trim().min(1, "Enter your first name").max(80), lastName: z.string().trim().min(1, "Enter your last name").max(80),
  email: z.email("Enter your email address").max(200).transform((e) => e.toLowerCase()), phone: z.string().trim().min(7, "Enter your phone number").max(30),
  town: text(80), licence: text(80), rightToWork: z.enum(["Yes", "No", "Not sure"], "Say whether you can work in the UK"), availability: text(300), experience: text(4000), heard: text(120),
  referees: z.array(referee).max(5).default([]),
  consent: z.literal(true, "Agree to how your details are used"),
  /** Left empty by people. Filled in by some robots. */
  website: z.string().max(0).default(""),
});

/**
 * Someone applies through the company's public page. They become an applicant (no access, and not counted against the plan), with their
 * application and the referees they gave filed against them, and the people who hire are told. Asking for the references is a person's
 * decision, made later from their page.
 */
export async function submitApplication(slug: string | null, i: z.output<typeof applicationInput>, ip: string): Promise<boolean> {
  await limit(`apply:${ip}`, 8, 3600);
  const org = slug && (await realmFor(slug));
  if (!org || org === "platform") throw new HttpError(404, "There is no company at this address");
  return withTenant(org, async (db) => {
    const s = (await db.query("select settings from organisations where id = $1", [org])).rows[0]?.settings ?? {};
    if (s.applyOpen !== true) throw new HttpError(409, "This company is not taking applications online at the moment.");
    const had = (await db.query("select id, stage from people where email = $1", [i.email])).rows[0] as { id: string; stage: string } | undefined;
    if (had && had.stage !== "applicant") throw new HttpError(409, "You already work here, or have before. Please speak to the office.");
    if (had && (await db.query("select 1 from items where kind = 'application' and person_id = $1 and created_at > now() - interval '30 days'", [had.id])).rowCount) return true;
    const id = had?.id ?? randomUUID(), name = `${i.firstName} ${i.lastName}`;
    if (!had) await db.query("insert into people (id, organisation_id, email, display_name, first_name, last_name, phone, stage, role, job_title, site_ids) values ($1, $2, $3, $4, $5, $6, $7, 'applicant', 'officer', $8, '{}')", [id, org, i.email, name, i.firstName, i.lastName, i.phone, i.role]);
    const item = async (kind: string, prefix: string, title: string, status: string, data: Record<string, unknown>) => {
      const ref = await newReference(db, "items", prefix);
      const made = (await db.query("insert into items (organisation_id, kind, reference, title, data, status, person_id, created_by) values ($1, $2, $3, $4, $5, $6, $7, $7) returning id", [org, kind, ref, title, JSON.stringify(data), status, id])).rows[0].id as string;
      await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) values ($1, $2, 1, $3, $4, $5, $6, 'Sent through the application page')", [org, made, title, JSON.stringify(data), status, id]);
      return made;
    };
    const app = await item("application", "APP", i.role, "new", { role: i.role, phone: i.phone, town: i.town, licence: i.licence, rightToWork: i.rightToWork, availability: i.availability, experience: i.experience, heard: i.heard });
    for (const r of i.referees) await item("reference", "REF", r.name, "to_request", { referee: r.name, email: r.email, organisation: r.organisation, relationship: r.relationship, from: r.from, to: r.to });
    await writeAudit(db, org, null, "application.received", { type: "item", id: app }, { referees: i.referees.length });
    const hirers = (await db.query("select id from people where active and (role = 'administrator' or 'workforce.manage' = any(capabilities) or role = 'supervisor')")).rows.map((x) => x.id as string);
    await notify(db, org, hirers, { title: `New job application: ${name}`, body: i.role, href: `/office/people/${id}` });
    return true;
  });
}

const link = (org: string, secret: string, base: string) => `${base}/reference/${org}.${secret}`;
async function mailReferee(db: PoolClient, org: string, to: string, referee: string, person: string, company: string, url: string, reminder: boolean) {
  await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [org, JSON.stringify({ to, subject: `${reminder ? "Reminder: " : ""}Reference request for ${person}`, kind: "Reference request", guest: true, name: referee, heading: `Could you give a reference for ${person}?`,
    text: `${person} has applied to work for ${company} and gave your name as a referee.\n\nThe form takes about three minutes. It asks you to confirm when they worked with you and in what role. The link works once and for 30 days.\n\nIf you did not expect this, you can ignore this email.`, action: "Give the reference", link: url })]);
}

/** Emails the referee a secure link to a short form. Sending again stops the old link. Used by the office, and by the candidate's vetting page. */
export async function requestReference(db: PoolClient, org: string, company: string, id: string, askedBy: string | null): Promise<void> {
  const r = (await db.query("select i.id, i.status, i.data, i.person_id, x.display_name as person from items i join people x on x.id = i.person_id where i.id = $1 and i.kind = 'reference' for update of i", [id])).rows[0];
  if (!r) throw new HttpError(404, "That reference was not found");
  if (!["to_request", "requested"].includes(r.status)) throw new HttpError(409, "That reference has already been answered");
  const email = String(r.data.email ?? "");
  if (!z.email().safeParse(email).success) throw new HttpError(400, "Add the referee's email address first");
  const secret = randomBytes(24).toString("base64url");
  await db.query("update reference_requests set expires_at = now() where item_id = $1 and answered_at is null", [id]);
  await db.query("insert into reference_requests (item_id, person_id, token_hash, asked_by, expires_at) values ($1, $2, $3, $4, now() + interval '30 days')", [id, r.person_id, hash(secret), askedBy]);
  if (r.status !== "requested") {
    await db.query("update items set status = 'requested', version = version + 1, updated_at = now() where id = $1", [id]);
    await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) select organisation_id, id, version, title, data, status, $2, 'Reference requested' from items where id = $1", [id, askedBy]);
  }
  await mailReferee(db, org, email, String(r.data.referee ?? ""), r.person, company, link(org, secret, process.env.PUBLIC_URL ?? ""), false);
}
const send = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  need(p, "compliance.manage", "compliance");
  if ((await visibleItem(db, p, id)).kind.id !== "reference") throw new HttpError(404, "That reference was not found");
  await requestReference(db, p.organisationId, p.organisationName, id, p.id);
  await audit("reference.requested", { type: "item", id });
  return { sent: true };
});
export const recruitActions = { "reference.send": send };

type Open = { org: string; id: string; item_id: string; person: string; referee: string; company: string; from: string; to: string; organisation: string };
async function findRequest<T>(token: string, work: (db: PoolClient, r: Open) => Promise<T>): Promise<T | null> {
  const [org, secret] = token.split(".");
  if (!z.uuid().safeParse(org).success || !secret || secret.length > 100) return null;
  return withTenant(org, async (db) => {
    const r = (await db.query("select q.id, q.item_id, x.display_name as person, i.data, o.legal_name as company from reference_requests q join items i on i.id = q.item_id join people x on x.id = q.person_id join organisations o on o.id = q.organisation_id where q.token_hash = $1 and q.answered_at is null and q.expires_at > now() and o.status = 'active'", [hash(secret)])).rows[0];
    return r ? work(db, { org, id: r.id, item_id: r.item_id, person: r.person, referee: String(r.data.referee ?? ""), company: r.company, from: String(r.data.from ?? ""), to: String(r.data.to ?? ""), organisation: String(r.data.organisation ?? "") }) : null;
  });
}
export const openReference = (token: string) => findRequest(token, async (_db, r) => ({ person: r.person, referee: r.referee, company: r.company, from: r.from, to: r.to, organisation: r.organisation }));

export const referenceAnswer = z.object({
  token: z.string().min(10).max(200),
  knewThem: z.enum(["Yes", "No"], "Say whether this person worked with you"),
  from: z.iso.date().or(z.literal("")).default(""), to: z.iso.date().or(z.literal("")).default(""),
  role: text(200), reasonLeft: text(500), wouldReemploy: z.enum(["Yes", "No", "Prefer not to say"]).optional(), comments: text(2000),
  name: z.string().trim().min(3, "Type your full name").max(120), position: text(120), confirm: z.literal(true, "Confirm the reference is accurate"),
});
/** The referee's answer is filed against the reference, the link stops working, and the person who asked is told. */
export async function answerReference(i: z.output<typeof referenceAnswer>, ip: string): Promise<boolean> {
  await limit(`reference:${ip}`, 20, 3600);
  const done = await findRequest(i.token, async (db, r) => {
    if (!(await db.query("update reference_requests set answered_at = now() where id = $1 and answered_at is null", [r.id])).rowCount) return false;
    const answer = { knewThem: i.knewThem, from: i.from, to: i.to, role: i.role, reasonLeft: i.reasonLeft, wouldReemploy: i.wouldReemploy ?? "", comments: i.comments, signedBy: i.name, position: i.position, at: new Date().toISOString() };
    const it = (await db.query("update items set status = 'received', data = data || jsonb_build_object('answer', $2::jsonb), version = version + 1, updated_at = now() where id = $1 returning version, title, data, status, person_id", [r.item_id, JSON.stringify(answer)])).rows[0];
    await db.query("insert into item_versions (organisation_id, item_id, version, title, data, status, changed_by, reason) values ($1, $2, $3, $4, $5, $6, $7, 'Answered by the referee')", [r.org, r.item_id, it.version, it.title, JSON.stringify(it.data), it.status, it.person_id]);
    await writeAudit(db, r.org, null, "reference.received", { type: "item", id: r.item_id });
    const asker = (await db.query("select asked_by from reference_requests where id = $1", [r.id])).rows[0]?.asked_by as string | null;
    if (asker) await notify(db, r.org, [asker], { title: `Reference received for ${r.person}`, body: `From ${r.referee}${i.knewThem === "No" ? ". They say this person did not work with them." : ""}`, href: `/office/registers/reference/${r.item_id}`, urgent: i.knewThem === "No" });
    return true;
  });
  return done === true;
}

/** Each morning: a new link to referees who have not answered after 3 and 7 days, and after 14 days the person who asked is told. */
export async function remindReferences(db: PoolClient, org: string): Promise<number> {
  const due = (await db.query(`select q.id, q.item_id, q.reminders, q.asked_by, i.data, x.display_name as person, o.legal_name as company from reference_requests q join items i on i.id = q.item_id join people x on x.id = q.person_id join organisations o on o.id = q.organisation_id
    where q.answered_at is null and q.expires_at > now() and ((q.reminders = 0 and q.sent_at < now() - interval '3 days') or (q.reminders = 1 and q.sent_at < now() - interval '7 days') or (q.reminders = 2 and q.sent_at < now() - interval '14 days'))`)).rows;
  for (const q of due) {
    if (q.reminders < 2) {
      const secret = randomBytes(24).toString("base64url");
      await db.query("update reference_requests set token_hash = $2, reminders = reminders + 1, reminded_at = now() where id = $1", [q.id, hash(secret)]);
      await mailReferee(db, org, String(q.data.email), String(q.data.referee ?? ""), q.person, q.company, link(org, secret, process.env.PUBLIC_URL ?? ""), true);
    } else {
      await db.query("update reference_requests set reminders = 3, reminded_at = now() where id = $1", [q.id]);
      if (q.asked_by) await notify(db, org, [q.asked_by], { title: `No reply from a referee for ${q.person}`, body: `${q.data.referee} has not answered after two reminders. Phone them, or ask for another referee.`, href: `/office/registers/reference/${q.item_id}` });
    }
  }
  return due.length;
}
