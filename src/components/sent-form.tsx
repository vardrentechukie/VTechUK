import type { SentForm } from "@/domain/forms";
import { whenText } from "@/domain/time";
/** A sent form: every answer, with the ones that were not all right marked, and who signed it off. */
export function SentFormView({ form }: { form: SentForm }) {
  const bad = new Map(form.problems.map((x) => [x.q, x.why]));
  return <div className="stack" style={{ gap: 10 }}>
    <p className={`note ${form.problems.length ? "bad" : "good"}`}>{form.problems.length ? `${form.problems.length} ${form.problems.length === 1 ? "problem" : "problems"} found` : form.checks ? "Every check was all right." : "Sent."}</p>
    <dl className="facts">{form.answers.map((a) => <div key={a.q} style={{ display: "contents" }}><dt>{a.q}</dt><dd>{bad.has(a.q) ? <><strong className="loss">{a.a}</strong> <span className="small muted">{bad.get(a.q)}</span></> : a.a}</dd></div>)}</dl>
    {form.signedOff && <p className="small muted">Signed off by {form.signedOff.by}, {whenText(form.signedOff.at)}{form.signedOff.note ? `: ${form.signedOff.note}` : ""}.</p>}
  </div>;
}
