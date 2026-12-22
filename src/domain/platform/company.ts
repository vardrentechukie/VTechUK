import { z } from "zod";
import { plans } from "../plans.ts";

/**
 * The record Vardren keeps for each customer company. Pure and shared: the console form validates with it and the server validates again.
 * Version 1 is UK only, so only Great Britain addresses are accepted; the database already allows Ireland for later.
 */
export const billingFrequencies = ["monthly", "annual"] as const;
export const accountStatuses = ["trial", "active"] as const;
export const jurisdictions = [
  { id: "england-wales", label: "England and Wales" },
  { id: "scotland", label: "Scotland" },
  { id: "northern-ireland", label: "Northern Ireland" },
] as const;
export const currencies = ["GBP"] as const;
export const timezones = ["Europe/London"] as const;
/** A company's trial runs for 30 days unless a platform administrator chooses another end date. */
export const DEFAULT_TRIAL_DAYS = 30;

/** Company numbers compare ignoring case, spaces and hyphens, so "sc 123456" and "SC123456" are the same company. */
export const companyNumberKey = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const nameKey = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((value) => value || undefined);
const phone = z.string().trim().regex(/^[+0-9() -]{7,24}$/, "Enter a telephone number, for example 0141 496 0000.");
const email = z.email().max(254).transform((value) => value.trim().toLowerCase());

export const companyDetailsSchema = z.object({
  registeredName: text(2, 200),
  tradingName: optionalText(200),
  companyNumber: z.string().trim().regex(/^[A-Za-z0-9 -]{5,20}$/, "Enter the Companies House number, for example SC123456.").optional().or(z.literal("")).transform((value) => value || undefined),
  addressLine1: text(2, 200), addressLine2: optionalText(200), city: text(2, 100), postcode: text(3, 12),
  country: z.enum(["GB"]),
  phone, email,
  website: z.string().trim().max(200).optional().or(z.literal("")).transform((value) => (value ? (/^https?:\/\//i.test(value) ? value : `https://${value}`) : undefined)).refine((value) => !value || /^https?:\/\/[^\s]+\.[^\s]+$/.test(value), "Enter a web address, for example https://example.co.uk."),
  contactName: text(2, 120), contactTitle: text(2, 120), contactEmail: email, contactPhone: phone,
  billingFrequency: z.enum(billingFrequencies),
  employeeAllowance: z.coerce.number().int().min(1).max(100000),
  subscriptionStartsOn: z.iso.date(),
  trialEndsOn: z.iso.date().optional().or(z.literal("")).transform((value) => value || undefined),
  timezone: z.enum(timezones), currency: z.enum(currencies),
  jurisdiction: z.enum(jurisdictions.map((item) => item.id) as [string, ...string[]]),
  accountStatus: z.enum(accountStatuses),
}).superRefine((value, ctx) => {
  if (value.accountStatus === "trial" && !value.trialEndsOn) ctx.addIssue({ code: "custom", path: ["trialEndsOn"], message: "A trial needs an end date." });
  if (value.trialEndsOn && value.trialEndsOn < value.subscriptionStartsOn) ctx.addIssue({ code: "custom", path: ["trialEndsOn"], message: "The trial cannot end before the subscription starts." });
});
export type CompanyDetails = z.infer<typeof companyDetailsSchema>;

export const createCompanySchema = z.object({
  details: companyDetailsSchema,
  slug: z.string().trim().toLowerCase(),
  plan: z.enum(plans),
  ownerEmail: email.optional(),
});
export type CreateCompanyInput = z.input<typeof createCompanySchema>;

/** The database row for a validated company, in the column names the platform_create_company function reads. */
export const profileRow = (d: CompanyDetails) => ({
  registered_name: d.registeredName, trading_name: d.tradingName ?? "", company_number: d.companyNumber ?? "", address_line1: d.addressLine1, address_line2: d.addressLine2 ?? "", city: d.city, postcode: d.postcode, country: d.country,
  phone: d.phone, email: d.email, website: d.website ?? "", contact_name: d.contactName, contact_title: d.contactTitle, contact_email: d.contactEmail, contact_phone: d.contactPhone,
  billing_frequency: d.billingFrequency, employee_allowance: d.employeeAllowance, subscription_starts_on: d.subscriptionStartsOn, trial_ends_on: d.trialEndsOn ?? "",
  timezone: d.timezone, currency: d.currency, jurisdiction: d.jurisdiction, account_status: d.accountStatus,
});

/** The name customers see around Vardren: the trading name when there is one. */
export const displayName = (d: Pick<CompanyDetails, "registeredName" | "tradingName">) => d.tradingName || d.registeredName;

/** Which existing records a new or edited company would clash with, so the console can say exactly what is already taken. */
export type DuplicateField = "slug" | "companyNumber" | "registeredName";
export const duplicateMessages: Record<DuplicateField, string> = {
  slug: "That company address is already in use.",
  companyNumber: "A company with that registration number already exists.",
  registeredName: "A company with that registered name already exists.",
};

/** The state of a company's owner invitation, from its dates, for the console. */
export type OwnerInviteState = "none" | "pending" | "expired" | "accepted" | "revoked";
export function ownerInviteState(invite: { accepted_at: string | null; revoked_at: string | null; expires_at: string } | null | undefined, now: number): OwnerInviteState {
  if (!invite) return "none";
  if (invite.accepted_at) return "accepted";
  if (invite.revoked_at) return "revoked";
  return Date.parse(invite.expires_at) > now ? "pending" : "expired";
}

/** Owner invitations last 7 days, so a link that goes unread cannot be used weeks later. */
export const OWNER_INVITE_DAYS = 7;
