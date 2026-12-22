/**
 * Interview plans: the questions every candidate for a role is asked. A plan may be drafted by Theo, but a draft is only ever a draft:
 * a person must read every question and confirm it before it can be used, and nothing here scores, ranks or recommends a candidate.
 * Theo sees the vacancy only, never a candidate. Pure and deterministic.
 */
export const COMPETENCIES = ["Experience and knowledge", "Communication", "Judgement and decision-making", "Customer service and conflict management", "Reliability and integrity", "Safety and compliance", "Teamwork"] as const;
export type Question = { competency: string; question: string; lookFor: string };

export const MIN_QUESTIONS = 3;
export const MAX_QUESTIONS = 12;

/** Questions that would seek information about protected characteristics or personal circumstances. A draft containing one is refused outright. */
const OFF_LIMITS = [
  /\b(how old|your age|date of birth|born in|year of birth)\b/i,
  /\b(married|marital|single|divorced|partner|spouse|husband|wife|boyfriend|girlfriend)\b/i,
  /\b(pregnan\w*|maternity|plan(ning)? (to have|a) (children|family|baby)|have (any )?(children|kids)|childcare|family plans)\b/i,
  /\b(religio\w*|church|mosque|temple|faith|belief|pray\w*)\b/i,
  /\b(ethnic\w*|race|racial|skin colour|where (are|were) you (really )?from|nationality|country of origin|accent)\b/i,
  /\b(disab\w*|(health|medical) conditions?|illness(es)?|medications?|mental health|long[- ]term sick\w*)\b/i,
  /\b(sexual orientation|gay|lesbian|bisexual|trans(gender)?|gender identity|sex life)\b/i,
  /\b(political|trade union|union member\w*)\b/i,
  /\b(criminal record|convictions?|arrest\w*|cautions?)\b/i,
];

export type Validation = { ok: true; questions: Question[] } | { ok: false; problems: string[] };

const clean = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

export function validateQuestions(raw: unknown): Validation {
  const problems: string[] = [];
  const list = Array.isArray(raw) ? raw : [];
  if (list.length < MIN_QUESTIONS || list.length > MAX_QUESTIONS) problems.push(`Give between ${MIN_QUESTIONS} and ${MAX_QUESTIONS} questions.`);
  const questions: Question[] = [];
  const seen = new Set<string>();
  list.slice(0, MAX_QUESTIONS).forEach((item, i) => {
    const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const q: Question = { competency: clean(o.competency, 60), question: clean(o.question, 400), lookFor: clean(o.lookFor, 400) };
    const at = `Question ${i + 1}`;
    if (!(COMPETENCIES as readonly string[]).includes(q.competency)) problems.push(`${at}: competency must be one of ${COMPETENCIES.join(", ")}.`);
    if (q.question.length < 15) problems.push(`${at}: the question is missing or too short.`);
    if (q.lookFor.length < 10) problems.push(`${at}: say what a good answer shows (lookFor).`);
    if (OFF_LIMITS.some((pattern) => pattern.test(`${q.question} ${q.lookFor}`))) problems.push(`${at}: it touches a personal characteristic or circumstance. Ask only about the job.`);
    const key = q.question.toLowerCase();
    if (seen.has(key)) problems.push(`${at}: it repeats an earlier question.`); else seen.add(key);
    questions.push(q);
  });
  return problems.length ? { ok: false, problems: problems.slice(0, 8) } : { ok: true, questions };
}

/** The stored, human-readable form: one block per question. */
export function formatQuestions(questions: Question[]): string {
  return questions.map((q, i) => `${i + 1}. [${q.competency}] ${q.question}\n   A good answer shows: ${q.lookFor}`).join("\n\n");
}

/** What must be true before a plan can be approved for use. */
export function planApprovalBlockers(data: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof data.questions !== "string" || data.questions.trim().length < 30) out.push("the interview questions");
  if (data.reviewConfirmed !== true) out.push("your confirmation that you have read every question and that each is about the job and suitable for every candidate");
  return out;
}
