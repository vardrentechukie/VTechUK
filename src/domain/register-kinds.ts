import { siaLicences, siaTitles } from "./sia.ts";
import { z } from "zod";
import { questionsOf } from "./patrol.ts";
import { everyChoices } from "./patrol-rounds.ts";
import type { Capability, ModuleId } from "./access.ts";
import { restrictionTypes } from "./shift-eligibility.ts";

/** Registers share one storage and one set of screens. Adding a kind here adds its list, form, history, permissions and expiry checks. */
export type KindField = { key: string; label: string; type: "text" | "long" | "date" | "number" | "money" | "select" | "days" | "time"; required?: boolean; options?: readonly string[]; hint?: string; /** Filled in by whoever manages the register, and never by the person asking. */ office?: boolean };
export type KindStatus = { id: string; label: string; tone: "neutral" | "good" | "warn" | "bad" };
export type KindMove = { from: readonly string[]; to: string; label: string; confirm?: string; /** A note saying why must be given. */ reasonNeeded?: boolean };
export type RegisterKindDef = {
  id: string; label: string; plural: string; prefix: string; group: "People" | "Compliance" | "Operations" | "Intelligence" | "Clients" | "Payroll"; module?: ModuleId;
  /** Who can see everyone's entries and manage them. */
  manage: Capability;
  /** The person an entry is about can see it; with "create" they can also add their own. */
  self?: "read" | "create";
  /** Everyone in the organisation can read it. */
  open?: boolean;
  person?: boolean; site?: boolean; expiry?: string; /** The date must be given. */ expiryNeeded?: boolean;
  titleFrom: string; fields: readonly KindField[]; statuses: readonly KindStatus[]; moves: readonly KindMove[]; note?: string;
};

const t = (key: string, label: string, required = false, hint?: string): KindField => ({ key, label, type: "text", required, hint });
const long = (key: string, label: string, required = false): KindField => ({ key, label, type: "long", required });
const date = (key: string, label: string, required = false): KindField => ({ key, label, type: "date", required });
const num = (key: string, label: string, required = false): KindField => ({ key, label, type: "number", required });
const time = (key: string, label: string): KindField => ({ key, label, type: "time" });
export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
const money = (key: string, label: string): KindField => ({ key, label, type: "money", required: true });
const pick = (key: string, label: string, options: readonly string[]): KindField => ({ key, label, type: "select", options, required: true });
const s = (id: string, label: string, tone: KindStatus["tone"] = "neutral"): KindStatus => ({ id, label, tone });

/** The ways a right-to-work check can be done. The time-limited ones need a follow-up date. */
export const rightToWorkMethods = ["British or Irish passport or document", "Original document", "Time-limited permission document", "Home Office online check", "Employer Checking Service", "Identity service provider", "Follow-up check"] as const;
export const timeLimitedMethods: readonly string[] = ["Time-limited permission document", "Employer Checking Service", "Follow-up check"];
const checked = { statuses: [s("unchecked", "To check", "warn"), s("valid", "Valid", "good"), s("expired", "Expired", "bad"), s("withdrawn", "Withdrawn")], moves: [
  { from: ["unchecked", "expired"], to: "valid", label: "Mark as checked", confirm: "This records that you have checked the original." }, { from: ["valid", "unchecked", "expired"], to: "withdrawn", label: "Withdraw" }] };
const decided = { statuses: [s("submitted", "Awaiting decision", "warn"), s("approved", "Approved", "good"), s("declined", "Declined", "bad"), s("cancelled", "Cancelled")], moves: [
  { from: ["submitted"], to: "approved", label: "Approve" }, { from: ["submitted"], to: "declined", label: "Decline" }, { from: ["submitted", "approved"], to: "cancelled", label: "Cancel" }] };
const paid = { ...decided, statuses: [...decided.statuses, s("paid", "Included in pay", "good")] };
const live = { statuses: [s("active", "Active", "good"), s("closed", "Closed")], moves: [{ from: ["active"], to: "closed", label: "Close" }, { from: ["closed"], to: "active", label: "Reopen" }] };
const todo = { statuses: [s("open", "Open", "warn"), s("done", "Done", "good")], moves: [{ from: ["open"], to: "done", label: "Mark done" }, { from: ["done"], to: "open", label: "Reopen" }] };

export const registerKinds: readonly RegisterKindDef[] = [
  { id: "leave", label: "Leave request", plural: "Leave", prefix: "LVE", group: "People", module: "people", manage: "workforce.manage", self: "create", person: true, titleFrom: "leaveType", ...decided,
    fields: [pick("leaveType", "Type", ["Annual leave", "Maternity", "Paternity", "Compassionate", "Unpaid", "Time off in lieu", "Other"]), date("startDate", "First day", true), date("endDate", "Last day", true), num("hours", "Hours of leave", true), long("notes", "Notes")] },
  { id: "absence", label: "Absence", plural: "Absence", prefix: "ABS", group: "People", module: "people", manage: "workforce.manage", self: "create", person: true, titleFrom: "absenceType", ...live, note: "Record the fact of absence only. Do not record a medical condition here.",
    fields: [pick("absenceType", "Type", ["Sickness", "Lateness", "Missed shift", "Other"]), date("startDate", "First day", true), date("endDate", "Last day")] },
  { id: "availability", label: "Availability", plural: "Availability", prefix: "AVL", group: "People", module: "people", manage: "workforce.manage", self: "create", person: true, titleFrom: "pattern", ...live,
    note: "The rota checks shifts against the days and times given here. It warns, and does not stop anyone.",
    fields: [t("pattern", "In a few words", true, "For example: weekday days only"), { key: "days", label: "Days", type: "days" }, time("earliest", "Not before"), time("latest", "Finished by"), date("fromDate", "From"), date("untilDate", "Until")] },
  { id: "application", label: "Job application", plural: "Applications", prefix: "APP", group: "People", module: "people", manage: "workforce.manage", person: true, titleFrom: "role",
    statuses: [s("new", "New", "warn"), s("reviewing", "Being reviewed"), s("progressed", "Taken forward", "good"), s("declined", "Not taken forward")],
    moves: [{ from: ["new"], to: "reviewing", label: "Start reviewing" }, { from: ["new", "reviewing"], to: "progressed", label: "Take forward" }, { from: ["new", "reviewing"], to: "declined", label: "Do not take forward", confirm: "Tell them, and keep a job-related reason. Their details are deleted under your retention settings." }],
    note: "Sent through your public application page. Ask for references from the person's page.",
    fields: [t("role", "Applying for", true), t("phone", "Phone"), t("town", "Town or postcode"), t("licence", "SIA licence"), t("rightToWork", "Right to work in the UK"), t("availability", "Availability"), long("experience", "Experience"), t("heard", "Where they heard about the job")] },
  { id: "reference", label: "Reference", plural: "References", prefix: "REF", group: "Compliance", module: "compliance", manage: "compliance.manage", person: true, titleFrom: "referee",
    statuses: [s("to_request", "Not asked yet", "warn"), s("requested", "Asked", "warn"), s("received", "Received", "good"), s("checked", "Checked", "good"), s("failed", "Could not be obtained", "bad")],
    moves: [{ from: ["received"], to: "checked", label: "Mark as checked", confirm: "This records that you have read it and it matches what the person told you." }, { from: ["to_request", "requested"], to: "failed", label: "Could not be obtained", reasonNeeded: true }],
    note: "Use Send request to email the referee a secure form. Reminders go after 3 and 7 days. Keep anything about criminal records out of here.",
    fields: [t("referee", "Referee", true), { key: "email", label: "Referee email", type: "text", required: true }, t("organisation", "Company"), t("relationship", "How they know the person"), date("from", "Worked there from"), date("to", "Until")] },
  { id: "onboarding", label: "Onboarding step", plural: "Onboarding", prefix: "ONB", group: "People", module: "people", manage: "workforce.manage", self: "read", person: true, titleFrom: "step", ...todo,
    fields: [pick("step", "Step", ["Personal details", "Right to work", "Vetting", "Licence check", "Contract", "Payroll details", "Uniform and equipment", "Site induction"]), date("dueDate", "Due"), long("notes", "Notes")] },
  { id: "restriction", label: "Restriction", plural: "Restrictions", prefix: "RST", group: "People", module: "people", manage: "workforce.manage", person: true, site: true, expiry: "Ends", titleFrom: "type", ...live,
    note: "Restrictions are part of the workforce passport and the rota applies them: some stop shifts, others are shown as conditions. Record who asked and why in a few words, not allegations. Leave out health details.",
    fields: [pick("type", "What they may not do", restrictionTypes), pick("askedBy", "Asked for by", ["Client", "Company", "The officer"]), date("startDate", "From", true), t("approvedBy", "Approved by", true), long("notes", "Reason", true), date("reviewOn", "Review by")] },
  { id: "query", label: "Question", plural: "Questions", prefix: "QRY", group: "People", module: "people", manage: "workforce.manage", self: "create", person: true, titleFrom: "topic", note: "For everyday questions about pay, hours and shifts. Everyone who manages your sites can read it, so use Messages for anything private.",
    statuses: [s("open", "Waiting for an answer", "warn"), s("done", "Answered", "good")], moves: [{ from: ["open"], to: "done", label: "Mark as answered" }, { from: ["done"], to: "open", label: "Reopen" }],
    fields: [pick("topic", "What is it about?", ["My pay", "My hours or attendance", "A shift", "Uniform or equipment", "Something else"]), long("question", "Your question", true), { ...long("answer", "Answer"), office: true }] },
  { id: "equipment", label: "Equipment", plural: "Equipment", prefix: "EQP", group: "People", module: "people", manage: "workforce.manage", self: "read", person: true, titleFrom: "item", fields: [t("item", "Item", true), t("serial", "Serial number"), date("issuedOn", "Issued")],
    statuses: [s("issued", "Issued", "good"), s("returned", "Returned"), s("lost", "Lost", "bad")], moves: [{ from: ["issued"], to: "returned", label: "Mark returned" }, { from: ["issued"], to: "lost", label: "Mark lost" }] },

  { id: "licence", label: "Licence", plural: "Licences", prefix: "LIC", group: "Compliance", module: "compliance", manage: "compliance.manage", self: "read", person: true, expiry: "Expires", titleFrom: "licenceType", ...checked, note: "Check every licence against the SIA public register before marking it as checked.",
    fields: [{ ...pick("licenceType", "Type", [...siaTitles, "Driving licence", "Other"]), hint: "Close protection also covers door supervision and guarding; door supervision also covers guarding. Non-front line is for managers who never do the work." }, t("number", "Licence number", true), { ...pick("ldnFor", "Dispensation: the licence they applied for", siaLicences.filter((l) => l.frontLine).map((l) => l.title)), required: false, hint: "Only for a licence dispensation notice. It counts for up to five weeks from issue, only for this licence, and never for sole charge of children or vulnerable adults." }, { ...pick("source", "Where the details came from", ["The SIA public register", "The licence card, entered by hand"]), required: false, hint: "The passport shows which, so nobody mistakes typed details for a register check." }] },
  { id: "training", label: "Training", plural: "Training", prefix: "TRN", group: "Compliance", module: "compliance", manage: "compliance.manage", self: "read", person: true, expiry: "Refresher due", titleFrom: "course", ...checked,
    fields: [t("course", "Course", true), t("provider", "Provider"), date("completedOn", "Completed", true)] },
  { id: "right-to-work", label: "Right-to-work check", plural: "Right to work", prefix: "RTW", group: "Compliance", module: "compliance", manage: "compliance.manage", person: true, expiry: "Follow-up check due", titleFrom: "method", ...checked,
    note: "Check before they start work, and again before a time-limited permission runs out. Record how, when and by whom, and any conditions. Keep the Home Office result or a copy of the documents in their vetting file: it must be kept while they work here and for two years after. Do not type share codes or document numbers here.",
    fields: [pick("method", "How it was checked", rightToWorkMethods), date("checkedOn", "Checked on", true), t("checkedBy", "Checked by"), { ...pick("identity", "They were seen to be the person in the documents", ["In person", "On a video call", "Through an identity service provider"]), required: false }, t("permittedWork", "Work they are allowed to do, if limited"), num("weeklyLimit", "Weekly hours limit, if their permission has one"), long("conditions", "Other conditions")] },
  { id: "screening", label: "Screening file", plural: "Screening", prefix: "SCR", group: "Compliance", module: "compliance", manage: "compliance.manage", person: true, expiry: "Screen again by", titleFrom: "standard", note: "Tracks the decision only. Keep references, credit and criminal record results out of here.",
    fields: [pick("standard", "Standard", ["BS 7858", "Client's own standard"]), date("startedOn", "Started", true), { ...date("historyFrom", "History starts later than five years ago"), hint: "Only if they left full-time education, or turned 16, less than five years before." }, t("decidedBy", "Decision made by"), long("conditions", "Conditions, if cleared with limits")],
    statuses: [s("open", "In progress", "warn"), s("conditional", "Conditional deployment", "warn"), s("limited", "Cleared with limits", "warn"), s("cleared", "Cleared", "good"), s("refused", "Not cleared", "bad"), s("expired", "Screening due", "bad")],
    moves: [{ from: ["open", "conditional", "limited", "expired"], to: "cleared", label: "Mark as cleared", confirm: "This records that every check was completed and you accept the result." }, { from: ["open"], to: "conditional", label: "Allow conditional deployment", confirm: "They can be given shifts while screening finishes, under the conditions written here, until the date in “Screen again by”. Sites that refuse conditional deployment stay closed to them.", reasonNeeded: true }, { from: ["open", "conditional"], to: "limited", label: "Clear with limits" }, { from: ["open", "conditional", "limited"], to: "refused", label: "Do not clear" }] },
  { id: "induction", label: "Site induction", plural: "Inductions", prefix: "IND", group: "Compliance", module: "compliance", manage: "compliance.manage", self: "read", person: true, site: true, expiry: "Repeat by", titleFrom: "givenBy", ...checked,
    fields: [t("givenBy", "Given by", true), date("completedOn", "Completed", true)] },
  { id: "site-assurance", label: "Site assurance item", plural: "Site assurance", prefix: "ASR", group: "Compliance", module: "compliance", manage: "compliance.manage", site: true, expiry: "Review due", titleFrom: "item", ...checked,
    fields: [t("item", "Item", true, "For example: risk assessment, assignment instructions, fire plan"), t("owner", "Owner")] },
  { id: "dpia", label: "Data protection impact assessment", plural: "DPIAs", prefix: "DPI", group: "Compliance", module: "compliance", manage: "compliance.manage", site: true, expiry: "Review due", titleFrom: "system",
    statuses: [s("draft", "Being written", "warn"), s("approved", "Signed off", "good"), s("retired", "No longer used")], moves: [{ from: ["draft"], to: "approved", label: "Sign off", confirm: "This records that the risks were weighed and the measures are in place. Someone other than the author should sign it off." }, { from: ["approved"], to: "draft", label: "Needs reviewing" }, { from: ["draft", "approved"], to: "retired", label: "No longer used" }],
    note: "UK GDPR article 35: a DPIA is needed before monitoring that is likely to be high risk. CCTV, body-worn video, ANPR, access control, GPS clock-in and biometrics usually are. See the ICO's guidance.",
    fields: [pick("system", "What is being used", ["CCTV", "Body-worn video", "ANPR", "Access control", "GPS clock-in", "Biometrics", "Other monitoring"]), long("purpose", "Why, and what it records", true), t("lawfulBasis", "Lawful basis"), t("retention", "How long it is kept"), long("risks", "Risks to people"), long("measures", "What reduces them"), t("dpo", "Advice from the DPO")] },
  { id: "coshh", label: "COSHH assessment", plural: "COSHH", prefix: "CSH", group: "Compliance", module: "fm", manage: "fm.manage", site: true, expiry: "Review due", titleFrom: "substance", ...checked,
    note: "The Control of Substances Hazardous to Health Regulations 2002. Keep the supplier's safety data sheet with each assessment.",
    fields: [t("substance", "Substance or product", true), t("location", "Where it is kept"), long("hazards", "Hazards", true), long("controls", "Controls and PPE", true), long("firstAid", "First aid and spills")] },
  { id: "golden-thread", label: "Golden thread record", plural: "Golden thread", prefix: "GLD", group: "Compliance", module: "fm", manage: "fm.manage", site: true, expiry: "Review due", titleFrom: "area", ...checked,
    note: "For higher-risk buildings under the Building Safety Act 2022 (at least 18 metres or 7 storeys, with at least two homes): keep the building's safety information accurate, current and to hand.",
    fields: [pick("area", "What", ["Building safety case", "Fire and structural strategy", "Change control record", "Mandatory occurrence report", "Residents' engagement strategy", "Safety case report", "Key building information", "Other"]), t("owner", "Accountable or principal accountable person"), long("notes", "Notes")] },
  { id: "protect-duty", label: "Martyn’s Law step", plural: "Martyn’s Law", prefix: "MTL", group: "Compliance", module: "compliance", manage: "compliance.manage", site: true, expiry: "Review due", titleFrom: "area",
    statuses: [s("open", "To do", "warn"), s("ready", "In place", "good")], moves: [{ from: ["open"], to: "ready", label: "Mark as in place", confirm: "This records that it is written down and people have been shown it." }, { from: ["ready"], to: "open", label: "Needs work again" }],
    note: "Somewhere to keep track of preparation, site by site. The duty stays with whoever is responsible for the premises, and nothing here shows that a site complies. Read the Home Office and SIA guidance on GOV.UK first. Keep detailed plans and weak points out of this list.",
    fields: [pick("area", "What", ["Expected numbers, and whether the site is in scope", "Responsible person", "Evacuation", "Moving people to safety inside", "Lockdown", "Telling people what is happening", "Monitoring", "Controlling movement", "Physical security", "Keeping security information safe", "Staff training and practice", "Telling the SIA", "Other"]), num("numbers", "Most people expected at once"), t("owner", "Who is seeing to it"), long("notes", "Notes")] },

  { id: "checkpoint", label: "Patrol checkpoint", plural: "Patrol checkpoints", prefix: "CHK", group: "Operations", manage: "ops.manage", open: true, site: true, titleFrom: "name", ...live, note: "Set a code and print it at the checkpoint, so a visit can only be recorded by someone standing there.",
    fields: [t("name", "Checkpoint", true), num("order", "Order on the route"), t("code", "Code shown at the checkpoint"), { ...long("questions", "Yes or no questions"), hint: "One to a line, worded so that Yes means all is well. For example: Is the fire door shut? A No is sent to supervisors as a site check." }, t("assetTag", "Asset tag", false, "With facilities management: a No opens a P2 work order against this asset.")] },
  { id: "patrol_round", label: "Patrol round", plural: "Patrol rounds", prefix: "RND", group: "Operations", manage: "ops.manage", open: true, site: true, titleFrom: "name", ...live,
    note: "A full patrol is due in each window, from the start time to the end time. If enough checkpoints are not scanned in a window (plus the minutes allowed), the control room and the site's supervisors are told.",
    fields: [t("name", "Name", true, "For example: Night patrol"), pick("every", "A patrol every", everyChoices), { ...time("from", "From"), required: true }, { ...time("to", "Until"), required: true, hint: "An end time before the start runs past midnight. The same time means all day." }, { key: "days", label: "On these days", type: "days", hint: "Leave empty for every day." }, { ...num("grace", "Minutes allowed after each window"), hint: "15 if left empty." }, { ...num("needed", "Checkpoints needed in each window"), hint: "Leave empty for every checkpoint at the site." }] },
  { id: "task", label: "Task", plural: "Tasks", prefix: "TSK", group: "Operations", manage: "ops.manage", self: "read", person: true, site: true, expiry: "Due", titleFrom: "task", ...todo, fields: [t("task", "Task", true), long("detail", "Detail")] },
  { id: "briefing", label: "Briefing", plural: "Briefings", prefix: "BRF", group: "Operations", manage: "ops.manage", open: true, site: true, titleFrom: "subject", ...live, fields: [t("subject", "Subject", true), long("detail", "Briefing", true)] },
  { id: "key", label: "Key or access card", plural: "Keys", prefix: "KEY", group: "Operations", manage: "ops.manage", person: true, site: true, titleFrom: "name", fields: [t("name", "Key or card", true), t("tag", "Tag number")],
    statuses: [s("in", "In the safe", "good"), s("out", "Signed out", "warn"), s("lost", "Lost", "bad")], moves: [{ from: ["in"], to: "out", label: "Sign out" }, { from: ["out"], to: "in", label: "Sign in" }, { from: ["in", "out"], to: "lost", label: "Report lost" }] },
  { id: "property", label: "Found property", plural: "Found property", prefix: "PRP", group: "Operations", manage: "ops.manage", site: true, titleFrom: "item", fields: [t("item", "Item", true), date("foundOn", "Found on", true), t("foundWhere", "Where"), t("storedAt", "Stored at")],
    statuses: [s("held", "Held", "warn"), s("returned", "Returned to owner", "good"), s("disposed", "Disposed of")], moves: [{ from: ["held"], to: "returned", label: "Return to owner" }, { from: ["held"], to: "disposed", label: "Dispose of", confirm: "This records that the property has left your care." }] },

  { id: "subject", label: "Person of interest", plural: "Persons", prefix: "PER", group: "Intelligence", module: "intelligence", manage: "intel.use", titleFrom: "name", ...live, expiryNeeded: true, expiry: "Review due", note: "Record only what is necessary for a stated security purpose, and set a review date.",
    fields: [t("name", "Name or description", true), long("grounds", "Why this is held", true), t("source", "Source")] },
  { id: "vehicle", label: "Vehicle", plural: "Vehicles", prefix: "VEH", group: "Intelligence", module: "intelligence", manage: "intel.use", titleFrom: "registration", ...live, expiryNeeded: true, expiry: "Review due", fields: [t("registration", "Registration", true), t("description", "Make, model, colour"), long("grounds", "Why this is held", true)] },
  { id: "exclusion", label: "Exclusion", plural: "Exclusions", prefix: "EXC", group: "Intelligence", module: "intelligence", manage: "intel.use", site: true, titleFrom: "name", ...live, expiryNeeded: true, expiry: "Ends", fields: [t("name", "Name", true), long("grounds", "Reason", true), t("authorisedBy", "Authorised by", true)] },

  { id: "client", label: "Client", plural: "Clients", prefix: "CLI", group: "Clients", module: "clients", manage: "clients.manage", titleFrom: "name", ...live, fields: [t("name", "Client", true), t("contactName", "Main contact"), t("contactEmail", "Contact email"), t("contactPhone", "Contact phone"), long("billingAddress", "Billing address"), num("paymentDays", "Days to pay"), t("purchaseOrder", "Their order number")] },
  { id: "contract", label: "Contract", plural: "Contracts", prefix: "CTR", group: "Clients", module: "clients", manage: "clients.manage", site: true, expiry: "Ends", titleFrom: "client", ...live, fields: [t("client", "Client", true), date("startsOn", "Starts", true), num("weeklyHours", "Contracted hours a week"), { ...money("chargeRate", "Charge rate an hour (£)"), required: false }, { ...num("fillTarget", "Target: shifts covered (%)"), hint: "For example 98" }, num("patrolTarget", "Target: checkpoint visits a week"), long("terms", "Key terms")] },

  { id: "allowance", label: "Allowance", plural: "Allowances", prefix: "ALW", group: "Payroll", module: "payroll", manage: "payroll.manage", self: "read", person: true, titleFrom: "label", ...paid, fields: [t("label", "Allowance", true), money("amount", "Amount (£)"), date("onDate", "Date", true)] },
  { id: "expense", label: "Expense", plural: "Expenses", prefix: "EXP", group: "Payroll", module: "payroll", manage: "payroll.manage", self: "create", person: true, titleFrom: "label", ...paid, fields: [t("label", "Expense", true), money("amount", "Amount (£)"), date("onDate", "Date", true)] },
  { id: "deduction", label: "Deduction", plural: "Deductions", prefix: "DED", group: "Payroll", module: "payroll", manage: "payroll.manage", self: "read", person: true, titleFrom: "label", ...paid, note: "Only deductions the employee has agreed to in writing, or that the law requires.",
    fields: [t("label", "Deduction", true), money("amount", "Amount (£)"), date("onDate", "Date", true)] },
];

export const kindDef = (id: string) => registerKinds.find((k) => k.id === id);

const isoDate = z.iso.date("Enter a date");
/** The validator for one kind's fields. Unknown keys are dropped; empty optional values are left out. */
export function dataSchema(kind: RegisterKindDef) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of kind.fields) {
    const base: z.ZodType =
      f.type === "date" ? isoDate
      : f.type === "time" ? z.iso.time({ precision: -1, error: "Enter a time" })
      : f.type === "days" ? z.array(z.enum(weekdays)).max(7)
      : f.type === "number" ? z.coerce.number("Enter a number").min(0).max(100_000)
      : f.type === "money" ? z.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/, "Enter an amount in pounds, for example 12.50")
      : f.type === "select" ? z.enum((f.options ?? []) as [string, ...string[]], "Choose one")
      : z.string().trim().min(1, `${f.label} is needed`).max(f.type === "long" ? 5000 : 200);
    shape[f.key] = f.required ? base : z.preprocess((v) => (v === "" || v === null || (Array.isArray(v) && !v.length) ? undefined : v), base.optional());
  }
  return z.object(shape);
}

/** A saved value as people read it. */
export const plain = (f: KindField, v: unknown): string => (v === undefined || v === null ? "" : Array.isArray(v) ? v.join(", ") : f.key === "questions" ? questionsOf(v).join("\n") : String(v));
/** Days until a date, by calendar day in London. Negative once past. */
export function daysUntil(isoDay: string, now: Date): number {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);
  return Math.round((Date.parse(isoDay) - Date.parse(today)) / 86_400_000);
}

/** A label in the middle of a sentence. Names keep their capitals. */
export const inText = (label: string) => (label.startsWith("Martyn") ? label : label.toLowerCase());
