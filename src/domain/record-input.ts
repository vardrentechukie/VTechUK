import { z } from "zod";

/** The record types the field and office shells can create. */
export const recordTypes = ["incident", "notebook_entry", "lone_worker_check", "patrol_checkpoint", "form_submission"] as const;
export type RecordType = (typeof recordTypes)[number];

export const referencePrefix: Record<RecordType, string> = {
  incident: "INC",
  notebook_entry: "NB",
  lone_worker_check: "LW",
  patrol_checkpoint: "PT",
  form_submission: "FRM",
};

export const createRecordInput = z
  .object({
    type: z.enum(recordTypes),
    siteId: z.uuid().nullable(),
    title: z.string().trim().min(3, "Give a short title").max(160),
    body: z.string().max(10_000).default(""),
    /** Required for lone-worker checks: the interval in minutes until the next check-in. */
    checkInMinutes: z.number().int().min(5).max(720).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.type === "lone_worker_check" && value.checkInMinutes === undefined) {
      ctx.addIssue({ code: "custom", path: ["checkInMinutes"], message: "Choose the check-in interval" });
    }
  });
export type CreateRecordInput = z.infer<typeof createRecordInput>;

export const amendRecordInput = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().max(10_000),
  reason: z.string().trim().min(5, "Say why the record is being changed").max(500),
});
export type AmendRecordInput = z.infer<typeof amendRecordInput>;

export const transitionInput = z.object({
  to: z.enum(["pending", "approved", "rejected", "resolved", "locked", "archived", "draft"]),
});
