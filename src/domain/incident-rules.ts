import { flags, incidentKinds, whole, worth, type IncidentDetails, type IncidentKind } from "./incident.ts";
import { addDays } from "./time.ts";

/** Who hears about which incidents. Pure rules, so the settings screen can say exactly what a rule will do. */
export const levels = ["normal", "high", "critical"] as const;
export type Level = (typeof levels)[number];
export type Rule = { kinds: string[]; type_ids: string[]; site_ids: string[]; flags: string[]; min_priority: Level };
export type Subject = { priority: Level; site_id: string | null; details: Pick<IncidentDetails, "kind" | "flags"> & { typeId?: string | null } };
/** Every part that is filled in has to match. Flags match if any one of them is there. A company's own type counts as well as its kind. */
export function matches(r: Rule, s: Subject): boolean {
  if (levels.indexOf(s.priority) < levels.indexOf(r.min_priority)) return false;
  if (r.site_ids.length && (!s.site_id || !r.site_ids.includes(s.site_id))) return false;
  if ((r.kinds.length || r.type_ids.length) && !r.kinds.includes(s.details.kind) && !(s.details.typeId && r.type_ids.includes(s.details.typeId))) return false;
  return !r.flags.length || r.flags.some((f) => (s.details.flags as string[]).includes(f));
}
const flagText: Record<keyof typeof flags, string> = { weapon: "a weapon was seen or used", injured: "someone was hurt", alcohol: "there was drink or drugs", repeat: "it has happened before" };
const list = (x: string[], end = "or") => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} ${end} ${x.at(-1)}`);
export function ruleText(r: Rule & { after_minutes: number }, names: { site: (id: string) => string; type: (id: string) => string }): string {
  const what = [...r.kinds.map((k) => incidentKinds[k as IncidentKind] ?? k), ...r.type_ids.map(names.type)].map((x) => x.toLowerCase()), level = { normal: "", high: "serious or critical ", critical: "critical " }[r.min_priority];
  return `${r.after_minutes ? `Not reviewed after ${span(r.after_minutes)}` : "As soon as it is sent"}: any ${level}incident${what.length ? ` that is ${list(what)}` : ""}${r.flags.length ? ` where ${list(r.flags.map((f) => flagText[f as keyof typeof flags] ?? f))}` : ""}${r.site_ids.length ? `, at ${list(r.site_ids.map(names.site))}` : ""}.`;
}
export const span = (m: number) => (m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);
export const delays = [0, 15, 60, 240, 720, 1440, 2880, 10080] as const;

export const caseStages = { open: ["To start", "warn"], investigating: ["Looking into it", "warn"], waiting: ["Waiting for someone else", ""], closed: ["Closed", "good"] } as const satisfies Record<string, readonly [string, string]>;
export type CaseStage = keyof typeof caseStages;
export const policeStates = { "not-reported": "Not reported to the police", reported: "Reported", investigating: "Police are looking into it", closed: "Police have closed it", "no-action": "No further action by the police" } as const;
export const policeHow = { "999": "999", "101": "101", online: "Online", attended: "Told an officer who came", other: "Another way" } as const;
export const hseChoices = { "not-needed": "Checked: does not have to be reported", reported: "Reported to the HSE" } as const;

/**
 * Whether someone has to decide if the HSE must be told, and by when. Only a prompt: it never says an injury is reportable, because that turns on facts
 * a form cannot judge. RIDDOR: 10 days for deaths, specified injuries and members of the public taken to hospital, 15 days if a worker is off for more than seven.
 */
export function hseCheck(d: IncidentDetails, day: string): { why: string; by: string; later: string } | null {
  const hurt = whole(d).injuries, worker = hurt.some((i) => i.who === "officer" || i.who === "staff"), hospital = hurt.some((i) => i.treatment === "hospital" && (i.who === "public" || i.who === "suspect"));
  if (!worker && !hospital) return null;
  return { why: worker && hospital ? "Someone at work was hurt, and someone else was taken to hospital." : worker ? "Someone at work was hurt." : "Someone was taken to hospital.", by: addDays(day, 10), later: addDays(day, 15) };
}

/** Words worth comparing in a description. Ordinary clothes and colours count for less, because most people match on them. */
const common = new Set("the and with for was were had his her their them they who what about around white black blue grey dark light male female man woman tall short medium slim average build hair jeans trousers jacket coat trainers shoes top bag wearing".split(" "));
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
const plate = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const name = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
export type Seen = { id: string; site_id: string | null; occurred_at: Date; details: IncidentDetails };
/** Why two incidents may be connected, strongest reason first. A person decides: this never links anything by itself, and never looks at a face. */
export function connection(a: Seen, b: Seen): { score: number; why: string[] } {
  const x = whole(a.details), y = whole(b.details), why: string[] = [];
  let score = 0;
  const plates = x.vehicles.map((v) => plate(v.plate)).filter((p) => p.length > 3 && y.vehicles.some((v) => plate(v.plate) === p));
  if (plates.length) { score += 10; why.push(`Same registration, ${plates[0]}`); }
  const suspects = (d: IncidentDetails) => d.people.filter((p) => p.role === "suspect" || p.role === "other");
  const known = suspects(x).map((p) => name(p.name)).filter((n) => n.includes(" ") && suspects(y).some((q) => name(q.name) === n));
  if (known.length) { score += 8; why.push("Same name"); }
  let best: string[] = [], bestScore = 0;
  for (const p of suspects(x)) for (const q of suspects(y)) {
    const w = words(`${p.build} ${p.clothing} ${p.features}`), shared = [...words(`${q.build} ${q.clothing} ${q.features}`)].filter((z) => w.has(z)), n = shared.reduce((t, z) => t + (common.has(z) ? 0.4 : 1.5), 0) + (p.age && p.age === q.age ? 0.5 : 0);
    if (n > bestScore) { bestScore = n; best = shared.filter((z) => !common.has(z)); }
  }
  if (bestScore >= 3 && best.length) { score += Math.min(6, bestScore); why.push(`Similar description: ${best.slice(0, 5).join(", ")}`); }
  if (score) {
    if (a.site_id && a.site_id === b.site_id) { score += 1; why.push("Same site"); }
    if (x.kind === y.kind) { score += 1; why.push(`Both ${incidentKinds[x.kind].toLowerCase()}`); }
    if (Math.abs(+a.occurred_at - +b.occurred_at) < 7 * 86_400_000) { score += 0.5; why.push("Within a week of each other"); }
  }
  return { score, why };
}
/** Loss across incidents, for the trends page. */
export const lossOf = (d: IncidentDetails) => worth(whole(d).items, "taken") ?? 0;

type Starter = { kind: IncidentKind; name: string; priority?: Level; guidance?: string; photo?: boolean; questions?: [string, "text" | "yesno" | "number" | string[], boolean?][] };
/** Common types for UK guarding. A company adds the ones it wants and changes them as it likes. */
export const starterTypes: Starter[] = [
  { kind: "theft", name: "Shop theft", guidance: "Do not follow anyone off the site. Save the CCTV before it is overwritten.", questions: [["Was anyone stopped?", "yesno", true], ["Which way did they leave?", "text"]] },
  { kind: "violence", name: "Staff assaulted or threatened", priority: "high", guidance: "Look after the person first. Call 999 if anyone is hurt or still in danger.", questions: [["Is the person all right to carry on working?", "yesno", true], ["Have they been offered support?", "yesno"]] },
  { kind: "trespass", name: "Refused entry", questions: [["Why were they refused?", ["Drink or drugs", "Banned", "No ticket or pass", "Behaviour", "Age", "Something else"], true], ["Did they try to get back in?", "yesno"]] },
  { kind: "trespass", name: "Rough sleeper", guidance: "Be kind. Ask if they need help before you ask them to move. In England, StreetLink can pass their location to local outreach teams.", questions: [["Were they offered help?", "yesno", true]] },
  { kind: "burglary", name: "Insecure door or window", priority: "high", photo: true, questions: [["Which door or window?", "text", true], ["Was anything disturbed inside?", "yesno", true], ["Is it secure now?", "yesno", true]] },
  { kind: "damage", name: "Vandalism or graffiti", photo: true, questions: [["Is it offensive or threatening?", "yesno", true], ["Does it need making safe?", "yesno"]] },
  { kind: "fire", name: "Fire alarm activation", priority: "high", questions: [["Which zone or panel message?", "text", true], ["What set it off?", ["Fire", "Smoke or cooking", "Fault", "Call point pressed", "Contractors", "Not known"], true], ["Was the building evacuated?", "yesno", true], ["Is the panel reset?", "yesno"]] },
  { kind: "fire", name: "Intruder alarm activation", questions: [["Which zone?", "text", true], ["What did you find?", "text", true], ["Is the alarm set again?", "yesno"]] },
  { kind: "hazard", name: "Slip, trip or fall", photo: true, guidance: "Make the area safe, and photograph what caused it before it is cleared up.", questions: [["What caused it?", ["Wet floor", "Uneven surface", "Something in the way", "Steps", "Lighting", "Footwear", "Not known"], true], ["Is the area safe now?", "yesno", true]] },
  { kind: "hazard", name: "Water leak or flood", photo: true, questions: [["Where is it coming from?", "text", true], ["Is it isolated?", "yesno", true], ["Who was told?", "text"]] },
  { kind: "hazard", name: "Someone stuck in a lift", priority: "high", questions: [["Which lift?", "text", true], ["How many people?", "number", true], ["Is anyone unwell or distressed?", "yesno", true], ["When were they let out?", "text"]] },
  { kind: "suspicious", name: "Suspicious item", priority: "critical", guidance: "Do not touch it. Move people away, use a phone or radio only at a distance, and call 999.", questions: [["Is it hidden, obviously suspicious, or not typical of the place?", "text", true], ["Is the area clear?", "yesno", true]] },
  { kind: "suspicious", name: "Drone seen", questions: [["Which way did it go?", "text"], ["Did you see who was flying it?", "yesno", true]] },
  { kind: "lost", name: "Lost or found child", priority: "critical", guidance: "Do not describe the child over an open radio. Keep two members of staff with a found child.", questions: [["Is the child safe now?", "yesno", true], ["Who are they with?", "text", true]] },
];
