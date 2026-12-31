import { z } from "zod";
import { incidentDetails } from "./incident.ts";
import type { RecordStatus } from "./lifecycle.ts";

type TypeDef = { label: string; plural: string; prefix: string; initial: RecordStatus; sensitivity?: "medical" | "intelligence"; tint: string; field?: string; hint: string };

/** Entries written as contemporaneous notes (notebook, occurrence book, control log) lock as soon as they are saved. */
export const recordTypeDefs = {
  incident: { label: "Incident", plural: "Incidents", prefix: "INC", initial: "pending", tint: "peach", field: "Report an incident", hint: "What happened, where, who was involved, and what you did." },
  occurrence: { label: "Occurrence", plural: "Occurrence book", prefix: "OCC", initial: "locked", tint: "ice", field: "Occurrence book entry", hint: "Anything worth recording on this shift." },
  notebook_entry: { label: "Notebook entry", plural: "Notebooks", prefix: "NB", initial: "locked", tint: "lavender", field: "Notebook entry", hint: "Your own notes, written at the time. They lock when saved." },
  statement: { label: "Statement", plural: "Statements", prefix: "STM", initial: "pending", tint: "lilac", field: "Write a statement", hint: "In your own words: only what you saw, heard and did." },
  medical: { label: "Medical report", plural: "Medical reports", prefix: "MED", initial: "pending", sensitivity: "medical", tint: "mint", field: "Medical report", hint: "Only people cleared for medical records can read this." },
  intelligence: { label: "Intelligence report", plural: "Intelligence reports", prefix: "INT", initial: "pending", sensitivity: "intelligence", tint: "grey", field: "Intelligence report", hint: "Only people cleared for intelligence can read this." },
  form_submission: { label: "Site check", plural: "Site checks", prefix: "FRM", initial: "pending", tint: "ice", field: "Site check form", hint: "Doors, alarms, lighting, fire exits, and anything needing repair." },
  lone_worker_check: { label: "Lone-worker check", plural: "Lone-worker checks", prefix: "LW", initial: "active", tint: "mint", hint: "" },
  assistance_request: { label: "Assistance request", plural: "Assistance requests", prefix: "AST", initial: "active", tint: "peach", hint: "" },
  handover: { label: "Shift handover", plural: "Handovers", prefix: "HND", initial: "pending", tint: "grey", hint: "Open incidents, people still out, and what the next controller must do." },
  control_note: { label: "Control log entry", plural: "Control log", prefix: "CTL", initial: "locked", tint: "grey", hint: "" },
} as const satisfies Record<string, TypeDef>;

export type RecordType = keyof typeof recordTypeDefs;
export const recordTypes = Object.keys(recordTypeDefs) as [RecordType, ...RecordType[]];
export const typeDef = (type: string): TypeDef => recordTypeDefs[type as RecordType] ?? recordTypeDefs.incident;

export const createRecordInput = z
  .object({
    /** Made on the device, so sending the same entry twice after losing signal stores it once. */
    id: z.uuid(),
    type: z.enum(recordTypes),
    siteId: z.uuid().nullable().default(null),
    title: z.string().trim().min(3, "Give a short title").max(160),
    body: z.string().trim().max(20_000).default(""),
    priority: z.enum(["normal", "high", "critical"]).default("normal"),
    occurredAt: z.iso.datetime().optional(),
    checkInMinutes: z.coerce.number().int().min(5).max(720).optional(),
    draft: z.boolean().default(false),
    /** Assistance only: help is needed, but a call or a ringing phone would make things worse. */
    discreet: z.boolean().default(false),
    grading: z.object({ source: z.enum(["1", "2", "3"]), information: z.enum(["A", "B", "C", "D", "E"]), handling: z.enum(["P", "C"]) }).optional(),
    /** Incidents only: the kind, the people, vehicles and items, and what was done. */
    details: incidentDetails.optional(),
    /** Site checks only: one of the company's own forms, and the answers. */
    form: z.object({ templateId: z.uuid(), answers: z.array(z.object({ q: z.string().trim().min(1).max(200), a: z.string().trim().max(1000) })).max(60).default([]) }).optional(),
    /** Something written about another record, such as a statement about an incident. The two are linked. */
    aboutId: z.uuid().optional(),
    /** A formal witness statement: the writer's typed name under the legal declaration. */
    declaration: z.object({ agree: z.boolean(), name: z.string().trim().max(120) }).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === "intelligence" && !value.grading) ctx.addIssue({ code: "custom", path: ["grading.source"], message: "Grade the source, the information and the handling" });
    if (value.declaration?.agree && value.declaration.name.length < 3) ctx.addIssue({ code: "custom", path: ["declaration.name"], message: "Type your full name to sign the declaration" });
    if (value.type === "lone_worker_check" && value.checkInMinutes === undefined) ctx.addIssue({ code: "custom", path: ["checkInMinutes"], message: "Choose the check-in interval" });
  });

export const amendRecordInput = z.object({
  id: z.uuid(),
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().max(20_000),
  /** The parts of an incident. Left out, they stay as they are. */
  details: incidentDetails.optional(),
  reason: z.string().trim().min(5, "Say why the record is being changed").max(500),
});

/** When something happened, as told by the device. Never in the future, and never more than three days back. */
export function acceptedTime(deviceTime: string | undefined, now: Date): Date {
  const t = deviceTime ? new Date(deviceTime).getTime() : now.getTime();
  return new Date(Math.min(Math.max(t, now.getTime() - 3 * 86_400_000), now.getTime()));
}
