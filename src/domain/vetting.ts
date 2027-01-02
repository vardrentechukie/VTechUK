import { historyGaps, historyStarts } from "./screening.ts";
import type { Item } from "./shift-eligibility.ts";
import type { Template } from "./passport.ts";
import { addDays } from "./time.ts";
import { activityOf, siaAllows } from "./sia.ts";
import { siaOf } from "./shift-eligibility.ts";

/**
 * A vetting case as a timeline. Most steps finish themselves when the evidence is on file; the rest are done by a person, who can also
 * give a step an owner, a due date and a reason it is late. Pure rules, shared by the screens, the candidate's page and the server.
 */
export const documentTypes = ["Identity document", "Right-to-work evidence", "Proof of address", "SIA licence", "Training certificate", "Signed declaration", "Other"] as const;
export type StepState = "done" | "todo" | "waiting" | "blocked" | "not_needed";
export type StepDef = { id: string; label: string; evidence: string; candidate: string; auto: boolean };
export const vettingSteps: readonly StepDef[] = [
  { id: "application", label: "Application received", evidence: "An application, or the person added by the office", candidate: "Nothing: we have your application.", auto: true },
  { id: "identity", label: "Identity captured", evidence: "An identity document uploaded and accepted", candidate: "Upload a photo of your passport or driving licence.", auto: true },
  { id: "right-to-work", label: "Right to work checked", evidence: "A completed right-to-work check", candidate: "Send your share code to the office, or bring your documents in.", auto: true },
  { id: "address", label: "Address history collected", evidence: "Addresses for the years the role asks for, without gaps", candidate: "Tell us where you have lived.", auto: true },
  { id: "employment", label: "Employment history collected", evidence: "What they were doing for the years the role asks for, with gaps explained", candidate: "Tell us what you have been doing, including any time out of work.", auto: true },
  { id: "references", label: "References requested", evidence: "Requests sent to as many referees as the role needs", candidate: "Give us the names and email addresses of your referees.", auto: true },
  { id: "documents", label: "Documents reviewed", evidence: "Every document the role needs, uploaded and accepted", candidate: "Upload the documents listed below.", auto: true },
  { id: "licence", label: "SIA licence verified", evidence: "A licence of the right type, checked against the SIA register", candidate: "Give us your SIA licence number.", auto: true },
  { id: "exceptions", label: "Exceptions assessed", evidence: "Everything flagged in the file decided by a person", candidate: "We may ask you about gaps or dates that do not match.", auto: true },
  { id: "approval", label: "Supervisor approval", evidence: "Approved by a supervisor (by two people if the role says so)", candidate: "Nothing: we will check everything.", auto: false },
  { id: "conditional", label: "Ready for conditional deployment", evidence: "Conditional deployment agreed, where the role allows it", candidate: "We will tell you if you can start work while checks finish.", auto: true },
  { id: "cleared", label: "Fully cleared", evidence: "Screening marked as cleared", candidate: "We will tell you when you are cleared.", auto: true },
  { id: "recheck", label: "Recheck due", evidence: "The date screening must be done again", candidate: "Nothing until then.", auto: true },
];
export const stepLabel = (id: string) => vettingSteps.find((s) => s.id === id)?.label ?? id;

export type Period = { from: string; to: string | null };
export type CaseFacts = {
  createdOn: string;
  template: Template | null;
  items: readonly Item[];
  references: readonly { status: string; data: Record<string, unknown> }[];
  files: readonly { docType: string; status: string }[];
  addresses: readonly (Period & { verified: boolean })[];
  employment: readonly { from: string; to: string; activity: string; detail: string; verified: boolean }[];
  /** When screening started, for the employment window. */
  screeningStarted: string | null;
  historyFrom: string | null;
  openExceptions: number;
  approvals: readonly string[];
  manual: Readonly<Record<string, { state: StepState; owner: string | null; ownerName: string | null; dueOn: string | null; delay: string; note: string; doneAt: string | null; doneBy: string | null }>>;
};
export type CaseStep = StepDef & { state: StepState; detail: string; owner: string | null; ownerName: string | null; dueOn: string | null; late: boolean; delay: string; note: string };

const gapDays = 31;
const spanGaps = (periods: readonly Period[], from: string, to: string) => historyGaps(periods.map((p) => ({ from: p.from, to: p.to ?? to })), from, to);

export function vettingCase(f: CaseFacts, today: string): CaseStep[] {
  const t = f.template, of = (kind: string) => f.items.filter((i) => i.kind === kind), ok = (i: Item) => ["valid", "cleared", "limited", "conditional"].includes(i.status) && (!i.expires || i.expires >= today);
  const accepted = (type: string) => f.files.some((x) => x.docType === type && x.status === "accepted");
  const scr = of("screening"), cleared = scr.find((x) => ["cleared", "limited"].includes(x.status)), conditional = scr.find((x) => x.status === "conditional");
  const auto: Record<string, { state: StepState; detail: string }> = {};
  auto.application = { state: "done", detail: `On file since ${f.createdOn}` };
  auto.identity = accepted("Identity document") ? { state: "done", detail: "Identity document accepted" } : f.files.some((x) => x.docType === "Identity document" && ["clean", "checking"].includes(x.status)) ? { state: "waiting", detail: "Uploaded, waiting to be looked at" } : { state: "todo", detail: "No identity document yet" };
  const rtw = of("right-to-work").filter((r) => r.status !== "withdrawn");
  auto["right-to-work"] = rtw.some(ok) ? { state: "done", detail: String(rtw.find(ok)!.data.method ?? "Checked") } : rtw.length ? { state: "waiting", detail: "Recorded, not completed" } : { state: "todo", detail: "No check yet" };
  const years = t?.addressYears ?? 5;
  if (!years) auto.address = { state: "not_needed", detail: "The role does not ask for it" };
  else {
    const from = addDays(today, -Math.round(years * 365.25)), gaps = spanGaps(f.addresses, from, today);
    auto.address = !f.addresses.length ? { state: "todo", detail: `${years} years of addresses needed` } : gaps.length ? { state: "waiting", detail: `${gaps.length} gap${gaps.length === 1 ? "" : "s"} over ${gapDays} days` } : { state: "done", detail: `${f.addresses.length} address${f.addresses.length === 1 ? "" : "es"}, no gaps${f.addresses.every((a) => a.verified) ? "" : ", some not yet checked"}` };
  }
  {
    const to = f.screeningStarted ?? today, from = historyStarts(to, f.historyFrom ?? undefined), window = t?.historyYears && t.historyYears !== 5 ? addDays(to, -Math.round(t.historyYears * 365.25)) : from;
    const gaps = historyGaps(f.employment, window, to);
    auto.employment = !f.employment.length ? { state: "todo", detail: `${t?.historyYears ?? 5} years of history needed` } : gaps.length ? { state: "waiting", detail: `${gaps.length} gap${gaps.length === 1 ? "" : "s"} over ${gapDays} days to explain` } : f.employment.some((e) => !e.verified) ? { state: "waiting", detail: "Complete, not all checked yet" } : { state: "done", detail: "Complete and checked" };
  }
  const need = t?.referencesNeeded ?? 2, asked = f.references.filter((r) => r.status !== "to_request").length;
  auto.references = !need ? { state: "not_needed", detail: "The role does not need references" } : asked >= need ? { state: "done", detail: `${asked} requested` } : { state: "todo", detail: `${asked} of ${need} requested` };
  const docs = t?.documents ?? [], missing = docs.filter((d) => !accepted(d));
  auto.documents = !docs.length ? { state: f.files.some((x) => ["clean", "checking"].includes(x.status)) ? "waiting" : "not_needed", detail: f.files.some((x) => ["clean", "checking"].includes(x.status)) ? "Documents waiting to be looked at" : "The role lists no documents" } : missing.length ? { state: f.files.some((x) => ["clean", "checking"].includes(x.status)) ? "waiting" : "todo", detail: `Still needed: ${missing.join(", ")}` } : { state: "done", detail: "All accepted" };
  const wanted = t?.licenceType ?? "", sia = of("licence").filter((l) => l.title.startsWith("SIA "));
  auto.licence = wanted === "none" ? { state: "not_needed", detail: "Non-licensable role" } : sia.some((l) => ok(l) && (!wanted || l.title === wanted)) ? { state: "done", detail: sia.find((l) => ok(l) && (!wanted || l.title === wanted))!.title } : sia.length ? { state: "waiting", detail: wanted && !sia.some((l) => l.title === wanted) ? `Role needs ${wanted}` : "Not checked, or out of date" } : { state: "todo", detail: "No licence on file" };
  auto.exceptions = f.openExceptions ? { state: "waiting", detail: `${f.openExceptions} to decide` } : { state: "done", detail: "Nothing open" };
  const two = t?.approval === "two";
  auto.approval = cleared || f.approvals.length >= (two ? 2 : 1) ? { state: "done", detail: cleared ? "Decided" : `Approved by ${f.approvals.join(" and ")}` } : f.approvals.length ? { state: "waiting", detail: `Approved by ${f.approvals[0]}. A second person must approve.` } : { state: "todo", detail: two ? "Two people must approve" : "Waiting for approval" };
  auto.conditional = t && !t.conditional ? { state: "not_needed", detail: "The role does not allow it" } : conditional || cleared ? { state: "done", detail: conditional ? `Until ${conditional.expires ?? "screening ends"}` : "Not needed: cleared" } : { state: "todo", detail: "Not agreed" };
  auto.cleared = cleared ? { state: "done", detail: cleared.status === "limited" ? "Cleared with limits" : "Cleared" } : scr.some((x) => x.status === "refused") ? { state: "blocked", detail: "Not cleared" } : { state: "todo", detail: scr.length ? "In progress" : "Screening not started" };
  const due = cleared?.expires ?? null;
  auto.recheck = !cleared ? { state: "not_needed", detail: "After clearance" } : !due ? { state: "todo", detail: "No date set" } : due < today ? { state: "blocked", detail: `Overdue since ${due}` } : { state: due <= addDays(today, 60) ? "waiting" : "done", detail: `Due ${due}` };

  return vettingSteps.map((s) => {
    const m = f.manual[s.id], a = auto[s.id];
    // A person can finish or waive a step the records cannot see, but never mark as done something the records show is not.
    const state: StepState = m && ["done", "not_needed"].includes(m.state) && (a.state === "todo" || a.state === "waiting") && ["identity", "address", "employment", "documents", "approval"].includes(s.id) ? m.state : a.state;
    const detail = state !== a.state ? `${m!.state === "done" ? "Marked as done" : "Marked as not needed"} by hand${m!.note ? `: ${m!.note}` : ""}` : a.detail;
    return { ...s, state, detail, owner: m?.owner ?? null, ownerName: m?.ownerName ?? null, dueOn: m?.dueOn ?? null, late: !!m?.dueOn && m.dueOn < today && !["done", "not_needed"].includes(state), delay: m?.delay ?? "", note: m?.note ?? "" };
  });
}

/** Suggested templates. The organisation changes them to fit its policy and contracts; none of them claims to meet a standard. */
export const suggestedTemplates: readonly Omit<Template, "id">[] = [
  { name: "Security guard", licenceType: "SIA Security Guarding", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: true, recheckMonths: 12, approval: "one" },
  { name: "Door supervisor", licenceType: "SIA Door Supervision", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: true, recheckMonths: 12, approval: "one" },
  { name: "CCTV operator", licenceType: "SIA CCTV", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: true, recheckMonths: 12, approval: "one" },
  { name: "Close-protection operative", licenceType: "SIA Close Protection", referencesNeeded: 3, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: false, recheckMonths: 12, approval: "two" },
  { name: "Mobile patrol officer", licenceType: "SIA Security Guarding", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: true, recheckMonths: 12, approval: "one" },
  { name: "Keyholding and alarm response officer", licenceType: "SIA Security Guarding", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: false, recheckMonths: 12, approval: "one" },
  { name: "Cleaning operative", licenceType: "none", referencesNeeded: 1, historyYears: 3, addressYears: 3, documents: ["Identity document", "Right-to-work evidence"], training: [], conditional: true, recheckMonths: 24, approval: "one" },
  { name: "Control-room operator", licenceType: "SIA CCTV", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: false, recheckMonths: 12, approval: "one" },
  { name: "Cash and valuables in transit crew", licenceType: "SIA Cash and Valuables in Transit", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: false, recheckMonths: 12, approval: "two" },
  { name: "Event steward", licenceType: "none", referencesNeeded: 1, historyYears: 3, addressYears: 3, documents: ["Identity document", "Right-to-work evidence"], training: [], conditional: true, recheckMonths: 24, approval: "one" },
  { name: "Event-security worker", licenceType: "SIA Door Supervision", referencesNeeded: 1, historyYears: 3, addressYears: 3, documents: ["Identity document", "Right-to-work evidence"], training: [], conditional: true, recheckMonths: 12, approval: "one" },
  { name: "Supervisor", licenceType: "", referencesNeeded: 2, historyYears: 5, addressYears: 5, documents: ["Identity document", "Right-to-work evidence", "Proof of address"], training: [], conditional: false, recheckMonths: 12, approval: "two" },
  { name: "Office employee", licenceType: "none", referencesNeeded: 2, historyYears: 3, addressYears: 3, documents: ["Identity document", "Right-to-work evidence"], training: [], conditional: true, recheckMonths: 24, approval: "one" },
];
/** The template a job title most likely means. A suggestion for a person to accept, never applied by itself. */
export function guessTemplate(jobTitle: string, templates: readonly { id: string; name: string }[]): { id: string; name: string; why: string } | null {
  const j = jobTitle.toLowerCase(), words: [RegExp, string][] = [[/door|bouncer|venue/, "Door supervisor"], [/cctv|camera|monitor/, "CCTV operator"], [/control/, "Control-room operator"], [/close protection|bodyguard|\bcp\b/, "Close-protection operative"], [/key ?hold|alarm response/, "Keyholding and alarm response officer"], [/mobile|patrol|response/, "Mobile patrol officer"], [/cash|cvit|transit/, "Cash and valuables in transit crew"], [/steward/, "Event steward"], [/clean|hygien|janitor/, "Cleaning operative"], [/event|festival|stadium/, "Event-security worker"], [/supervis|team lead|manager/, "Supervisor"], [/office|admin|payroll|hr\b|account/, "Office employee"], [/guard|security|officer|static/, "Security guard"]];
  for (const [re, name] of words) { const t = templates.find((x) => x.name.toLowerCase() === name.toLowerCase()); if (re.test(j) && t) return { ...t, why: `The job title "${jobTitle}" matches ${name.toLowerCase()}.` }; }
  return null;
}

// ---------------------------------------------------------------------------------------------------------- Things in the file to look at
export type Finding = { code: string; fingerprint: string; severity: "low" | "medium" | "high"; issue: string; evidence: string; recommended: string };
export type CheckInput = {
  name: string; email: string; phone: string; legalName: string;
  today: string; template: Template | null;
  employment: readonly { from: string; to: string; activity: string; detail: string }[];
  employmentWindow: { from: string; to: string } | null;
  addresses: readonly Period[];
  references: readonly { id: string; status: string; data: Record<string, unknown> }[];
  items: readonly Item[];
  files: readonly { docType: string; status: string }[];
  others: readonly { id: string; name: string; email: string; phone: string }[];
};
const freeMail = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|aol|btinternet|sky|mail|proton(mail)?)\./i;
const digits = (s: string) => s.replace(/\D/g, "").replace(/^44/, "0");
const surname = (n: string) => n.trim().split(/\s+/).pop()?.toLowerCase() ?? "";

/** Inconsistencies a person should look at. It points them out; it never decides anything, and a rejected candidate is never the output. */
export function findIssues(x: CheckInput): Finding[] {
  const out: Finding[] = [], add = (f: Finding) => out.push(f);
  if (x.employmentWindow && x.employment.length) {
    for (const g of historyGaps(x.employment, x.employmentWindow.from, x.employmentWindow.to)) add({ code: "employment-gap", fingerprint: `employment-gap:${g.from}`, severity: "medium", issue: `A gap of ${g.days} days in their history`, evidence: `Nothing is recorded from ${g.from} to ${g.to}.`, recommended: "Ask what they were doing, and add it to the history with how it was checked." });
    const jobs = x.employment.filter((e) => e.activity === "Employment").sort((a, b) => a.from.localeCompare(b.from));
    for (let i = 1; i < jobs.length; i += 1) {
      const a = jobs[i - 1], b = jobs[i], overlap = (Date.parse(a.to) - Date.parse(b.from)) / 86_400_000;
      if (overlap > 31) add({ code: "employment-overlap", fingerprint: `overlap:${a.from}:${b.from}`, severity: "low", issue: "Two jobs overlap", evidence: `${a.detail} (to ${a.to}) and ${b.detail} (from ${b.from}) overlap by ${Math.round(overlap)} days.`, recommended: "Confirm whether both jobs were held at once, such as a second part-time job." });
    }
    // Employment in the last three years with no reference asked of that employer.
    const recent = addDays(x.today, -3 * 365);
    for (const j of jobs.filter((e) => e.to >= recent)) {
      const named = x.references.some((r) => { const o = String(r.data.organisation ?? "").toLowerCase(); return o.length > 1 && (j.detail.toLowerCase().includes(o) || o.includes(j.detail.toLowerCase().split(",")[0])); });
      if (!named) add({ code: "reference-missing", fingerprint: `reference-missing:${j.from}`, severity: "low", issue: "No reference covers a recent job", evidence: `${j.detail}, ${j.from} to ${j.to}, has no reference from that employer.`, recommended: "Ask for a reference from this employer, or record why one is not available." });
    }
  }
  const years = x.template?.addressYears ?? 0;
  if (years && x.addresses.length) for (const g of spanGaps(x.addresses, addDays(x.today, -Math.round(years * 365.25)), x.today)) add({ code: "address-gap", fingerprint: `address-gap:${g.from}`, severity: "medium", issue: `A gap of ${g.days} days in their addresses`, evidence: `No address is recorded from ${g.from} to ${g.to}.`, recommended: "Ask where they lived, and add it." });
  if (x.legalName && x.legalName.trim().toLowerCase() !== x.name.trim().toLowerCase()) add({ code: "name-mismatch", fingerprint: `name:${x.legalName.toLowerCase()}`, severity: "medium", issue: "The name they gave does not match their profile", evidence: `Profile: ${x.name}. Given on their vetting page: ${x.legalName}.`, recommended: "Check their identity document, and correct whichever is wrong. Record any previous name." });
  for (const i of x.items.filter((i) => ["licence", "right-to-work", "training"].includes(i.kind) && (i.status === "expired" || (i.status === "valid" && i.expires && i.expires < x.today)))) add({ code: "expired-evidence", fingerprint: `expired:${i.kind}:${i.title}:${i.expires}`, severity: "high", issue: `${i.kind === "right-to-work" ? "Right to work" : i.title} has run out`, evidence: `It ran out on ${i.expires}.`, recommended: "Get the renewed document and check it, or take them off the rota." });
  const wanted = x.template?.licenceType;
  if (wanted && wanted !== "none") { const sia = x.items.filter((i) => i.kind === "licence" && i.title.startsWith("SIA ") && i.status !== "withdrawn"); const fit = siaAllows(siaOf({ items: x.items }, x.today), activityOf(wanted)); if (sia.length && !fit.ok) add({ code: "licence-role", fingerprint: `licence-role:${wanted}`, severity: "high", issue: "Their licence does not cover their role", evidence: `${fit.why} They hold ${sia.map((s) => s.title).join(", ")}.`, recommended: "Move them to a role their licence covers, or wait for the right licence." }); }
  for (const r of x.items.filter((i) => i.kind === "right-to-work" && i.status === "valid" && (Number(i.data.weeklyLimit ?? 0) > 0 || i.data.conditions))) add({ code: "rtw-conditions", fingerprint: `rtw-conditions:${r.expires}:${r.data.weeklyLimit ?? ""}`, severity: "medium", issue: "Their right to work has conditions", evidence: [Number(r.data.weeklyLimit ?? 0) ? `Up to ${r.data.weeklyLimit} hours a week.` : "", r.data.conditions ? String(r.data.conditions) : "", r.expires ? `Follow-up check due ${r.expires}.` : ""].filter(Boolean).join(" "), recommended: "Make sure the rota and their contract keep to the conditions. The rota stops shifts over a weekly limit." });
  const mail = x.email.trim().toLowerCase(), phone = digits(x.phone);
  for (const o of x.others) if ((mail && o.email.trim().toLowerCase() === mail) || (phone.length >= 10 && digits(o.phone) === phone)) add({ code: "duplicate", fingerprint: `duplicate:${o.id}`, severity: "medium", issue: "Possibly the same person twice", evidence: `${o.name} has the same ${mail && o.email.trim().toLowerCase() === mail ? "email address" : "phone number"}.`, recommended: "Check whether this is a second application or a mistake, and keep one record." });
  const rejected = new Map<string, number>(); for (const f of x.files.filter((f) => f.status === "rejected")) rejected.set(f.docType, (rejected.get(f.docType) ?? 0) + 1);
  for (const [type, n] of rejected) if (n >= 2) add({ code: "rejected-again", fingerprint: `rejected:${type}:${n}`, severity: "medium", issue: `${type} rejected ${n} times`, evidence: `The ${type.toLowerCase()} has been sent and turned down ${n} times.`, recommended: "Phone them to explain what is needed, or ask them to bring the original in." });
  for (const r of x.references) {
    const email = String(r.data.email ?? "").toLowerCase(), referee = String(r.data.referee ?? "");
    if (email && (email === mail || (phone.length >= 10 && digits(String(r.data.phone ?? "")) === phone))) add({ code: "referee-self", fingerprint: `referee-self:${r.id}`, severity: "high", issue: "A referee's contact details are their own", evidence: `${referee} has the same email address as the person being vetted.`, recommended: "Ask for a different referee, and find out why." });
    else if (referee && surname(referee) && surname(referee) === surname(x.name) && surname(referee).length > 2) add({ code: "referee-relative", fingerprint: `referee-relative:${r.id}`, severity: "medium", issue: "A referee shares their surname", evidence: `${referee} has the same surname as ${x.name}.`, recommended: "Check the referee is not a relative or friend, and that they worked with them." });
    if (email && freeMail.test(email) && String(r.data.organisation ?? "").trim()) add({ code: "referee-freemail", fingerprint: `referee-freemail:${r.id}`, severity: "low", issue: "A work referee gave a personal email address", evidence: `${referee} at ${r.data.organisation} gave ${email}.`, recommended: "Phone the employer's main number to confirm the referee works there." });
    const answer = r.data.answer as { knewThem?: string; from?: string; to?: string } | undefined;
    if (answer?.knewThem === "No") add({ code: "referee-denied", fingerprint: `referee-denied:${r.id}`, severity: "high", issue: "A referee says they did not work with them", evidence: `${referee} answered that this person did not work with them.`, recommended: "Talk to the person being vetted and the referee before going any further." });
    else if (answer?.from && r.data.from && Math.abs(Date.parse(answer.from) - Date.parse(String(r.data.from))) > 62 * 86_400_000) add({ code: "referee-dates", fingerprint: `referee-dates:${r.id}`, severity: "medium", issue: "A referee's dates do not match", evidence: `They said they started ${r.data.from}; ${referee} says ${answer.from}.`, recommended: "Ask which is right, and correct the history." });
  }
  return out;
}
