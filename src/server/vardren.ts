import "server-only";
import { z } from "zod";
import { totals, percentOf, dueDate, type InvoiceLine, type VatChoice } from "@/domain/invoice";
import type { LegalEntity } from "@/config/legal";
import type { Letter } from "@/domain/letter";
import { dateText, localParts } from "@/domain/time";
import { inTenant } from "./action";
import { appPool, platformPool, withPlatform, withTenant } from "./db";
import { HttpError, notFoundError } from "./errors";
import { invoicePdf } from "./invoice-pdf";
import type { Invoice } from "./invoices";
import { logError } from "./log";
import { need, needRecentSignIn, type PlatformAdmin, type Principal } from "./principal";

// ------------------------------------------------------------------------------------------------------------------ Who runs Vardren
export type Details = LegalEntity & { payment: string; approved_by: string | null };
const shown = "owner_name, trading_name, address, privacy_email, support_email, ico_number, law, vat_number, approved_at";
let kept: { at: number; value: LegalEntity | null } | null = null;
/** What the public pages show. Nothing until it has been approved in the platform console. Kept for a minute. */
export async function published(): Promise<LegalEntity | null> {
  if (kept && process.env.NODE_ENV === "production" && Date.now() - kept.at < 60_000) return kept.value;
  try { const value = ((await appPool().query(`select ${shown} from vardren_details where approved_at is not null`)).rows[0] as LegalEntity | undefined) ?? null; kept = { at: Date.now(), value }; return value; }
  catch (error) { logError("who runs Vardren could not be read", error); return kept?.value ?? null; }
}
export const details = async (): Promise<Details | null> => (await platformPool().query(`select ${shown}, payment, approved_by from vardren_details`)).rows[0] ?? null;

const line = (n: number) => z.string().trim().max(n).default(""), audit = (a: PlatformAdmin, what: string, org: string | null, detail: object = {}) => platformPool().query("insert into platform_audit (actor, action, organisation_id, detail) values ($1, $2, $3, $4)", [a.email, what, org, JSON.stringify(detail)]);
const detailsInput = z.object({ ownerName: z.string().trim().min(3, "Enter the owner’s full name").max(120), tradingName: z.string().trim().min(2, "Enter the business name").max(120), address: z.string().trim().min(10, "Enter the full address").max(400), privacyEmail: z.email("Enter an email address"), supportEmail: z.email("Enter an email address").or(z.literal("")).default(""), icoNumber: z.string().trim().toUpperCase().regex(/^(Z[A-Z0-9]{7,8})?$/, "It starts with Z, such as ZA123456").default(""), law: z.enum(["Scotland", "England and Wales", "Northern Ireland"]), vatNumber: z.string().trim().toUpperCase().regex(/^(GB)?[0-9 ]{0,15}$/, "Enter the VAT number, or leave it empty").default(""), payment: line(600) });
const lines = z.object({ org: z.uuid(), id: z.uuid(), text: z.string().trim().min(3, "Say what it is for").max(200), quantity: z.coerce.number("Enter how many").min(0.01, "Enter how many").max(100_000).transform((n) => Math.round(n * 100)), price: z.string().trim().regex(/^£?\d{1,7}(\.\d{1,2})?$/, "Enter an amount, such as 4.50").transform((s) => Math.round(Number(s.replace("£", "")) * 100)), from: z.iso.date("Enter a date"), to: z.iso.date("Enter a date"), days: z.coerce.number().int().min(0).max(90).default(14), note: line(500) }).refine((v) => v.to >= v.from, { message: "This is before the first day", path: ["to"] });

// ------------------------------------------------------------------------------------------------------------------ Vardren's own invoices
const day = (c: string) => `to_char(i.${c}, 'YYYY-MM-DD') as ${c}`;
export type Bill = Invoice & { organisation_id: string; organisation: string };
const billSql = `select i.id, i.organisation_id, o.legal_name as client, o.legal_name as organisation, i.number, ${["period_from", "period_to", "issued_on", "due_on", "paid_on", "credited_on"].map(day).join(", ")}, i.status, i.lines, i.vat_percent::float8, i.net_pence::float8, i.vat_pence::float8, i.total_pence::float8, i.party, '' as po, i.note, i.credit_number, i.credit_reason, 1 as version from platform_invoices i join organisations o on o.id = i.organisation_id`;
export const bills = async (org?: string) => (await platformPool().query<Bill>(`${billSql} where $1::uuid is null or i.organisation_id = $1 order by i.status = 'issued' desc, i.issued_on desc, i.number desc limit 300`, [org ?? null])).rows;
export const myBills = (p: Principal) => inTenant(p, async ({ db }) => { need(p, "admin.manage"); return (await db.query<Bill>(`${billSql} order by i.issued_on desc, i.number desc limit 100`)).rows; });
const paper = async (b: Bill) => ({ name: `${b.credit_number ?? b.number}.pdf`, bytes: await invoicePdf(b, { ...b.party.seller!, prefix: "", days: 0, vat: b.party.vat, account: "" }) });
export const billFile = async (id: string) => { const b = z.uuid().safeParse(id).success ? (await platformPool().query<Bill>(`${billSql} where i.id = $1`, [id])).rows[0] : null; if (!b) throw notFoundError("That invoice"); return paper(b); };
export const myBillFile = (p: Principal, id: string) => inTenant(p, async ({ db }) => { need(p, "admin.manage"); const b = z.uuid().safeParse(id).success ? (await db.query<Bill>(`${billSql} where i.id = $1`, [id])).rows[0] : null; if (!b) throw notFoundError("That invoice"); return paper(b); });
/** An email to each administrator, with no amounts in it. */
const tell = (org: string, l: Omit<Letter, "link">) => withTenant(org, async (db) => { const to = (await db.query("select email, display_name as name from people where active and role = 'administrator'")).rows as { email: string; name: string }[]; for (const x of to) await db.query("insert into outbox (organisation_id, channel, payload) values ($1, 'email', $2)", [org, JSON.stringify({ ...l, to: x.email, name: x.name, link: `${process.env.PUBLIC_URL ?? ""}/office/settings#plan` } satisfies Letter & { to: string })]); return to.length; });

export const vardrenActions = {
  "vardren.save": { schema: detailsInput, run: async (a: PlatformAdmin, i: z.output<typeof detailsInput>) => {
    needRecentSignIn(a);
    const now = await details(), next = { owner_name: i.ownerName, trading_name: i.tradingName, address: i.address, privacy_email: i.privacyEmail, support_email: i.supportEmail, ico_number: i.icoNumber, law: i.law, vat_number: i.vatNumber };
    // Changing what the public reads takes it down until it is approved again, except for adding the ICO number, which changes no promise.
    const same = now && (["owner_name", "trading_name", "address", "privacy_email", "support_email", "law", "vat_number"] as const).every((k) => now[k] === next[k]);
    await platformPool().query("insert into vardren_details (owner_name, trading_name, address, privacy_email, support_email, ico_number, law, vat_number, payment) values ($1, $2, $3, $4, $5, $6, $7, $8, $9) on conflict (id) do update set owner_name = $1, trading_name = $2, address = $3, privacy_email = $4, support_email = $5, ico_number = $6, law = $7, vat_number = $8, payment = $9, approved_at = case when $10 then vardren_details.approved_at end, approved_by = case when $10 then vardren_details.approved_by end, updated_at = now()", [...Object.values(next), i.payment, Boolean(same)]);
    kept = null; await audit(a, "vardren.details_changed", null, { approvalKept: Boolean(same) });
  } },
  "vardren.approve": { schema: z.object({ on: z.boolean(), read: z.boolean().default(false) }), run: async (a: PlatformAdmin, i: { on: boolean; read: boolean }) => {
    needRecentSignIn(a);
    if (!(await details())) throw new HttpError(409, "Fill in your details first");
    if (i.on && !i.read) throw new HttpError(400, "Tick the box to say you have read all three pages", { issues: [{ path: "read", message: "Tick this once you have read them" }] });
    await platformPool().query("update vardren_details set approved_at = case when $1 then now() end, approved_by = case when $1 then $2 end", [i.on, a.email]); kept = null; await audit(a, i.on ? "vardren.pages_published" : "vardren.pages_taken_down", null);
  } },
  "bill.issue": { schema: lines, run: async (a: PlatformAdmin, i: z.output<typeof lines>) => {
    needRecentSignIn(a);
    const d = await details();
    if (!d) throw new HttpError(409, "Fill in who runs Vardren first, as an invoice has to say who it is from");
    if (!d.payment) throw new HttpError(409, "Add how customers pay you first, in Your business");
    const again = (await platformPool().query("select organisation_id from platform_invoices where id = $1", [i.id])).rows[0]; if (again) { if (again.organisation_id !== i.org) throw new HttpError(409, "That invoice has already been sent"); return { id: i.id }; }
    const org = (await platformPool().query("select legal_name, settings->'invoice'->>'address' as address from organisations where id = $1", [i.org])).rows[0]; if (!org) throw notFoundError("That organisation");
    const vat: VatChoice = d.vat_number ? "20" : "none", list: InvoiceLine[] = [{ text: i.text, quantity: i.quantity, unit: "each", pence: i.price }], sum = totals(list, percentOf(vat)), issued = localParts(new Date()).date, due = dueDate(issued, i.days);
    const party = { vat, days: i.days, seller: { name: `${d.owner_name}, trading as ${d.trading_name}`, address: d.address, vatNumber: d.vat_number, companyNumber: "", payment: d.payment, email: d.support_email || d.privacy_email }, buyer: { name: org.legal_name, address: org.address ?? "", email: "" } };
    const number = await withPlatform(async (db) => { const n = `VRD-${String((await db.query("update platform_invoice_counter set invoice = invoice + 1 returning invoice")).rows[0].invoice).padStart(4, "0")}`; await db.query("insert into platform_invoices (id, organisation_id, number, period_from, period_to, lines, vat, vat_percent, net_pence, vat_pence, total_pence, party, note, issued_on, due_on) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)", [i.id, i.org, n, i.from, i.to, JSON.stringify(list), vat, percentOf(vat), sum.net, sum.vat, sum.total, JSON.stringify(party), i.note, issued, due]); return n; });
    await audit(a, "bill.issued", i.org, { number });
    const told = await tell(i.org, { subject: `Invoice ${number} from Vardren`, kind: "Your account", heading: "You have a new invoice", text: "Your invoice for Vardren is ready. Sign in to download it and see how to pay.", facts: [["Invoice", number], ["Pay by", dateText(due)]], action: "See the invoice", warning: "We never change our bank details by email. If a message says they have changed, ring us on a number you already have." });
    return { id: i.id, told };
  } },
  "bill.paid": { schema: z.object({ id: z.uuid(), paidOn: z.iso.date("Enter the date") }), run: async (a: PlatformAdmin, i: { id: string; paidOn: string }) => {
    needRecentSignIn(a); if (i.paidOn > localParts(new Date()).date) throw new HttpError(400, "That date is in the future", { issues: [{ path: "paidOn", message: "That date is in the future" }] });
    const r = (await platformPool().query("update platform_invoices set status = 'paid', paid_on = $2 where id = $1 and status = 'issued' returning organisation_id, number", [i.id, i.paidOn])).rows[0]; if (!r) throw new HttpError(409, "Only an unpaid invoice can be marked as paid"); await audit(a, "bill.paid", r.organisation_id, { number: r.number });
  } },
  "bill.credit": { schema: z.object({ id: z.uuid(), reason: z.string().trim().min(5, "Say why").max(300) }), run: async (a: PlatformAdmin, i: { id: string; reason: string }) => {
    needRecentSignIn(a);
    const r = await withPlatform(async (db) => { const b = (await db.query("select status, organisation_id, number from platform_invoices where id = $1 for update", [i.id])).rows[0]; if (!b) throw notFoundError("That invoice"); if (b.status === "credited") throw new HttpError(409, "That has already been cancelled"); const n = `VRD-CN-${String((await db.query("update platform_invoice_counter set credit = credit + 1 returning credit")).rows[0].credit).padStart(4, "0")}`; await db.query("update platform_invoices set status = 'credited', credit_number = $2, credited_on = $3, credit_reason = $4 where id = $1", [i.id, n, localParts(new Date()).date, i.reason]); return { ...b, n } as { organisation_id: string; number: string; n: string }; });
    await audit(a, "bill.credited", r.organisation_id, { number: r.number, credit: r.n });
    await tell(r.organisation_id, { subject: `Invoice ${r.number} has been cancelled`, kind: "Your account", heading: "An invoice has been cancelled", text: `Invoice ${r.number} has been cancelled, and there is a credit note for it. You do not need to pay it.`, facts: [["Invoice", r.number], ["Credit note", r.n]], action: "See the credit note" });
  } },
} as const;
