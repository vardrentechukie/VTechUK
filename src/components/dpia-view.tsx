import type { Notice } from "@/domain/data-protection";
import { bandWords, riskBand, score, type Dpia } from "@/domain/dpia";

const Band = ({ v }: { v: [number, number] }) => { const n = score(v), [w, tone] = bandWords[riskBand(n)]; return <span className={`state ${tone}`}>{v[0]}×{v[1]} = {n}, {w.toLowerCase()}</span>; };

/** The notice, as everyone sees it. */
export const NoticeView = ({ n }: { n: Notice }) => <div className="stack" style={{ gap: 14 }}><p>{n.summary}</p>{n.sections.map((s) => <section key={s.h}><h3 style={{ marginBottom: 6 }}>{s.h}</h3>{s.p.map((x, i) => <p key={i} style={{ marginBottom: 6 }}>{x}</p>)}</section>)}</div>;

/** The full DPIA, or only its summary and risk register. Prints as a document. */
export function DpiaView({ d, approved, summary = false }: { d: Dpia; approved: { on: string; by: string } | null; summary?: boolean }) {
  const sections = summary ? d.sections.filter((s) => ["overview", "proportionality"].includes(s.id)) : d.sections;
  return <article className="dpia-doc stack" style={{ gap: 18 }}>
    <header><p className="small muted">{d.id}</p><h2 style={{ margin: "4px 0" }}>{d.title}</h2>
      {approved ? <p><span className="state good">Approved {approved.on}</span> <span className="small muted">by {approved.by}</span></p> : <p className="note warnbox"><strong>Draft.</strong> Not approved until an administrator records a review here, and the company's legal details and ICO number are filled in.</p>}
      <p className="small muted">Assessed {d.assessed}. Next review by {d.nextReview}, or sooner if anything below changes.</p></header>
    {!summary && <div className="scroll"><table><tbody>{d.control.map(([k, v]) => <tr key={k}><th style={{ textAlign: "left", width: "28%" }}>{k}</th><td>{v}</td></tr>)}</tbody></table></div>}
    {sections.map((s) => <section key={s.id} id={s.id}><h3>{s.h}</h3>{s.p?.map((x, i) => <p key={i}>{x}</p>)}{s.list && <ul>{s.list.map((x) => <li key={x}>{x}</li>)}</ul>}
      {s.table && <div className="scroll"><table><thead><tr>{s.table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{s.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>}</section>)}
    <section id="risks"><h3>8. Risk register</h3><p className="small muted">Likelihood 1 to 5 times impact 1 to 5, before and after the measures.</p>
      <div className="scroll"><table className="risk-table"><thead><tr><th>ID</th><th>Risk</th><th>Before</th><th>Measures</th><th>After</th><th>Owner</th></tr></thead>
        <tbody>{d.risks.map((r) => <tr key={r.id}><td className="mono">{r.id}</td><td>{r.risk}</td><td><Band v={r.inherent} /></td><td className="small">{r.mitigations}</td><td><Band v={r.residual} /></td><td className="small">{r.owner}</td></tr>)}</tbody></table></div>
      <p className="small">Every risk falls to low once the measures are in place. No prior consultation with the ICO under article 36 is needed while that holds.</p></section>
    {!summary && <section><h3>Reasons to look at it again</h3><ul>{d.triggers.map((t) => <li key={t}>{t}</li>)}</ul></section>}
  </article>;
}
