/**
 * SIA licensing, in one place: each licence, what it lets the holder do, what it takes to get and renew, and which work needs which.
 * Sources: GOV.UK "Find out if you need an SIA licence", "Check what training you need", "Renew your SIA licence", the events guidance,
 * "Get Licensed" (May 2026) and "Guidance on the use of licence dispensation". Pure, so every rule is tested.
 *
 * In short:
 *   - Front line licences (a photocard) are for people who do the work; non-front line (a letter) for directors, managers and supervisors
 *     who do not. Anyone who does the work at any point needs a front line licence, whatever their title.
 *   - Close protection also covers door supervision and security guarding. Door supervision also covers security guarding.
 *     Public space surveillance (CCTV) also covers CCTV used for guarding. Every front line licence also covers non-front line work,
 *     and non-front line covers key holding.
 *   - Licences last 3 years (vehicle immobilisation: 1 year, Northern Ireland only). Renewal can start 4 months before expiry.
 *   - Door supervision, security guarding and close protection need a refresher qualification before renewal, and a first aid
 *     certificate valid for 12 months more before that training: Emergency First Aid at Work (door supervision, security guarding) or a
 *     level 3 First Aid at Work (close protection).
 *   - In-house staff need a licence only for door supervision at licensed premises and vehicle immobilising. Everyone supplied under
 *     a contract for services needs one.
 */

/** Work the law licenses. */
export const activities = {
  door_supervision: { label: "Door supervision", means: "Guarding licensed premises (alcohol or regulated entertainment) against damage, theft, unauthorised access or disorder, including searches." },
  security_guarding: { label: "Security guarding", means: "Guarding premises or property against damage, theft, unauthorised access or disorder, including patrols and alarm response." },
  cctv_public_space: { label: "Public space CCTV", means: "Using CCTV to watch or identify people, to guard against disorder or damage, or to protect people from assault." },
  cctv_guarding: { label: "CCTV for guarding", means: "Using CCTV only to protect premises against unauthorised access or property against damage or theft." },
  close_protection: { label: "Close protection", means: "Guarding people against physical assault or injury." },
  cvit: { label: "Cash and valuables in transit", means: "Guarding property against damage or theft while moving it in a vehicle designed for secure transport." },
  key_holding: { label: "Key holding", means: "Keeping, or controlling access to, keys or devices that operate a lock." },
  vehicle_immobilisation: { label: "Vehicle immobilisation (Northern Ireland)", means: "Clamping, blocking or removing vehicles and charging for their release. Northern Ireland only: an offence in England and Wales since 2012." },
  management: { label: "Managing or supervising", means: "Managing, supervising or employing people who do licensable work, or being a director or partner of a firm that supplies them, without doing the work." },
} as const;
export type Activity = keyof typeof activities;

export type FirstAid = "efaw" | "faw3" | null;
export type SiaLicence = {
  id: string; title: string; frontLine: boolean; card: boolean; years: number;
  /** What holding it lets them do. */
  covers: readonly Activity[];
  qualification: string | null; firstAid: FirstAid; refresherToRenew: boolean; note?: string;
};
const all = ["management", "key_holding"] as const;
export const siaLicences: readonly SiaLicence[] = [
  { id: "close_protection", title: "SIA Close Protection", frontLine: true, card: true, years: 3, covers: ["close_protection", "door_supervision", "security_guarding", "cctv_guarding", ...all], qualification: "Level 3 Certificate for Close Protection Operatives", firstAid: "faw3", refresherToRenew: true },
  { id: "door_supervision", title: "SIA Door Supervision", frontLine: true, card: true, years: 3, covers: ["door_supervision", "security_guarding", "cctv_guarding", ...all], qualification: "Level 2 Award for Door Supervisors", firstAid: "efaw", refresherToRenew: true },
  { id: "security_guarding", title: "SIA Security Guarding", frontLine: true, card: true, years: 3, covers: ["security_guarding", "cctv_guarding", ...all], qualification: "Level 2 Award for Security Officers", firstAid: "efaw", refresherToRenew: true },
  { id: "cctv", title: "SIA CCTV", frontLine: true, card: true, years: 3, covers: ["cctv_public_space", "cctv_guarding", ...all], qualification: "Level 2 Award for CCTV Operators (Public Space Surveillance)", firstAid: null, refresherToRenew: false },
  { id: "cvit", title: "SIA Cash and Valuables in Transit", frontLine: true, card: true, years: 3, covers: ["cvit", ...all], qualification: "Level 2 Award for Cash and Valuables in Transit", firstAid: null, refresherToRenew: false },
  { id: "key_holding", title: "SIA Key Holding", frontLine: true, card: false, years: 3, covers: ["key_holding"], qualification: null, firstAid: null, refresherToRenew: false, note: "A letter, not a card. No training needed." },
  { id: "non_front_line", title: "SIA Non-Front Line", frontLine: false, card: false, years: 3, covers: [...all], qualification: null, firstAid: null, refresherToRenew: false, note: "A letter. For directors, managers and supervisors who never do the work themselves." },
  { id: "vehicle_immobilisation", title: "SIA Vehicle Immobilisation (Northern Ireland)", frontLine: true, card: true, years: 1, covers: ["vehicle_immobilisation", ...all], qualification: "Level 2 Award for Vehicle Immobilisers", firstAid: null, refresherToRenew: false, note: "Northern Ireland only. Lasts one year." },
];
export const ldnTitle = "SIA licence dispensation notice";
export const siaTitles = [...siaLicences.map((l) => l.title), ldnTitle];
export const firstAidWords: Record<Exclude<FirstAid, null>, string> = { efaw: "Emergency First Aid at Work, or higher", faw3: "level 3 First Aid at Work" };

/** Older records named licences slightly differently; they all still mean the same licence. */
export function licenceOf(title: string): SiaLicence | null {
  const t = title.trim().toLowerCase().replace(/^sia\s+/, "");
  return siaLicences.find((l) => l.title.toLowerCase().replace(/^sia\s+/, "") === t)
    ?? siaLicences.find((l) => (t.includes("public space") || t === "cctv" || t.includes("cctv")) && l.id === "cctv")
    ?? siaLicences.find((l) => (t.includes("non-front") || t.includes("non front")) && l.id === "non_front_line")
    ?? siaLicences.find((l) => t.includes("vehicle immobil") && l.id === "vehicle_immobilisation") ?? null;
}
export const covers = (licenceTitle: string, activity: Activity) => !!licenceOf(licenceTitle)?.covers.includes(activity);
/** The licences, from narrowest to widest, that let someone do this work. */
export const licencesFor = (activity: Activity) => siaLicences.filter((l) => l.covers.includes(activity)).sort((a, b) => a.covers.length - b.covers.length);

/** What a site's "work done here" setting means. Sites set before this used a licence name; that still works. */
export function activityOf(setting: string | null | undefined): Activity | "any" | "none" {
  const s = (setting ?? "").trim();
  if (!s) return "any";
  if (s === "none") return "none";
  if (s in activities) return s as Activity;
  const l = licenceOf(s);
  const main: Record<string, Activity> = { close_protection: "close_protection", door_supervision: "door_supervision", security_guarding: "security_guarding", cctv: "cctv_public_space", cvit: "cvit", key_holding: "key_holding", non_front_line: "management", vehicle_immobilisation: "vehicle_immobilisation" };
  return l ? main[l.id] : "any";
}

/** In-house staff need a licence only for door supervision and vehicle immobilising. Everyone supplied under contract needs one. */
export const needsLicence = (activity: Activity, inHouse: boolean) => !inHouse || activity === "door_supervision" || activity === "vehicle_immobilisation";

/** Job roles, the work each does, and so the licence each needs. */
export const siaRoles: readonly { id: string; name: string; activity: Activity | "none"; note?: string }[] = [
  { id: "security-officer", name: "Security officer", activity: "security_guarding" },
  { id: "door-supervisor", name: "Door supervisor", activity: "door_supervision", note: "At pubs, clubs, bars and other licensed premises, in-house or contracted." },
  { id: "mobile-patrol", name: "Mobile patrol officer", activity: "security_guarding" },
  { id: "keyholder", name: "Keyholder and alarm responder", activity: "security_guarding", note: "Responding to alarms and checking premises is guarding. Holding keys alone needs only a key holding licence." },
  { id: "key-holding", name: "Key holding only", activity: "key_holding" },
  { id: "cctv-public", name: "CCTV operator (public space)", activity: "cctv_public_space" },
  { id: "control-room", name: "Control-room operator", activity: "cctv_public_space", note: "Only if they watch cameras to spot disorder or protect people. Dispatch and welfare calls alone are not licensable." },
  { id: "close-protection", name: "Close-protection operative", activity: "close_protection" },
  { id: "cvit", name: "Cash and valuables in transit crew", activity: "cvit" },
  { id: "event-door", name: "Event security at a licensed event", activity: "door_supervision" },
  { id: "event-steward", name: "Event steward (no guarding)", activity: "none", note: "Directing crowds, checking tickets and giving information is not licensable. Searching or guarding is." },
  { id: "supervisor", name: "Supervisor or manager (not doing the work)", activity: "management", note: "If they ever cover a post themselves, they need a front line licence." },
  { id: "vehicle-immobiliser", name: "Vehicle immobiliser (Northern Ireland)", activity: "vehicle_immobilisation" },
  { id: "cleaning-fm", name: "Cleaning or facilities work", activity: "none" },
];

// ------------------------------------------------------------------------------------------------------------------- One person
export type LicenceRecord = { title: string; status: string; number?: string; expires: string | null; checked: string | null; issued?: string | null; ldnFor?: string; source?: string };
export type FirstAidRecord = { title: string; status: string; expires: string | null };
export type Covered = { activity: Activity; by: string | null; via: "licence" | "ldn" | null };
export type SiaProfile = {
  licences: { title: string; number: string; expires: string | null; state: "good" | "warn" | "bad"; text: string; covers: Activity[] }[];
  canDo: Covered[]; cannotDo: Activity[];
  renewal: { title: string; opensOn: string; expires: string; refresher: boolean; firstAid: FirstAid; firstAidOk: boolean; text: string }[];
  warnings: string[];
};
const good = ["valid", "cleared", "limited", "conditional"];
const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const renewalOpens = (expires: string) => { const d = new Date(`${expires}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 4); return d.toISOString().slice(0, 10); };
/** First aid that counts for a licence: level 3 First Aid at Work counts for both; Emergency First Aid at Work counts only where that is enough. */
export const firstAidKind = (title: string): FirstAid => { const t = title.toLowerCase(); if (/emergency first aid|efaw/.test(t)) return "efaw"; if (/first aid at work|\bfaw\b|level 3 first aid/.test(t)) return "faw3"; return null; };
const firstAidCovers = (held: FirstAid, need: FirstAid) => !need || held === "faw3" || (held === "efaw" && need === "efaw");

/**
 * Everything the passport and the rota need to know about someone's SIA position on a day: what they may lawfully do, what they may not,
 * when to renew and what renewal needs. A licence dispensation notice counts for 5 weeks from issue, only for the licence applied for.
 */
export function siaProfile(licences: readonly LicenceRecord[], firstAid: readonly FirstAidRecord[], today: string, recheckDays = 0): SiaProfile {
  const warnings: string[] = [], rows: SiaProfile["licences"] = [], renewal: SiaProfile["renewal"] = [];
  const by = new Map<Activity, { by: string; via: "licence" | "ldn" }>();
  const aid = firstAid.filter((f) => good.includes(f.status) && (!f.expires || f.expires >= today)).map((f) => ({ kind: firstAidKind(f.title), expires: f.expires }));
  for (const r of licences) {
    if (r.status === "withdrawn") continue;
    if (r.title === ldnTitle) {
      const meant = licenceOf(r.ldnFor ?? ""), live = good.includes(r.status) && !!r.expires && r.expires >= today;
      rows.push({ title: `Licence dispensation${meant ? ` for ${meant.title.replace(/^SIA /, "")}` : ""}`, number: r.number ?? "", expires: r.expires, state: live ? "warn" : "bad", text: live ? `Can work until ${r.expires} while the SIA decides. Not with children or vulnerable adults alone.` : "Ended. They cannot work on it now.", covers: live && meant ? [...meant.covers] : [] });
      if (live && meant) for (const a of meant.covers) if (!by.has(a)) by.set(a, { by: "Licence dispensation", via: "ldn" });
      if (live) warnings.push(`Working under licence dispensation until ${r.expires}. Their application must be at "checks in progress", and they must carry the notice and their company ID.`);
      continue;
    }
    const l = licenceOf(r.title);
    if (!l) continue;
    const inDate = good.includes(r.status) && (!r.expires || r.expires >= today), waiting = r.status === "unchecked" && (!r.expires || r.expires >= today);
    const overdue = inDate && recheckDays && r.checked && Date.parse(today) - Date.parse(r.checked.slice(0, 10)) > recheckDays * 86_400_000;
    const state: "good" | "warn" | "bad" = !inDate ? "bad" : overdue || (r.expires && r.expires <= addDaysIso(today, 120)) ? "warn" : "good";
    rows.push({ title: l.title, number: r.number ?? "", expires: r.expires, state, covers: inDate ? [...l.covers] : [],
      text: waiting ? "Not checked on the SIA register yet." : !inDate ? (r.expires && r.expires < today ? `Ran out ${r.expires}.` : "Not valid.") : `${r.checked ? `Found on the register ${r.checked.slice(0, 10)}` : r.source === "The licence card, entered by hand" ? "Typed from the card, not checked on the register" : "Checked"}${overdue ? ", due to be checked again" : ""}.` });
    if (!inDate) continue;
    for (const a of l.covers) if (!by.has(a) || by.get(a)!.via === "ldn") by.set(a, { by: l.title, via: "licence" });
    if (overdue) warnings.push(`${l.title} is due to be checked on the SIA register again.`);
    if (r.expires) {
      const opens = renewalOpens(r.expires), need = l.firstAid, aidOk = !need || aid.some((x) => firstAidCovers(x.kind, need) && (!x.expires || x.expires >= addDaysIso(today, 365)));
      if (today >= opens) {
        renewal.push({ title: l.title, opensOn: opens, expires: r.expires, refresher: l.refresherToRenew, firstAid: need, firstAidOk: aidOk,
          text: `Renewal open since ${opens}; runs out ${r.expires}.${l.refresherToRenew ? " They need the refresher qualification first." : ""}${need && !aidOk ? ` Their ${firstAidWords[need]} must be valid for 12 months more before that training.` : ""}` });
        warnings.push(`${l.title} runs out ${r.expires}. Renewal is open${l.refresherToRenew ? ": book the refresher course" : ""}${need && !aidOk ? ` and ${firstAidWords[need]}` : ""}.`);
      }
    }
  }
  const canDo: Covered[] = (Object.keys(activities) as Activity[]).filter((a) => by.has(a)).map((a) => ({ activity: a, by: by.get(a)!.by, via: by.get(a)!.via }));
  const cannotDo = (Object.keys(activities) as Activity[]).filter((a) => !by.has(a));
  return { licences: rows, canDo, cannotDo, renewal, warnings };
}

/** Whether someone may do this work on this day, and why not. */
export function siaAllows(p: SiaProfile, activity: Activity | "any" | "none", opts: { inHouse?: boolean; vulnerable?: boolean } = {}): { ok: boolean; via: "licence" | "ldn" | "not-needed" | null; why: string } {
  if (activity === "none") return { ok: true, via: "not-needed", why: "No SIA licence is needed for this work." };
  if (activity === "any") { const front = p.canDo.find((c) => c.activity !== "management" && (c.via === "ldn" || !!licenceOf(c.by ?? "")?.frontLine)); return front ? { ok: true, via: front.via, why: "" } : { ok: false, via: null, why: "They have no valid front line SIA licence." }; }
  if (!needsLicence(activity, !!opts.inHouse)) return { ok: true, via: "not-needed", why: "In-house staff need no licence for this work." };
  const c = p.canDo.find((x) => x.activity === activity);
  if (!c) { const fit = licencesFor(activity)[0]; return { ok: false, via: null, why: `${activities[activity].label} needs ${fit ? `a ${fit.title.replace(/^SIA /, "")} licence${licencesFor(activity).length > 1 ? " or one that covers it" : ""}` : "an SIA licence"}, and they do not hold one.` }; }
  if (c.via === "ldn" && opts.vulnerable) return { ok: false, via: "ldn", why: "Someone working under licence dispensation may not be in sole charge of children or vulnerable adults." };
  return { ok: true, via: c.via, why: c.via === "ldn" ? "Working under licence dispensation." : "" };
}

/** The choice of work for a site or role. The saved value is the activity; an older licence name shows as the activity it means. */
export function workOptions(): { value: string; label: string }[] {
  return [{ value: "", label: "Any front line SIA licence" }, { value: "none", label: "No licence: non-security work, such as cleaning or stewarding" },
    ...(Object.keys(activities) as Activity[]).map((a) => ({ value: a, label: `${activities[a].label} (${licencesFor(a).map((l) => l.title.replace(/^SIA /, "")).join(" or ")} licence)` }))];
}
export const workValue = (setting: string | null | undefined) => { const a = activityOf(setting); return a === "any" ? "" : a; };
