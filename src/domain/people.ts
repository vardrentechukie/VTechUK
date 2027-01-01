/** Where someone is in their working life, the kinds of contract, and what is still missing before they can work. Pure rules, shared by the screens and the server. */
export const stages = [
  { id: "applicant", label: "Applicant", tone: "", means: "No account, and does not use a seat." },
  { id: "onboarding", label: "Onboarding", tone: "warn", means: "Can sign in. The rota gives a warning until they are ready." },
  { id: "active", label: "Active", tone: "good", means: "Can sign in and be put on the rota." },
  { id: "suspended", label: "Suspended", tone: "bad", means: "Cannot sign in or be put on the rota. Everything is kept." },
  { id: "left", label: "Left", tone: "", means: "Cannot sign in. Records are kept for as long as you have chosen." },
] as const;
export type Stage = (typeof stages)[number]["id"];
export const stageOf = (id: string) => stages.find((s) => s.id === id) ?? stages[2];
/** The moves that make sense. Coming back is always through onboarding, because papers run out while someone is away. */
export const nextStages: Record<Stage, { to: Stage; label: string; tone?: string }[]> = {
  applicant: [{ to: "onboarding", label: "Take them on" }, { to: "left", label: "Not taken on", tone: "quiet" }],
  onboarding: [{ to: "active", label: "Mark as ready to work" }, { to: "suspended", label: "Suspend", tone: "quiet" }, { to: "left", label: "They are leaving", tone: "quiet" }],
  active: [{ to: "suspended", label: "Suspend", tone: "quiet" }, { to: "left", label: "They are leaving", tone: "quiet" }],
  suspended: [{ to: "active", label: "End the suspension" }, { to: "left", label: "They are leaving", tone: "quiet" }],
  left: [{ to: "onboarding", label: "Take them back on" }],
};
export const employmentTypes = [["permanent", "Permanent"], ["fixed-term", "Fixed term"], ["part-time", "Part time"], ["zero-hours", "Zero hours"], ["casual", "Casual"], ["agency", "Agency"], ["subcontractor", "Subcontractor"]] as const;
export const employmentLabel = (id: string) => employmentTypes.find(([x]) => x === id)?.[1] ?? "";
/** People entered before first and last names were asked for have only a full name. */
export const splitName = (full: string): { first: string; last: string } => { const at = full.trim().lastIndexOf(" "); return at < 0 ? { first: full.trim(), last: "" } : { first: full.trim().slice(0, at), last: full.trim().slice(at + 1) }; };

export type Paper = { kind: string; title: string; status: string; expires: string | null; siteId: string | null };
export type Progress = { stage: Stage; phone: string; startsOn: string | null; employmentType: string; every: boolean; /** Office staff need a licence only if they already hold one or guard as well. */ guards: boolean; sites: readonly { id: string; name: string; inductionRequired: boolean; licenceType: string }[]; joined: boolean; papers: readonly Paper[]; /** Null when the person looking may not see pay. */ hasRate: boolean | null; modules: { people: boolean; compliance: boolean; payroll: boolean } };
export type Step = { id: string; label: string; state: "done" | "todo" | "check" | "expired"; detail: string; /** The rota refuses or warns until this is done. */ rota: boolean };

const says = (n: Step["state"]) => ({ done: "", todo: "Missing", check: "Waiting to be checked", expired: "Out of date" })[n];
/** What a manager has to finish before someone can work. Worked out from what is on file, so it can never be ticked by mistake. */
export function onboarding(p: Progress, today: string): Step[] {
  const out: Step[] = [], add = (id: string, label: string, state: Step["state"], detail = "", rota = false) => out.push({ id, label, state, detail: detail || says(state), rota });
  const paper = (list: readonly Paper[], good = "valid"): Step["state"] => (list.some((x) => x.status === good && (!x.expires || x.expires >= today)) ? "done" : list.some((x) => x.status === "expired" || (x.status === good && x.expires && x.expires < today)) ? "expired" : list.some((x) => ["unchecked", "open"].includes(x.status)) ? "check" : "todo");
  const of = (kind: string) => p.papers.filter((x) => x.kind === kind);
  add("contact", "Phone number", p.phone ? "done" : "todo");
  add("employment", "Contract type and first day", p.employmentType && p.startsOn ? "done" : "todo", p.employmentType && !p.startsOn ? "No first day yet" : !p.employmentType && p.startsOn ? "No contract type yet" : "");
  if (!p.every) add("sites", "Sites they work at", p.sites.length ? "done" : "todo", p.sites.length ? "" : "The rota refuses a site that is not on their profile", true);
  if (p.modules.compliance) {
    add("right-to-work", "Right to work", paper(of("right-to-work")), "", true);
    const sia = of("licence").filter((x) => x.title.startsWith("SIA ")), wanted = [...new Set(p.sites.map((s) => s.licenceType).filter((t) => t && t !== "none"))];
    if ((!p.guards && !sia.length) || (p.sites.length && p.sites.every((s) => s.licenceType === "none") && !sia.length)) { /* nothing to chase */ }
    else if (wanted.length) for (const w of wanted) add(`licence-${w}`, w, paper(sia.filter((x) => x.title === w)), "", true); else add("licence", "SIA licence", paper(sia), "", true);
    const vetting = of("screening"); add("screening", "Vetting", vetting.some((x) => x.status === "refused") ? "expired" : vetting.some((x) => x.status === "limited") ? "done" : paper(vetting, "cleared"), vetting.some((x) => x.status === "refused") ? "Not cleared" : vetting.some((x) => x.status === "limited") ? "Cleared with limits" : vetting.some((x) => x.status === "open") ? "In progress" : "");
    if (p.guards) for (const s of p.sites.filter((x) => x.inductionRequired)) add(`induction-${s.id}`, `Induction at ${s.name}`, paper(of("induction").filter((x) => x.siteId === s.id)), "", true);
  }
  if (p.modules.payroll && p.hasRate !== null) add("pay", "Pay rate", p.hasRate ? "done" : "todo");
  add("account", "Has signed in", p.joined ? "done" : "todo", p.joined ? "" : "Has not joined yet");
  return out;
}
export const missing = (list: readonly Step[]) => list.filter((s) => s.state !== "done");
/** The soonest paper to run out, if it is within the warning time. */
export const runsOut = (papers: readonly Paper[], today: string, days = 60): Paper | null => papers.filter((x) => ["licence", "training", "right-to-work", "screening", "induction"].includes(x.kind) && ["valid", "cleared", "limited"].includes(x.status) && x.expires && x.expires >= today && Date.parse(x.expires) - Date.parse(today) <= days * 86_400_000).sort((a, b) => a.expires!.localeCompare(b.expires!))[0] ?? null;
