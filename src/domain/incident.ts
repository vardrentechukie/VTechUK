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
export const actionsTaken = { police: "Police called", attended: "Police attended", ambulance: "Ambulance called", fire: "Fire service called", cctv: "CCTV saved", left: "Asked to leave", detained: "Person detained", manager: "Site manager told", secured: "Area made safe" } as const;
const ids = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
const line = (max: number) => z.string().trim().max(max).default("");

const person = z.object({ role: z.enum(ids(personRoles)), name: line(120), age: z.enum(ids(ages)).or(z.literal("")).default(""), build: line(160), clothing: line(300), features: line(300), contact: line(160), known: z.boolean().default(false) })
  .refine((p) => p.name || p.age || p.build || p.clothing || p.features, { message: "Say something about this person, or remove them", path: ["name"] });
const vehicle = z.object({ plate: line(16).transform((s) => s.toUpperCase().replace(/\s+/g, " ")), looks: line(200), note: line(300) }).refine((v) => v.plate || v.looks, { message: "Give the registration or say what it looks like, or remove it", path: ["plate"] });
const item = z.object({ name: z.string().trim().min(1, "Say what it is, or remove it").max(160), quantity: z.number().int().min(1).max(9999).default(1), /** Value of one, in pence. Null when it is not known. */ pence: z.number().int().min(0).max(100_000_000).nullable().default(null), outcome: z.enum(ids(outcomes)).default("taken") });
export const incidentDetails = z.object({
  kind: z.enum(kindIds), place: line(200), flags: z.array(z.enum(ids(flags))).max(10).default([]),
  people: z.array(person).max(20).default([]), vehicles: z.array(vehicle).max(10).default([]), items: z.array(item).max(50).default([]),
  actions: z.array(z.enum(ids(actionsTaken))).max(12).default([]), policeRef: line(60),
});
export type IncidentDetails = z.output<typeof incidentDetails>;
export type Involved = IncidentDetails["people"][number];

export const money = (pence: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
/** Worth of the items with one outcome. Null when none of them has a value. */
export function worth(items: IncidentDetails["items"], outcome: IncidentDetails["items"][number]["outcome"]): number | null {
  const known = items.filter((i) => i.outcome === outcome && i.pence !== null);
  return known.length ? known.reduce((n, i) => n + i.quantity * i.pence!, 0) : null;
}
export const looks = (p: Involved) => [p.age && ages[p.age], p.build, p.clothing, p.features].filter(Boolean).join(". ");
/** What was reported, a line at a time, for documents and the history. */
export function detailLines(d: IncidentDetails): string[] {
  return [`Kind: ${incidentKinds[d.kind]}`, d.place && `Exact place: ${d.place}`, d.flags.length && `Also: ${d.flags.map((f) => flags[f]).join(", ")}`,
    ...d.people.map((p) => `${personRoles[p.role]}: ${[p.name || "Name not known", looks(p), p.known && "Seen before", p.contact && `Contact: ${p.contact}`].filter(Boolean).join(". ")}`),
    ...d.vehicles.map((v) => `Vehicle: ${[v.plate || "Registration not known", v.looks, v.note].filter(Boolean).join(". ")}`),
    ...d.items.map((i) => `${outcomes[i.outcome]}: ${i.quantity} x ${i.name}${i.pence === null ? "" : `, ${money(i.pence)} each`}`),
    d.actions.length && `Action taken: ${d.actions.map((a) => actionsTaken[a]).join(", ")}`, d.policeRef && `Police reference: ${d.policeRef}`].filter((x): x is string => Boolean(x));
}
/** An incident can be written up some time later, but not from the future. Null means the time is not acceptable. */
export function incidentTime(said: string | undefined, now: Date): Date | null {
  if (!said) return now;
  const t = Date.parse(said);
  if (Number.isNaN(t) || t > now.getTime() + 10 * 60_000 || t < now.getTime() - 31 * 86_400_000) return null;
  return new Date(Math.min(t, now.getTime()));
}
