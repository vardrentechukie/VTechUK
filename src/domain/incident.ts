import { z } from "zod";

/** The parts of an incident report. Kept beside the record's title and description, and copied into each version of it. */
export const incidentKinds = {
  theft: "Theft", violence: "Assault or threats", burglary: "Break-in", trespass: "Trespass", damage: "Damage or graffiti", antisocial: "Antisocial behaviour",
  suspicious: "Suspicious activity", vehicle: "Vehicle incident", fire: "Fire or alarm", hazard: "Accident or hazard", lost: "Lost or found", other: "Something else",
} as const;
export type IncidentKind = keyof typeof incidentKinds;
export const kindIds = Object.keys(incidentKinds) as [IncidentKind, ...IncidentKind[]];
export const personRoles = { suspect: "Suspect", victim: "Victim", witness: "Witness", other: "Someone else" } as const;
export const ages = { child: "Looks under 18", young: "18 to 25", adult: "26 to 40", middle: "41 to 60", older: "Over 60" } as const;
export const outcomes = { taken: "Taken", recovered: "Recovered", damaged: "Damaged" } as const;
export const flags = { weapon: "Weapon seen or used", injured: "Someone was hurt", alcohol: "Drink or drugs", repeat: "It has happened before" } as const;
export const actionsTaken = { police: "Police called", force: "Force used", attended: "Police attended", ambulance: "Ambulance called", fire: "Fire service called", cctv: "CCTV saved", left: "Asked to leave", detained: "Person detained", manager: "Site manager told", secured: "Area made safe" } as const;
export const hurtWho = { officer: "Security officer", staff: "Someone at work there", public: "Member of the public", suspect: "Suspect" } as const;
export const treatments = { none: "No treatment", firstaid: "First aid", ambulance: "Ambulance, treated there", hospital: "Taken to hospital", unknown: "Not known" } as const;
export const forceUsed = { guiding: "Guided or escorted", holding: "Held or restrained", ground: "Taken to the ground", cuffs: "Handcuffs", other: "Something else" } as const;
const ids = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const line = (max: number) => z.string().trim().max(max).default("");

const person = z.object({ role: z.enum(ids(personRoles)), name: line(120), age: z.enum(ids(ages)).or(z.literal("")).default(""), build: line(160), clothing: line(300), features: line(300), contact: line(160), known: z.boolean().default(false) })
  .refine((p) => p.name || p.age || p.build || p.clothing || p.features, { message: "Say something about this person, or remove them", path: ["name"] });
const vehicle = z.object({ plate: line(16).transform((s) => s.toUpperCase().replace(/\s+/g, " ")), looks: line(200), note: line(300) }).refine((v) => v.plate || v.looks, { message: "Give the registration or say what it looks like, or remove it", path: ["plate"] });
const injury = z.object({ who: z.enum(ids(hurtWho)), name: line(120), what: z.string().trim().min(2, "Say what the injury was, or remove it").max(300), treatment: z.enum(ids(treatments)).default("unknown") });
/** SIA training asks for a full account of any force: what was done, why it was needed, and what followed. */
const force = z.object({ kinds: z.array(z.enum(ids(forceUsed))).min(1, "Say what force was used").max(5), by: line(200), why: z.string().trim().min(5, "Say why force was needed").max(1000), minutes: z.number().int().min(0).max(600).nullable().default(null), after: line(500) });
const held = z.object({ from: line(5), until: line(5), why: z.string().trim().min(3, "Say why they were detained").max(500), handedTo: line(160) });
const item = z.object({ name: z.string().trim().min(1, "Say what it is, or remove it").max(160), quantity: z.number().int().min(1).max(9999).default(1), /** Value of one, in pence. Null when it is not known. */ pence: z.number().int().min(0).max(100_000_000).nullable().default(null), outcome: z.enum(ids(outcomes)).default("taken") });
export const incidentDetails = z.object({
  kind: z.enum(kindIds), place: line(200), flags: z.array(z.enum(ids(flags))).max(10).default([]),
  people: z.array(person).max(20).default([]), vehicles: z.array(vehicle).max(10).default([]), items: z.array(item).max(50).default([]),
  actions: z.array(z.enum(ids(actionsTaken))).max(12).default([]), policeRef: line(60),
  /** The company's own type, with its name at the time, and the answers to its questions. */
  typeId: z.uuid().nullable().default(null), typeName: line(80), answers: z.array(z.object({ q: z.string().trim().min(1).max(200), a: z.string().trim().max(1000) })).max(30).default([]),
  injuries: z.array(injury).max(10).default([]), force: force.nullable().default(null), held: held.nullable().default(null),
  /** Where the phone was, if the person chose to add it. */
  at: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), metres: z.number().min(0).max(100_000) }).nullable().default(null),
});
/** Reports from before a part existed simply do not have it. */
export const whole = (d: IncidentDetails): IncidentDetails => ({ ...d, people: d.people ?? [], vehicles: d.vehicles ?? [], items: d.items ?? [], flags: d.flags ?? [], actions: d.actions ?? [], typeId: d.typeId ?? null, typeName: d.typeName ?? "", answers: d.answers ?? [], injuries: d.injuries ?? [], force: d.force ?? null, held: d.held ?? null, at: d.at ?? null });
export type IncidentDetails = z.output<typeof incidentDetails>;
export type Involved = IncidentDetails["people"][number];

export const money = (pence: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
/** Worth of the items with one outcome. Null when none of them has a value. */
export function worth(items: IncidentDetails["items"], outcome: IncidentDetails["items"][number]["outcome"]): number | null {
  const known = items.filter((i) => i.outcome === outcome && i.pence !== null);
  return known.length ? known.reduce((n, i) => n + i.quantity * i.pence!, 0) : null;
}
export const looks = (p: Involved) => [p.age && ages[p.age], p.build, p.clothing, p.features].filter(Boolean).join(". ");
export const kindName = (d: Pick<IncidentDetails, "kind" | "typeName">) => d.typeName || incidentKinds[d.kind];
export const heldText = (h: NonNullable<IncidentDetails["held"]>) => [h.from && `From ${h.from}`, h.until && `until ${h.until}`].filter(Boolean).join(" ");
/** What was reported, a line at a time, for documents and the history. */
export function detailLines(old: IncidentDetails): string[] {
  const d = whole(old), f = d.force, h = d.held;
  return [`Kind: ${kindName(d)}${d.typeName && d.typeName !== incidentKinds[d.kind] ? ` (${incidentKinds[d.kind]})` : ""}`, d.place && `Exact place: ${d.place}`, d.flags.length && `Also: ${d.flags.map((f) => flags[f]).join(", ")}`,
    ...d.people.map((p) => `${personRoles[p.role]}: ${[p.name || "Name not known", looks(p), p.known && "Seen before", p.contact && `Contact: ${p.contact}`].filter(Boolean).join(". ")}`),
    ...d.vehicles.map((v) => `Vehicle: ${[v.plate || "Registration not known", v.looks, v.note].filter(Boolean).join(". ")}`),
    ...d.items.map((i) => `${outcomes[i.outcome]}: ${i.quantity} x ${i.name}${i.pence === null ? "" : `, ${money(i.pence)} each`}`),
    ...d.injuries.map((i) => `Injury: ${[`${hurtWho[i.who]}${i.name ? `, ${i.name}` : ""}`, i.what, treatments[i.treatment]].join(". ")}`),
    f && `Force used: ${[f.kinds.map((k) => forceUsed[k]).join(", "), f.by && `By ${f.by}`, `Why: ${f.why}`, f.minutes !== null && `For about ${f.minutes} minute${f.minutes === 1 ? "" : "s"}`, f.after && `Afterwards: ${f.after}`].filter(Boolean).join(". ")}`,
    h && `Detained: ${[heldText(h), h.why, h.handedTo && `Handed to ${h.handedTo}`].filter(Boolean).join(". ")}`,
    ...d.answers.filter((x) => x.a).map((x) => `${x.q}: ${x.a}`),
    d.actions.length && `Action taken: ${d.actions.map((a) => actionsTaken[a]).join(", ")}`, d.policeRef && `Police reference: ${d.policeRef}`].filter((x): x is string => Boolean(x));
}
/** An incident can be written up some time later, but not from the future. Null means the time is not acceptable. */
export function incidentTime(said: string | undefined, now: Date): Date | null {
  if (!said) return now;
  const t = Date.parse(said);
  if (Number.isNaN(t) || t > now.getTime() + 10 * 60_000 || t < now.getTime() - 31 * 86_400_000) return null;
  return new Date(Math.min(t, now.getTime()));
}

/** Questions a company adds to one of its own types. */
export const questionTypes = { text: "A few words", yesno: "Yes or no", choice: "Choose from a list", number: "A number" } as const;
export const question = z.object({ q: z.string().trim().min(3, "Write the question").max(200), type: z.enum(ids(questionTypes)), required: z.boolean().default(false), options: z.array(z.string().trim().min(1).max(80)).max(20).default([]) }).refine((x) => x.type !== "choice" || x.options.length > 1, { message: "Give at least two answers to choose from", path: ["options"] });
export type Question = z.output<typeof question>;
export type IncidentType = { id: string; kind: IncidentKind; name: string; guidance: string; priority: "normal" | "high" | "critical"; questions: Question[]; needs_photo: boolean };
/** The first question that still needs an answer. */
export const unanswered = (t: Pick<IncidentType, "questions"> | null | undefined, answers: IncidentDetails["answers"]): string | null => t?.questions.find((x) => x.required && !answers.find((y) => y.q === x.q)?.a.trim())?.q ?? null;

/** What a reviewer would probably send the report back for. Only advice: nobody is stopped from sending a short report from a bad night. */
export function worthAdding(d: IncidentDetails, body: string, files: number, needsPhoto = false): string[] {
  const out: string[] = [], text = body.trim(), suspects = d.people.filter((p) => p.role === "suspect");
  if (text.length < 80) out.push("What happened, in a little more detail: what you saw, what you did, and how it ended.");
  if (["theft", "burglary"].includes(d.kind) && !d.items.length) out.push("What was taken, even if you only know roughly.");
  if (["theft", "violence", "trespass", "antisocial"].includes(d.kind) && !d.people.length) out.push("Who was involved. A description is enough.");
  if (suspects.some((p) => !p.clothing && !p.features)) out.push("What the suspect was wearing, or anything that stood out.");
  if (d.flags.includes("injured") && !d.injuries.length) out.push("Who was hurt, and how.");
  if (d.flags.includes("weapon") && !/weapon|knife|blade|bat|bottle|gun|hammer|screwdriver|machete|stick|bar\b/i.test(text)) out.push("What the weapon was, and whether it was used.");
  if (d.actions.includes("detained") && !d.held) out.push("When they were detained, why, and who they were handed to.");
  if (d.actions.includes("force") && !d.force) out.push("What force was used, and why it was needed.");
  if ((d.actions.includes("police") || d.actions.includes("attended")) && !d.policeRef) out.push("The police reference, if you were given one.");
  if (!files && (needsPhoto || d.kind === "damage" || d.kind === "hazard")) out.push("A photo.");
  return out;
}
