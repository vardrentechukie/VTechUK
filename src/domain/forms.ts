import { z } from "zod";

/**
 * Inspection and site check forms a company builds itself. Each question can say what a good answer is: a yes or no that passes, a number
 * within limits, or choices that count as a problem. A form sent with problems goes to the site's supervisors, and the client can see and
 * sign off the ones the company shares with them.
 */
export const formQuestionTypes = { yesno: "Yes or no", number: "A number", choice: "Choose from a list", text: "A few words" } as const;
type QType = keyof typeof formQuestionTypes;
const opt = z.union([z.literal("").transform(() => null), z.coerce.number().min(-100000).max(100000)]).nullish().transform((v) => v ?? null);
export const formQuestion = z.object({
  q: z.string().trim().min(3, "Write the question").max(200),
  type: z.enum(Object.keys(formQuestionTypes) as [QType, ...QType[]]),
  required: z.boolean().default(true),
  options: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  /** Yes or no: the answer that is all right. Empty means either is. */
  pass: z.enum(["yes", "no", ""]).default(""),
  min: opt, max: opt, unit: z.string().trim().max(20).default(""),
  /** Choices that mean something is wrong. */
  fail: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
}).refine((x) => x.type !== "choice" || x.options.length > 1, { message: "Give at least two answers to choose from", path: ["options"] })
  .refine((x) => x.min === null || x.max === null || x.min <= x.max, { message: "The lowest must not be above the highest", path: ["min"] });
export type FormQuestion = z.output<typeof formQuestion>;
export type Answer = { q: string; a: string };
export type Problem = { q: string; a: string; why: string };

/** The first question that must be answered and is not. */
export const unansweredIn = (questions: readonly FormQuestion[], answers: readonly Answer[]) => questions.find((x) => x.required && !answers.find((y) => y.q === x.q)?.a.trim())?.q ?? null;

/** Answers that are not what the form says is all right, and an answer that is not one it accepts. */
export function check(questions: readonly FormQuestion[], answers: readonly Answer[]): { problems: Problem[]; invalid: string | null; checks: number } {
  const problems: Problem[] = [];
  let checks = 0;
  for (const x of questions) {
    const a = answers.find((y) => y.q === x.q)?.a.trim() ?? "";
    const judged = (x.type === "yesno" && x.pass) || (x.type === "number" && (x.min !== null || x.max !== null)) || (x.type === "choice" && x.fail.length > 0);
    if (judged) checks += 1;
    if (!a) continue;
    if (x.type === "yesno") {
      if (!["yes", "no"].includes(a.toLowerCase())) return { problems, invalid: x.q, checks };
      if (x.pass && a.toLowerCase() !== x.pass) problems.push({ q: x.q, a, why: `Expected ${x.pass === "yes" ? "Yes" : "No"}` });
    } else if (x.type === "number") {
      const n = Number(a);
      if (!/^-?\d+(\.\d+)?$/.test(a) || !Number.isFinite(n)) return { problems, invalid: x.q, checks };
      if (x.min !== null && n < x.min) problems.push({ q: x.q, a, why: `Below ${x.min}${x.unit ? ` ${x.unit}` : ""}` });
      else if (x.max !== null && n > x.max) problems.push({ q: x.q, a, why: `Above ${x.max}${x.unit ? ` ${x.unit}` : ""}` });
    } else if (x.type === "choice") {
      if (!x.options.includes(a)) return { problems, invalid: x.q, checks };
      if (x.fail.includes(a)) problems.push({ q: x.q, a, why: "Marked as a problem" });
    }
  }
  return { problems, invalid: null, checks };
}

/** What a sent form keeps: the form's name and questions as they were, the answers, and what was wrong. */
export type SentForm = { templateId: string; name: string; answers: Answer[]; problems: Problem[]; checks: number; signedOff?: { by: string; at: string; note: string } };

/** Common forms to start from, so nobody begins with an empty page. */
export const starterForms: { name: string; questions: Partial<FormQuestion>[] }[] = [
  { name: "Lock-up check", questions: [{ q: "Are all external doors locked?", type: "yesno", pass: "yes" }, { q: "Are all windows shut?", type: "yesno", pass: "yes" }, { q: "Is the intruder alarm set?", type: "yesno", pass: "yes" }, { q: "Are lights off where they should be?", type: "yesno", pass: "yes" }, { q: "Anything else to report?", type: "text", required: false }] },
  { name: "Fire safety walk", questions: [{ q: "Are fire exits clear?", type: "yesno", pass: "yes" }, { q: "Are fire doors shut and undamaged?", type: "yesno", pass: "yes" }, { q: "Are extinguishers in place and in date?", type: "yesno", pass: "yes" }, { q: "Fire alarm panel", type: "choice", options: ["Normal", "Fault showing", "Alarm showing"], fail: ["Fault showing", "Alarm showing"] }] },
  { name: "Plant room check", questions: [{ q: "Temperature", type: "number", min: 5, max: 30, unit: "°C" }, { q: "Any leaks?", type: "yesno", pass: "no" }, { q: "Condition of the plant", type: "choice", options: ["Good", "Needs attention", "Not working"], fail: ["Needs attention", "Not working"] }] },
];
