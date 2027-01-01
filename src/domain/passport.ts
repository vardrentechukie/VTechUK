import { notesFor, paperConflicts, type Item, type Rules, type SiteFacts } from "./shift-eligibility.ts";
import { addDays } from "./time.ts";

/**
 * The workforce passport: whether someone is safe, legal, qualified and ready to deploy, worked out from what is on file. Pure: no database,
 * no AI. It asks the same paper checks the rota asks before every shift, so the passport and the rota can never disagree.
 */
export const passportStatuses = {
  ready: { label: "Ready to deploy", tone: "good", means: "Everything needed is in date and checked." },
  restricted: { label: "Ready with restrictions", tone: "cond", means: "Can work, under conditions or restrictions." },
  expiring: { label: "Expiring soon", tone: "warn", means: "Can work now; something runs out or needs checking soon." },
  pending: { label: "Pending checks", tone: "warn", means: "Checks are still being done." },
  review: { label: "Under review", tone: "warn", means: "Something in the file is waiting for a person to decide." },
  blocked: { label: "Blocked from deployment", tone: "bad", means: "Cannot be given shifts until this is put right." },
} as const;
export type PassportStatus = keyof typeof passportStatuses;
export const statusOrder: readonly PassportStatus[] = ["blocked", "review", "pending", "restricted", "expiring", "ready"];

export type Template = { id: string; name: string; licenceType: string; referencesNeeded: number; historyYears: number; addressYears: number; documents: readonly string[]; training: readonly string[]; conditional: boolean; recheckMonths: number; approval: "one" | "two" };
export type PassportSite = SiteFacts & { id: string; name: string };
export type PassportFacts = {
  name: string; stage: string; active: boolean;
  /** Officers guard; anyone else needs a licence only if they already hold one. */
  guards: boolean;
  items: readonly Item[];
  references: readonly { status: string }[];
  openExceptions: readonly { severity: "low" | "medium" | "high" }[];
  template: Template | null;
  sites: readonly PassportSite[];
};
export type Area = { id: string; label: string; state: "good" | "warn" | "bad" | "cond" | "none"; text: string };
export type Reason = { text: string; tone: "bad" | "warn" | "cond" };
export type SiteFit = { id: string; name: string; tone: "good" | "warn" | "bad" | "cond"; why: string };
export type Deployment = "cleared" | "conditional" | "restricted" | "not-cleared";
export type Passport = { status: PassportStatus; reasons: Reason[]; areas: Area[]; sites: SiteFit[]; eligibleRoles: string[]; restrictions: string[]; nextReview: string | null; deployment: Deployment; summary: string };

const good = ["valid", "cleared", "limited", "conditional"];
const inDate = (i: Item, day: string) => good.includes(i.status) && (!i.expires || i.expires >= day);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function passport(f: PassportFacts, today: string, rules: Rules, templates: readonly Template[] = [], soonDays = 30): Passport {
  const reasons: Reason[] = [], areas: Area[] = [], of = (kind: string) => f.items.filter((i) => i.kind === kind);
  const bad = (text: string) => reasons.push({ text, tone: "bad" }), warn = (text: string) => reasons.push({ text, tone: "warn" }), cond = (text: string) => reasons.push({ text, tone: "cond" });
  const soon = addDays(today, soonDays), runsSoon = (i: Item) => !!i.expires && i.expires >= today && i.expires <= soon;
  let pending = false, review = false, restricted = false, expiring = false, blocked = false;

  if (!f.active || ["suspended", "left"].includes(f.stage)) { blocked = true; bad(f.stage === "suspended" ? "They are suspended." : f.stage === "applicant" ? "They are an applicant and have not been taken on." : "They no longer work here."); }
  else if (f.stage === "onboarding") { pending = true; warn("They are still being taken on."); }

  if (rules.compliance) {
    // Right to work.
    const rtw = of("right-to-work").filter((r) => r.status !== "withdrawn"), rtwOk = rtw.filter((r) => inDate(r, today));
    if (!rtw.length) { blocked = true; bad("No right-to-work check is on file."); areas.push({ id: "right-to-work", label: "Right to work", state: "bad", text: "No check on file" }); }
    else if (!rtwOk.length) { blocked = true; const waiting = rtw.some((r) => r.status === "unchecked"); if (waiting) { bad("Their right-to-work check has not been completed."); } else bad("Their right-to-work permission has run out."); areas.push({ id: "right-to-work", label: "Right to work", state: "bad", text: waiting ? "Waiting to be checked" : "Out of date" }); }
    else {
      const r = rtwOk.sort((a, b) => (b.expires ?? "9999").localeCompare(a.expires ?? "9999"))[0], limit = Number(r.data.weeklyLimit ?? 0), follow = r.expires;
      if (follow && runsSoon(r)) { expiring = true; warn(`Right-to-work follow-up check due ${follow}.`); }
      if (limit) { restricted = true; cond(`Right to work allows up to ${limit} hours a week.`); }
      areas.push({ id: "right-to-work", label: "Right to work", state: follow && runsSoon(r) ? "warn" : limit ? "cond" : "good", text: [String(r.data.method ?? "Checked"), follow ? `follow-up ${follow}` : "no follow-up needed", limit ? `${limit} hours a week` : ""].filter(Boolean).join(", ") });
    }

    // SIA licence: anyone who guards, or already holds one.
    const sia = of("licence").filter((l) => l.title.startsWith("SIA ") && l.status !== "withdrawn"), siaOk = sia.filter((l) => inDate(l, today));
    if (f.guards || sia.length) {
      if (!siaOk.length) { blocked = true; const waiting = sia.some((l) => l.status === "unchecked" && (!l.expires || l.expires >= today)); bad(sia.length ? (waiting ? "Their SIA licence has not been checked." : "Their SIA licence has run out.") : "No SIA licence is on file."); areas.push({ id: "licence", label: "SIA licence", state: "bad", text: sia.length ? (waiting ? "Not checked yet" : "Out of date") : "None on file" }); }
      else {
        const l = siaOk.sort((a, b) => (b.expires ?? "").localeCompare(a.expires ?? ""))[0], overdue = rules.recheckDays && l.checked && Date.parse(today) - Date.parse(String(l.checked).slice(0, 10)) > rules.recheckDays * 86_400_000;
        if (runsSoon(l)) { expiring = true; warn(`${l.title} runs out ${l.expires}.`); }
        if (overdue) { expiring = true; warn(`${l.title} is due to be checked on the SIA register again.`); }
        areas.push({ id: "licence", label: "SIA licence", state: runsSoon(l) || overdue ? "warn" : "good", text: `${siaOk.map((x) => x.title.replace(/^SIA /, "")).join(", ")}${l.expires ? `, to ${l.expires}` : ""}. ${l.checked ? `Found on the register ${String(l.checked).slice(0, 10)}` : "Checked against the original"}` });
        const wanted = f.template?.licenceType;
        if (wanted && wanted !== "none" && !siaOk.some((x) => x.title === wanted)) { blocked = true; bad(`Their role needs ${wanted}, and they do not hold it.`); }
      }
    }

    // Screening.
    const scr = of("screening"), decided = scr.find((x) => ["cleared", "limited"].includes(x.status) && inDate(x, today)), conditional = scr.find((x) => x.status === "conditional");
    let deploymentState: Area["state"] = "none", scrText = "Not started";
    if (scr.some((x) => x.status === "refused")) { blocked = true; bad("They were not cleared by screening."); deploymentState = "bad"; scrText = "Not cleared"; }
    else if (decided) {
      deploymentState = decided.status === "limited" ? "cond" : "good"; scrText = decided.status === "limited" ? `Cleared with limits${decided.data.conditions ? `: ${String(decided.data.conditions)}` : ""}` : "Cleared";
      if (decided.status === "limited") { restricted = true; cond(scrText + "."); }
      if (runsSoon(decided)) { expiring = true; warn(`Screening is due again ${decided.expires}.`); deploymentState = "warn"; }
    } else if (conditional) {
      if (!inDate(conditional, today)) { blocked = true; bad("Their conditional deployment has ended, and screening is not finished."); deploymentState = "bad"; scrText = "Conditional period ended"; }
      else { restricted = true; pending = true; cond(`Conditional deployment until ${conditional.expires ?? "screening finishes"}${conditional.data.conditions ? `: ${String(conditional.data.conditions)}` : ""}.`); deploymentState = "cond"; scrText = "Conditional deployment"; }
    } else if (scr.some((x) => x.status === "expired" || (x.expires && x.expires < today))) { blocked = true; bad("Screening is due again."); deploymentState = "bad"; scrText = "Due again"; }
    else if (scr.some((x) => x.status === "open")) { pending = true; warn("Screening is still in progress."); deploymentState = "warn"; scrText = "In progress"; }
    else if (f.guards) { pending = true; warn("Screening has not been started."); deploymentState = "warn"; }
    areas.push({ id: "screening", label: "Screening", state: deploymentState, text: scrText });

    // References, for the role's template.
    const need = f.template?.referencesNeeded ?? 0, got = f.references.filter((r) => ["received", "checked"].includes(r.status)).length, failed = f.references.filter((r) => r.status === "failed").length;
    if (need || f.references.length) {
      const short = Math.max(0, need - got);
      if (short && !decided) { pending = true; warn(`${short} reference${short === 1 ? "" : "s"} still to come.`); }
      areas.push({ id: "references", label: "References", state: short && !decided ? "warn" : failed && !decided ? "warn" : "good", text: `${got} of ${need || f.references.length} received${failed ? `, ${failed} could not be obtained` : ""}` });
    }

    // Training, for the role's template.
    const needs = f.template?.training ?? [], trainingOk = (name: string) => f.items.some((i) => i.kind === "training" && i.title.toLowerCase() === name.toLowerCase() && inDate(i, today));
    const missingTraining = needs.filter((t) => !trainingOk(t)), trainingSoon = of("training").filter((t) => t.status === "valid" && runsSoon(t));
    if (missingTraining.length) { blocked = true; bad(`Missing training their role needs: ${missingTraining.join(", ")}.`); }
    for (const t of trainingSoon) { expiring = true; warn(`${t.title} is due for a refresher ${t.expires}.`); }
    if (needs.length || of("training").length) areas.push({ id: "training", label: "Training", state: missingTraining.length ? "bad" : trainingSoon.length ? "warn" : "good", text: missingTraining.length ? `Missing ${missingTraining.join(", ")}` : trainingSoon.length ? `${trainingSoon.length} refresher${trainingSoon.length === 1 ? "" : "s"} due soon` : `${of("training").filter((t) => inDate(t, today)).length} in date` });

    if (f.openExceptions.length) { review = true; const high = f.openExceptions.filter((e) => e.severity === "high").length; warn(`${f.openExceptions.length} thing${f.openExceptions.length === 1 ? "" : "s"} in the file to review${high ? `, ${high} serious` : ""}.`); areas.push({ id: "exceptions", label: "To review", state: high ? "bad" : "warn", text: `${f.openExceptions.length} open` }); }
  }

  // Restrictions.
  const restrictions = rules.people ? of("restriction").filter((r) => r.status === "active" && (!r.expires || r.expires >= today)).map((r) => `${String(r.data.type ?? "Cannot work at this site")}${r.data.type && r.data.type !== "Cannot work at this site" ? "" : r.siteId ? ` (${f.sites.find((s) => s.id === r.siteId)?.name ?? "one site"})` : ""}${r.expires ? `, until ${r.expires}` : ""}`) : [];
  if (restrictions.length) { restricted = true; for (const r of restrictions) cond(`${r}.`); areas.push({ id: "restrictions", label: "Restrictions", state: "cond", text: restrictions.join("; ") }); }

  // Each site they cover, through the rota's own checks.
  const sites: SiteFit[] = f.sites.map((s) => {
    const stops = paperConflicts({ items: f.items }, s.id, s, today, today, rules), notes = notesFor({ items: f.items }, s.id, s, today, rules, soonDays);
    const hard = stops.filter((c) => c.blocking), soft = stops.filter((c) => !c.blocking);
    const tone: SiteFit["tone"] = hard.length || blocked ? "bad" : soft.length || notes.some((n) => n.tone === "amber") ? "warn" : notes.length ? "cond" : "good";
    const why = [...hard, ...soft].map((c) => c.message).concat(notes.map((n) => n.message)).join(" ");
    return { id: s.id, name: s.name, tone, why: why || "Can work here." };
  });

  const status: PassportStatus = blocked ? "blocked" : review ? "review" : pending ? "pending" : restricted ? "restricted" : expiring ? "expiring" : "ready";
  const scrAll = of("screening");
  const deployment: Deployment = blocked ? "not-cleared" : scrAll.some((x) => ["cleared", "limited"].includes(x.status) && inDate(x, today)) ? (restricted ? "restricted" : "cleared") : scrAll.some((x) => x.status === "conditional" && inDate(x, today)) ? "conditional" : "not-cleared";

  // A role is open to them when its licence and training are in hand and nothing blocks them.
  const eligibleRoles = blocked ? [] : templates.filter((t) => {
    const needsLicence = t.licenceType && t.licenceType !== "none";
    const licenceOk = !needsLicence || f.items.some((i) => i.kind === "licence" && i.title === t.licenceType && inDate(i, today));
    const anyLicence = t.licenceType !== "" || !f.guards || f.items.some((i) => i.kind === "licence" && i.title.startsWith("SIA ") && inDate(i, today));
    return licenceOk && anyLicence && t.training.every((n) => f.items.some((i) => i.kind === "training" && i.title.toLowerCase() === n.toLowerCase() && inDate(i, today))) && (!restrictions.some((r) => /licensable|Non-security/.test(r)) || t.licenceType === "none");
  }).map((t) => t.name);

  const dates = f.items.filter((i) => ["licence", "right-to-work", "training", "screening", "induction"].includes(i.kind) && good.includes(i.status) && i.expires && i.expires >= today).map((i) => i.expires!).concat(of("restriction").filter((r) => r.status === "active" && r.data.reviewOn).map((r) => String(r.data.reviewOn)).filter((d) => d >= today));
  const nextReview = dates.sort()[0] ?? null;

  // One sentence for the top of the page and for the rota.
  const firstBad = reasons.find((r) => r.tone === "bad"), firstWarn = reasons.find((r) => r.tone === "warn");
  const summary = status === "ready" ? "Safe, legal and qualified to work their sites." : status === "blocked" ? `Not deployable: ${lower(firstBad?.text ?? "something is missing.")}` : status === "restricted" ? `Can work, with conditions: ${reasons.filter((r) => r.tone === "cond").map((r) => lower(r.text).replace(/\.$/, "")).join("; ")}.` : `${status === "expiring" ? "Can work now. " : status === "review" ? "Waiting for a decision. " : "Checks still to finish. "}${firstWarn?.text ?? ""}`;
  return { status, reasons, areas, sites, eligibleRoles, restrictions, nextReview, deployment, summary };
}

/** The sentence the brief asks for: one site, in plain words. */
export function siteSentence(name: string, fit: SiteFit): string {
  return fit.tone === "good" ? `Can work at ${name}.` : fit.tone === "bad" ? `Not deployable to ${name}: ${lower(fit.why)}` : `Can work at ${name}, but ${lower(fit.why)}`;
}
