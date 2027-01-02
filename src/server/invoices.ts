import "server-only";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { Letter } from "@/domain/letter";
import { wholeMonths, dueDate, hundredths, lineTotal, partialCredit, percentOf, poBurnDown, calculateRetainerAndVariance, priceBillableShift, stateOf, totals, vatRates, xeroCsv, type InvoiceLine, type InvoiceStatus, type Party, type VatChoice } from "@/domain/invoice";
import { percentOfMultiplier, poundsToPence } from "@/domain/pay-calc";
import { premiumMinutes, type PremiumRules } from "@/domain/premiums";
import { bankHolidays, type Region } from "@/domain/bank-holidays";
import { addDays, dateText, fromLondon, localParts } from "@/domain/time";
import { action, inTenant } from "./action";
import { HttpError, notFoundError } from "./errors";
import { invoicePdf } from "./invoice-pdf";
import { notify, peopleCovering } from "./notify";
import { need, needRecentSignIn, type Principal } from "./principal";

export type Seller = Party & { prefix: string; days: number; vat: VatChoice; account: string };
export const sellerOf = (settings: Record<string, unknown>, name: string): Seller => ({ name, address: "", vatNumber: "", companyNumber: "", payment: "", email: "", prefix: "INV-", days: 30, vat: "20", account: "200", ...((settings.invoice ?? {}) as Partial<Seller>) });
type Stored = { vat: VatChoice; days: number; seller?: Party; buyer?: { name: string; address: string; email: string } };
export type Invoice = { id: string; client_id: string; client: string; number: string | null; period_from: string; period_to: string; status: InvoiceStatus; lines: (InvoiceLine & { extra?: boolean })[]; vat_percent: number; net_pence: number; vat_pence: number; total_pence: number; party: Stored; po: string; note: string; issued_on: string | null; due_on: string | null; paid_on: string | null; credit_number: string | null; credited_on: string | null; credit_reason: string; version: number };
const day = (c: string) => `to_char(i.${c}, 'YYYY-MM-DD') as ${c}`;
const select = `select i.id, i.client_id, c.title as client, i.number, ${["period_from", "period_to", "issued_on", "due_on", "paid_on", "credited_on"].map(day).join(", ")}, i.status, i.lines, i.vat_percent::float8, i.net_pence::float8, i.vat_pence::float8, i.total_pence::float8, i.party, i.po, i.note, i.credit_number, i.credit_reason, i.version from invoices i join items c on c.id = i.client_id`;
/** Invoices cover a client's every site, so they are for people who look after every site. */
function allowed(p: Principal) { need(p, "clients.manage", "clients"); }
const load = async (db: PoolClient, id: string, lock = false) => { const i = (await db.query<Invoice>(`${select} where i.id = $1${lock ? " for update of i" : ""}`, [id])).rows[0]; if (!i) throw notFoundError("That invoice"); return i; };
export const listInvoices = (p: Principal, f: { client?: string; state?: string } = {}) => inTenant(p, async ({ db }) => {
  allowed(p);
  const today = localParts(new Date()).date, rows = (await db.query<Invoice>(`${select} where i.status <> 'dropped' and ($1::uuid is null or i.client_id = $1) order by i.status = 'draft' desc, i.issued_on desc nulls first, i.number desc limit 500`, [f.client || null])).rows;
  const sums = (await db.query("select coalesce(sum(total_pence) filter (where status = 'issued'), 0)::float8 as owed, coalesce(sum(total_pence) filter (where status = 'issued' and due_on < $1), 0)::float8 as late, coalesce(sum(total_pence) filter (where status = 'paid' and paid_on >= date_trunc('month', $1::date)), 0)::float8 as paid from invoices", [today])).rows[0] as { owed: number; late: number; paid: number };
  return { rows: rows.filter((i) => !f.state || stateOf(i, today) === f.state), sums, today, clients: (await db.query("select id, title from items where kind = 'client' and status = 'active' order by title")).rows as { id: string; title: string }[], ready: Boolean(sellerOf(p.settings, p.organisationName).address), chargeRates: (await db.query("select r.id, c.title as client, s.name as site, r.job_title, r.hourly_pence, r.night_multiplier::float8 as night, r.weekend_multiplier::float8 as weekend, r.holiday_multiplier::float8 as holiday, r.overtime_multiplier::float8 as overtime, r.callout_flat_pence, to_char(r.starts_on, 'YYYY-MM-DD') as starts_on from charge_rates r join items c on c.id = r.client_id left join sites s on s.id = r.site_id where r.active order by c.title, s.name nulls first")).rows, sites: (await db.query("select id, name, po_number, po_limit_pence, monthly_retainer_pence, contracted_hours_week::float8 as hours_week, cost_centre, gl_account from sites where active order by name")).rows };
});
export const invoiceDetail = (p: Principal, id: string) => inTenant(p, async ({ db }) => {
  allowed(p);
  const i = await load(db, id), c = (await db.query("select data from items where id = $1", [i.client_id])).rows[0].data as Record<string, string>;
  // Hours nobody has approved yet are not on the invoice. Say so before it goes out.
  const waiting = i.status !== "draft" ? 0 : (await db.query("select count(*)::int as n from shifts h where h.status = 'finished' and h.starts_at >= $1 and h.starts_at < $2 and exists (select 1 from items k where k.kind = 'contract' and k.site_id = h.site_id and lower(k.data->>'client') = lower($3))", [fromLondon(i.period_from, "00:00"), fromLondon(addDays(i.period_to, 1), "00:00"), i.client])).rows[0].n as number;
  // Purchase orders and fixed fees for the sites on this invoice.
  const siteNames = [...new Set(i.lines.map((l) => l.site).filter(Boolean))] as string[];
  const sites = (await db.query("select id, name, po_number, po_limit_pence, monthly_retainer_pence, contracted_hours_week::float8 as hours_week, cost_centre, gl_account from sites where name = any($1::text[])", [siteNames])).rows;
  const billed = async (site: string) => Number((await db.query("select coalesce(sum(round((l->>'quantity')::numeric * (l->>'pence')::numeric / 100)), 0)::bigint as n from invoices x, jsonb_array_elements(x.lines) l where x.status in ('issued', 'paid') and x.id <> $2 and l->>'site' = $1", [site, i.id])).rows[0].n);
  const sitesView = await Promise.all(sites.map(async (x) => {
    const draft = i.lines.filter((l) => l.site === x.name).reduce((t, l) => t + lineTotal(l), 0), worked = i.lines.filter((l) => l.site === x.name && l.unit === "hours").reduce((t, l) => t + Math.round((l.quantity * 60) / 100), 0);
    const days = Math.round((Date.parse(i.period_to) - Date.parse(i.period_from)) / 86_400_000) + 1, contracted = Math.round((x.hours_week * 60 * days) / 7);
    return { name: x.name, po: x.po_number, costCentre: x.cost_centre, glAccount: x.gl_account, burn: poBurnDown(x.po_limit_pence ? Number(x.po_limit_pence) : null, await billed(x.name), i.status === "draft" ? draft : 0), retainer: calculateRetainerAndVariance(Number(x.monthly_retainer_pence), contracted, worked) };
  }));
  const credits = (await db.query("select id, number, total_pence, reason, to_char(issued_on, 'YYYY-MM-DD') as issued_on from credit_notes where invoice_id = $1 order by created_at", [i.id])).rows;
  return { i, waiting, seller: sellerOf(p.settings, p.organisationName), missing: missing(sellerOf(p.settings, p.organisationName), c, i), sites: sitesView, credits };
});
/** What the law and common sense need on an invoice before it can go. */
function missing(s: Seller, client: Record<string, string>, i: Pick<Invoice, "party" | "lines" | "total_pence">): string[] {
  return [...(!s.name || !s.address ? ["Your company name and address, in invoice settings"] : []), ...(i.party.vat !== "none" && !s.vatNumber ? ["Your VAT number, in invoice settings. If you are not registered, choose “No VAT”"] : []), ...(!client.billingAddress ? ["The client’s billing address"] : []), ...(!i.lines.length ? ["Something to charge for"] : i.total_pence < 0 ? ["A total that is not below zero"] : [])];
}
const store = async (db: PoolClient, i: Invoice, lines: Invoice["lines"], party = i.party, po = i.po, note = i.note) => { const percent = percentOf(party.vat), t = totals(lines, percent); await db.query("update invoices set lines = $2, vat_percent = $3, net_pence = $4, vat_pence = $5, total_pence = $6, party = $7, po = $8, note = $9, version = version + 1, updated_at = now() where id = $1", [i.id, JSON.stringify(lines), percent, t.net, t.vat, t.total, JSON.stringify(party), po, note]); };
const draftOf = async (db: PoolClient, id: string, version: number) => { const i = await load(db, id, true); if (i.status !== "draft") throw new HttpError(409, "This invoice has been issued, so it cannot be changed. Credit it instead."); if (i.version !== version) throw new HttpError(409, "Someone else has just changed this. Load it again."); return i; };

const draft = action(z.object({ id: z.uuid(), clientId: z.uuid("Choose a client"), from: z.iso.date("Choose the first day"), to: z.iso.date("Choose the last day") }), async ({ p, db, audit }, i) => {
  allowed(p);
  const repeat = (await db.query("select client_id from invoices where id = $1", [i.id])).rows[0];
  if (repeat) return { id: i.id, repeated: true };
  if (i.to < i.from) throw new HttpError(400, "The last day is before the first", { issues: [{ path: "to", message: "The last day is before the first" }] });
  if (i.to > addDays(i.from, 366)) throw new HttpError(400, "Choose a year or less");
  const client = (await db.query("select id, title, data from items where id = $1 and kind = 'client'", [i.clientId])).rows[0];
  if (!client) throw notFoundError("That client");
  // Two people starting invoices together must not both take the same hours.
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [`invoices:${p.organisationId}`]);
  const contracts = (await db.query("select k.id, k.site_id, s.name as site, k.data, to_char(k.expires_on, 'YYYY-MM-DD') as ends, lower(k.data->>'client') = lower($1) as ours from items k join sites s on s.id = k.site_id where k.kind = 'contract' and k.site_id in (select site_id from items where kind = 'contract' and lower(data->>'client') = lower($1)) order by s.name, k.data->>'startsOn'", [client.title])).rows as { id: string; site_id: string; site: string; data: Record<string, string | number>; ends: string | null; ours: boolean }[];
  if (!contracts.length) throw new HttpError(409, `No contract with a site names ${client.title}. Add one under Clients, Contracts, with the same client name.`);
  const outside = contracts.find((c) => !p.siteIds.includes(c.site_id) && p.role !== "administrator");
  if (outside) throw new HttpError(403, `You do not cover ${outside.site}, so you cannot invoice for it. Ask an administrator.`);
  const shifts = (await db.query("select h.id, h.site_id, h.worked_minutes as minutes, h.starts_at, h.overtime, coalesce(greatest(h.started_at, h.starts_at), h.starts_at) as began, coalesce(h.finished_at, h.ends_at) as ended from shifts h where h.status in ('approved', 'paid') and h.worked_minutes > 0 and h.site_id = any($1::uuid[]) and h.starts_at >= $2 and h.starts_at < $3 and not exists (select 1 from invoice_shifts x where x.shift_id = h.id and not x.released) order by h.starts_at", [[...new Set(contracts.map((c) => c.site_id))], fromLondon(i.from, "00:00"), fromLondon(addDays(i.to, 1), "00:00")])).rows as { id: string; site_id: string; minutes: number; starts_at: Date; began: Date; ended: Date; overtime: boolean }[];
  const chargeRates = (await db.query("select site_id, hourly_pence, night_multiplier, weekend_multiplier, holiday_multiplier, overtime_multiplier, callout_flat_pence, to_char(starts_on, 'YYYY-MM-DD') as starts_on from charge_rates where client_id = $1 and active order by (site_id is null), starts_on desc", [client.id])).rows;
  const region = (p.settings.region ?? "england-and-wales") as Region, y = Number(i.from.slice(0, 4));
  const rules: PremiumRules = { nightFrom: String(p.settings.nightFrom ?? "23:00"), nightTo: String(p.settings.nightTo ?? "06:00"), holidays: new Set([...bankHolidays(y, region), ...bankHolidays(y + 1, region)]) };
  const groups = new Map<string, { site: string; pence: number; minutes: number; label: string }>(), taken: string[] = [];
  for (const h of shifts) {
    const on = localParts(h.starts_at).date, fits = contracts.filter((c) => c.site_id === h.site_id && String(c.data.startsOn) <= on && (!c.ends || c.ends >= on));
    if (!fits.some((c) => c.ours)) continue;
    if (fits.length > 1) throw new HttpError(409, `${fits[0].site} has ${fits.length} contracts running on ${dateText(on)}, so we cannot tell which one the hours belong to. End one of them, or change its dates.`);
    // A charge rate set for this client (this site first, then any site) prices each minute once, at the first enhancement that applies.
    const cr = chargeRates.find((r) => (r.site_id === h.site_id || !r.site_id) && r.starts_on <= on);
    if (cr) {
      const prem = premiumMinutes(h.began, h.ended, h.minutes, { night: percentOfMultiplier(cr.night_multiplier), weekend: percentOfMultiplier(cr.weekend_multiplier), holiday: percentOfMultiplier(cr.holiday_multiplier) }, rules), by = (label: string) => prem.find((x) => x.label.toLowerCase().includes(label))?.minutes ?? 0;
      const priced = priceBillableShift({ minutes: h.minutes, overtime: h.overtime ? h.minutes : 0, holiday: by("holiday"), night: by("night"), weekend: by("weekend") }, { hourlyPence: cr.hourly_pence, nightPercent: percentOfMultiplier(cr.night_multiplier), weekendPercent: percentOfMultiplier(cr.weekend_multiplier), holidayPercent: percentOfMultiplier(cr.holiday_multiplier), overtimePercent: percentOfMultiplier(cr.overtime_multiplier), calloutFlatPence: 0 });
      for (const part of priced.parts) { const unit = Math.round((cr.hourly_pence * part.percent) / 100), key = `${h.site_id}:${unit}:${part.label}`, g = groups.get(key) ?? { site: fits[0].site, pence: unit, minutes: 0, label: part.label === "Standard" ? "" : part.label.toLowerCase() }; g.minutes += part.minutes; groups.set(key, g); }
      taken.push(h.id); continue;
    }
    if (!fits[0].data.chargeRate) throw new HttpError(409, `The contract for ${fits[0].site} has no charge rate. Add one first.`);
    const pence = poundsToPence(String(fits[0].data.chargeRate), "Charge rate"), key = `${h.site_id}:${pence}`, g = groups.get(key) ?? { site: fits[0].site, pence, minutes: 0, label: "" };
    g.minutes += h.minutes; groups.set(key, g); taken.push(h.id);
  }
  const lines: Invoice["lines"] = [...groups.values()].filter((g) => g.minutes).map((g) => ({ text: `Security officers at ${g.site}${g.label ? `, ${g.label} rate` : ""}, ${dateText(i.from)} to ${dateText(i.to)}`, quantity: hundredths(g.minutes), unit: "hours", pence: g.pence, site: g.site }));
  // A fixed monthly fee, once for each whole calendar month in the period.
  const siteIds = [...new Set(contracts.filter((c) => c.ours).map((c) => c.site_id))];
  const months = wholeMonths(i.from, i.to);
  for (const s of (await db.query("select id, name, monthly_retainer_pence from sites where id = any($1::uuid[]) and monthly_retainer_pence > 0", [siteIds])).rows) if (months) lines.push({ text: `Monthly fee for ${s.name}`, quantity: months * 100, unit: "each", pence: Number(s.monthly_retainer_pence), site: s.name, extra: true });
  // Call-outs: closed facilities work orders in the period, charged at the client's call-out fee. Parts and labour are added at cost, to adjust.
  const wo = (await db.query("select w.id, w.reference, w.title, w.parts_pence, w.labour_pence, s.name as site, w.site_id from work_orders w join sites s on s.id = w.site_id where w.site_id = any($1::uuid[]) and w.status = 'closed' and w.closed_at >= $2 and w.closed_at < $3 and (w.invoice_id is null or exists (select 1 from invoices x where x.id = w.invoice_id and x.status in ('dropped', 'credited')))", [siteIds, fromLondon(i.from, "00:00"), fromLondon(addDays(i.to, 1), "00:00")]).catch(() => ({ rows: [] }))).rows;
  const billedWo: string[] = [];
  for (const w of wo) {
    const fee = chargeRates.find((r) => (r.site_id === w.site_id || !r.site_id) && r.callout_flat_pence > 0)?.callout_flat_pence ?? 0;
    // Only clients with an agreed call-out fee are billed for work orders; parts and labour then follow at cost, for the office to adjust.
    if (!fee) continue;
    lines.push({ text: `Call-out ${w.reference}: ${w.title}`.slice(0, 200), quantity: 100, unit: "each", pence: fee, site: w.site, extra: true });
    if (w.parts_pence + w.labour_pence > 0) lines.push({ text: `Parts and labour, ${w.reference}, at cost`, quantity: 100, unit: "each", pence: w.parts_pence + w.labour_pence, site: w.site, extra: true });
    billedWo.push(w.id);
  }
  const seller = sellerOf(p.settings, p.organisationName), party: Stored = { vat: seller.vat, days: Number(client.data.paymentDays) || seller.days }, percent = percentOf(party.vat), t = totals(lines, percent);
  await db.query("insert into invoices (id, organisation_id, client_id, period_from, period_to, lines, vat_percent, net_pence, vat_pence, total_pence, party, po, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)", [i.id, p.organisationId, client.id, i.from, i.to, JSON.stringify(lines), percent, t.net, t.vat, t.total, JSON.stringify(party), String(client.data.purchaseOrder ?? ""), p.id]);
  await db.query("insert into invoice_shifts (organisation_id, invoice_id, shift_id) select $1, $2, unnest($3::uuid[])", [p.organisationId, i.id, taken]);
  if (billedWo.length) await db.query("update work_orders set invoice_id = $1 where id = any($2::uuid[])", [i.id, billedWo]);
  await audit("invoice.drafted", { type: "invoice", id: i.id }, { client: client.title, from: i.from, to: i.to, shifts: taken.length });
  return { id: i.id };
});
const at = { id: z.uuid(), version: z.coerce.number().int() };
const price = z.string().trim().regex(/^-?\d{1,7}(\.\d{1,2})?$/, "Enter an amount in pounds, such as 25.00");
const addLine = action(z.object({ ...at, text: z.string().trim().min(2, "Say what it is for").max(200), quantity: z.coerce.number().min(0.01, "Enter how many").max(100_000), price }), async ({ p, db, audit }, i) => {
  allowed(p);
  const inv = await draftOf(db, i.id, i.version), pence = (i.price.startsWith("-") ? -1 : 1) * poundsToPence(i.price.replace("-", ""), "Price");
  if (inv.lines.length >= 60) throw new HttpError(409, "That is as many lines as one invoice can hold");
  await store(db, inv, [...inv.lines, { text: i.text, quantity: Math.round(i.quantity * 100), unit: "each", pence, extra: true }]);
  await audit("invoice.line_added", { type: "invoice", id: i.id }, { text: i.text, pence });
});
const dropLine = action(z.object({ ...at, index: z.number().int().min(0) }), async ({ p, db, audit }, i) => {
  allowed(p);
  const inv = await draftOf(db, i.id, i.version);
  if (!inv.lines[i.index]?.extra) throw new HttpError(409, "Worked hours come from approved shifts and cannot be taken off here. Add a line below zero for a discount.");
  await store(db, inv, inv.lines.filter((_, n) => n !== i.index));
  await audit("invoice.line_removed", { type: "invoice", id: i.id }, { text: inv.lines[i.index].text });
});
const vat = z.enum(vatRates.map(([v]) => v) as [VatChoice, ...VatChoice[]]), days = z.coerce.number().int().min(0).max(120);
const details = action(z.object({ ...at, vat, days, po: z.string().trim().max(80).default(""), note: z.string().trim().max(500).default("") }), async ({ p, db, audit }, i) => {
  allowed(p);
  const inv = await draftOf(db, i.id, i.version);
  await store(db, inv, inv.lines, { ...inv.party, vat: i.vat, days: i.days }, i.po, i.note);
  await audit("invoice.changed", { type: "invoice", id: i.id });
});
const next = async (db: PoolClient, org: string, what: "invoices" | "credits") => (await db.query(`insert into invoice_counters as c (organisation_id, ${what}) values ($1, 1) on conflict (organisation_id) do update set ${what} = c.${what} + 1 returning ${what} as n`, [org])).rows[0].n as number;
const issue = action(z.object({ ...at }), async ({ p, db, audit }, i) => {
  allowed(p);
  const inv = await draftOf(db, i.id, i.version), s = sellerOf(p.settings, p.organisationName), c = (await db.query("select data from items where id = $1", [inv.client_id])).rows[0].data as Record<string, string>, gaps = missing(s, c, inv);
  if (gaps.length) throw new HttpError(409, `Still needed: ${gaps[0]}.`);
  const today = localParts(new Date()).date, number = `${s.prefix}${String(await next(db, p.organisationId, "invoices")).padStart(4, "0")}`, due = dueDate(today, inv.party.days);
  const party: Stored = { vat: inv.party.vat, days: inv.party.days, seller: { name: s.name, address: s.address, vatNumber: s.vatNumber, companyNumber: s.companyNumber, payment: s.payment, email: s.email }, buyer: { name: inv.client, address: c.billingAddress, email: c.contactEmail ?? "" } };
  await db.query("update invoices set status = 'issued', number = $2, issued_on = $3, due_on = $4, party = $5, issued_by = $6, version = version + 1, updated_at = now() where id = $1", [i.id, number, today, due, JSON.stringify(party), p.id]);
  const readers = (await db.query("select email, name from client_users where client_id = $1 and status = 'active' and see_invoices", [inv.client_id])).rows;
  for (const r of readers) await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [p.organisationId, JSON.stringify({ to: r.email, subject: `Invoice ${number} from ${s.name}`, kind: "Invoice", guest: true, name: r.name, heading: "You have a new invoice", text: `${s.name} has issued an invoice to ${inv.client}. Sign in to see it and download a copy.`, facts: [["Invoice", number], ["Due", dateText(due)]], action: "Open your account", link: `${process.env.PUBLIC_URL ?? ""}/client?org=${p.organisationSlug}`, warning: "Payment details are on the invoice itself and never in an email. If anyone writes to say they have changed, phone the company on a number you already have before you pay." } satisfies Letter & { to: string })]);
  await audit("invoice.issued", { type: "invoice", id: i.id }, { number, pence: inv.total_pence, told: readers.length });
  return { number };
});
const drop = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, { id }) => {
  allowed(p);
  const inv = await load(db, id, true);
  if (inv.status !== "draft") throw new HttpError(409, "Only a draft can be discarded");
  await db.query("update invoices set status = 'dropped', version = version + 1, updated_at = now() where id = $1", [id]);
  await db.query("update invoice_shifts set released = true where invoice_id = $1", [id]);
  await audit("invoice.dropped", { type: "invoice", id });
});
const paid = action(z.object({ id: z.uuid(), on: z.iso.date("Choose the day").nullable() }), async ({ p, db, audit }, { id, on }) => {
  allowed(p);
  const inv = await load(db, id, true);
  if (inv.status !== (on ? "issued" : "paid")) throw new HttpError(409, on ? "Only an invoice that is waiting for payment can be marked as paid" : "That invoice is not marked as paid");
  if (on && (on < inv.issued_on! || on > localParts(new Date()).date)) throw new HttpError(400, "Choose a day between the invoice date and today", { issues: [{ path: "on", message: "Choose a day between the invoice date and today" }] });
  await db.query("update invoices set status = $2, paid_on = $3, version = version + 1, updated_at = now() where id = $1", [id, on ? "paid" : "issued", on]);
  await audit(on ? "invoice.paid" : "invoice.unpaid", { type: "invoice", id }, { on });
});
const credit = action(z.object({ id: z.uuid(), reason: z.string().trim().min(5, "Say why it is being credited").max(300) }), async ({ p, db, audit }, { id, reason }) => {
  allowed(p);
  needRecentSignIn(p);
  const inv = await load(db, id, true);
  if (!["issued", "paid"].includes(inv.status)) throw new HttpError(409, "Only an issued invoice can be credited");
  const number = `CN-${String(await next(db, p.organisationId, "credits")).padStart(4, "0")}`;
  await db.query("update invoices set status = 'credited', credit_number = $2, credited_on = $3, credit_reason = $4, version = version + 1, updated_at = now() where id = $1", [id, number, localParts(new Date()).date, reason]);
  await db.query("update invoice_shifts set released = true where invoice_id = $1", [id]);
  await audit("invoice.credited", { type: "invoice", id }, { number, reason });
  return { number };
});
/** Where clients are told to send money, so a change needs an administrator who has just signed in, and the other administrators are told. */
const settings = action(z.object({ name: z.string().trim().min(2, "Enter the name on your invoices").max(160), address: z.string().trim().min(8, "Enter the full address").max(400), companyNumber: z.string().trim().max(20).default(""), vatNumber: z.string().trim().max(20).default("").refine((v) => !v || /^(GB|XI)?\s?\d{3}\s?\d{4}\s?\d{2}(\s?\d{3})?$/i.test(v), "A UK VAT number has nine digits, such as GB 123 4567 89"), vat, days, payment: z.string().trim().max(400).default(""), email: z.email("Enter an email address").or(z.literal("")).default(""), prefix: z.string().trim().max(10).regex(/^[A-Za-z0-9/-]*$/, "Use letters, numbers and dashes").default("INV-"), account: z.string().trim().max(10).default("200") }), async ({ p, db, audit }, i) => {
  need(p, "admin.manage", "clients");
  needRecentSignIn(p);
  const before = sellerOf(p.settings, p.organisationName);
  await db.query("update organisations set settings = settings || jsonb_build_object('invoice', $2::jsonb) where id = $1", [p.organisationId, JSON.stringify(i)]);
  await audit("invoice.settings_changed", { type: "organisation", id: p.organisationId }, { payment: before.payment !== i.payment ? "changed" : "same" });
  if (before.payment && before.payment !== i.payment) { await notify(db, p.organisationId, (await peopleCovering(db, null, ["administrator"])).filter((x) => x !== p.id), { title: "The payment details on your invoices were changed", body: `By ${p.name}`, href: "/office/invoices/settings", urgent: true }); }
});
const mult = z.coerce.number().min(1, "At least 1").max(4, "At most 4").default(1);
/** What a client is charged per hour, with enhancements and a call-out fee. */
const chargeRate = action(z.object({ clientId: z.uuid("Choose a client"), siteId: z.preprocess((v) => (v === "" ? null : v), z.uuid().nullish()), jobTitle: z.string().trim().max(80).default(""), hourly: z.string().trim().regex(/^\d{1,5}(\.\d{1,2})?$/, "Enter an hourly rate in pounds, such as 21.50"), night: mult, weekend: mult, holiday: mult, overtime: mult, callout: z.string().trim().regex(/^(\d{1,6}(\.\d{1,2})?)?$/, "Enter a call-out fee in pounds").default(""), startsOn: z.iso.date("Choose when it starts") }), async ({ p, db, audit }, i) => {
  allowed(p);
  if (!(await db.query("select 1 from items where id = $1 and kind = 'client'", [i.clientId])).rowCount) throw notFoundError("That client");
  const id = (await db.query("insert into charge_rates (client_id, site_id, job_title, hourly_pence, night_multiplier, weekend_multiplier, holiday_multiplier, overtime_multiplier, callout_flat_pence, starts_on, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id",
    [i.clientId, i.siteId ?? null, i.jobTitle, Math.round(Number(i.hourly) * 100), i.night, i.weekend, i.holiday, i.overtime, i.callout ? Math.round(Number(i.callout) * 100) : 0, i.startsOn, p.id])).rows[0].id;
  await audit("charge_rate.added", { type: "charge_rate", id }, { hourly: i.hourly });
});
const chargeRateOff = action(z.object({ id: z.uuid() }), async ({ p, db, audit }, i) => {
  allowed(p);
  if (!(await db.query("update charge_rates set active = false where id = $1 returning id", [i.id])).rowCount) throw notFoundError("That charge rate");
  await audit("charge_rate.stopped", { type: "charge_rate", id: i.id });
});
/** A credit note for chosen lines and amounts of an issued invoice. The invoice stays as it was; the credit is its own record. */
/** From a form: one field per line, q_0, q_1 and so on, holding how much of that line to credit. Blank or zero means none. */
const picksFromForm = (raw: unknown) => { const r = (raw ?? {}) as Record<string, unknown>; if (Array.isArray(r.picks)) return r; return { ...r, picks: Object.entries(r).filter(([k, v]) => /^q_\d+$/.test(k) && String(v ?? "").trim() !== "" && Number(v) !== 0).map(([k, v]) => ({ index: Number(k.slice(2)), quantity: Number(v) })) }; };
const creditPart = action(z.preprocess(picksFromForm, z.object({ id: z.uuid(), reason: z.string().trim().min(5, "Say why it is being credited").max(300), picks: z.array(z.object({ index: z.number().int().min(0), quantity: z.coerce.number().positive().max(100_000) })).min(1, "Choose at least one line").max(60) }).loose()), async ({ p, db, audit }, i) => {
  allowed(p);
  needRecentSignIn(p);
  const inv = await load(db, i.id, true);
  if (!["issued", "paid"].includes(inv.status)) throw new HttpError(409, "Only an issued invoice can be credited");
  const already = (await db.query("select lines from credit_notes where invoice_id = $1", [i.id])).rows.flatMap((r) => r.lines as (InvoiceLine & { from?: number })[]);
  const left = inv.lines.map((l, n) => ({ ...l, quantity: l.quantity - already.filter((c) => c.from === n).reduce((t, c) => t + c.quantity, 0) }));
  const { lines, errors } = partialCredit(left, i.picks.map((x) => ({ index: x.index, quantity: Math.round(x.quantity * 100) })));
  if (errors.length) throw new HttpError(400, errors[0], { issues: errors.map((message) => ({ path: "picks", message })) });
  const stored = lines.map((l, n) => ({ ...l, from: i.picks[n].index })), t = totals(stored, percentOf(inv.party.vat));
  const number = `CN-${String(await next(db, p.organisationId, "credits")).padStart(4, "0")}`;
  const id = (await db.query("insert into credit_notes (invoice_id, number, lines, net_pence, vat_pence, total_pence, reason, issued_by) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id", [i.id, number, JSON.stringify(stored), t.net, t.vat, t.total, i.reason, p.id])).rows[0].id;
  await audit("invoice.part_credited", { type: "invoice", id: i.id }, { number, credit: id, total: t.total, reason: i.reason });
  return { number };
});
export const invoiceActions = { "invoice.credit_part": creditPart, "charge.rate": chargeRate, "charge.rate_off": chargeRateOff, "invoice.draft": draft, "invoice.line_add": addLine, "invoice.line_remove": dropLine, "invoice.details": details, "invoice.issue": issue, "invoice.drop": drop, "invoice.paid": paid, "invoice.credit": credit, "invoice.settings": settings };

const paper = async (p: { organisationName: string; settings: Record<string, unknown> }, i: Invoice) => ({ name: `${i.credit_number ?? i.number ?? "draft-invoice"}.pdf`, bytes: await invoicePdf(i, sellerOf(p.settings, p.organisationName)) });
export const invoiceFile = (p: Principal, id: string) => inTenant(p, async ({ db, audit }) => { allowed(p); const i = await load(db, id); await audit("invoice.downloaded", { type: "invoice", id }); return paper(p, i); });
/** What a client may open: their own, once issued. */
export const clientInvoices = async (db: PoolClient, clientId: string) => (await db.query<Invoice>(`${select} where i.client_id = $1 and i.status in ('issued', 'paid', 'credited') order by i.issued_on desc, i.number desc limit 200`, [clientId])).rows;
export async function clientInvoiceFile(db: PoolClient, clientId: string, id: string, org: { organisationName: string; settings: Record<string, unknown> }) { const i = await load(db, id); if (i.client_id !== clientId || !["issued", "paid", "credited"].includes(i.status)) throw notFoundError("That invoice"); return paper(org, i); }
export const xeroFile = (p: Principal, from: string, to: string) => inTenant(p, async ({ db, audit }) => {
  allowed(p);
  const rows = (await db.query<Invoice>(`${select} where i.status in ('issued', 'paid') and i.issued_on between $1 and $2 order by i.number`, [from, to])).rows;
  await audit("invoices.exported", undefined, { from, to, invoices: rows.length });
  const codes = new Map((await db.query("select name, cost_centre, gl_account from sites")).rows.map((x) => [x.name as string, { account: x.gl_account as string, tracking: x.cost_centre as string }]));
  return xeroCsv(rows.map((i) => ({ number: i.number!, client: i.party.buyer?.name ?? i.client, email: i.party.buyer?.email ?? "", po: i.po, issued: i.issued_on!, due: i.due_on!, vat: i.party.vat, lines: i.lines.map((l) => ({ ...l, account: codes.get(l.site ?? "")?.account || undefined, tracking: codes.get(l.site ?? "")?.tracking || undefined })) })), sellerOf(p.settings, p.organisationName).account);
});
export { lineTotal };
