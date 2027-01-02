import type { Metadata } from "next";
import { PrintButton } from "@/components/tags";
import { SiaPanel } from "@/components/passport-tabs";
import { Head, Panel } from "@/components/ui";
import { passportStatuses, siteSentence } from "@/domain/passport";
import { dateText, whenText } from "@/domain/time";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { auditReport } from "@/server/vetting";
export const metadata: Metadata = { title: "Vetting audit report" };
/** One person's evidence trail, in order, to print or save as a PDF for an auditor or a client's assessor. Documents themselves are not included. */
export default async function Report({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), r = await orNotFound(auditReport(p, (await params).id)), pp = r.loaded.passport;
  return <><Head title={`Vetting audit report: ${r.x.display_name}`} actions={<a className="btn soft no-print" href={`/office/people/${r.x.id}?tab=vetting`}>Back</a>}>{p.organisationName}. Prepared {whenText(r.at)} by {p.name}. Made from the records as they stand; nothing was typed for this report.</Head>
    <div className="page stack">
      <Panel title="Where they stand"><p><strong>{passportStatuses[pp.status].label}.</strong> {pp.summary}</p><dl className="facts" style={{ marginTop: 10 }}><dt>Screening template</dt><dd>{r.loaded.facts.template?.name ?? "None"}</dd><dt>Eligible roles</dt><dd>{pp.eligibleRoles.join(", ") || "None"}</dd><dt>Restrictions</dt><dd>{pp.restrictions.join("; ") || "None"}</dd><dt>Next review</dt><dd>{pp.nextReview ? dateText(pp.nextReview) : "None due"}</dd></dl>
        <ul className="stack" style={{ gap: 4, marginTop: 10 }}>{pp.sites.map((s) => <li key={s.id} className="small">{siteSentence(s.name, s)}</li>)}</ul></Panel>
      <SiaPanel sia={pp.sia} />
      <Panel title="Vetting case"><table><thead><tr><th>Step</th><th>State</th><th>Detail</th></tr></thead><tbody>{r.steps.map((s) => <tr key={s.id}><td>{s.label}</td><td>{s.state.replace("_", " ")}</td><td>{s.detail}{s.ownerName ? `. Owner: ${s.ownerName}` : ""}</td></tr>)}</tbody></table><p className="small" style={{ marginTop: 8 }}>{r.refLine}. {r.approvals.length ? `Approved by ${r.approvals.join(" and ")}.` : "Not yet approved."}</p></Panel>
      <Panel title="Records and their history"><table><thead><tr><th>When</th><th>Record</th><th>Became</th><th>Who</th><th>Note</th></tr></thead><tbody>{r.versions.map((v, i) => <tr key={i}><td>{whenText(v.created_at)}</td><td>{v.reference} {v.title}</td><td>{v.status}</td><td>{v.who ?? "Automatic"}</td><td>{v.reason}</td></tr>)}</tbody></table></Panel>
      {r.checks.length > 0 && <Panel title="SIA register checks"><table><thead><tr><th>When</th><th>Licence</th><th>Result</th><th>Who</th></tr></thead><tbody>{r.checks.map((c, i) => <tr key={i}><td>{whenText(c.checked_at)}</td><td>{c.title}</td><td>{c.result === "active" ? "Active" : "Not active"}</td><td>{c.who}</td></tr>)}</tbody></table></Panel>}
      <Panel title="Employment and address history"><table><thead><tr><th>From</th><th>To</th><th>What</th><th>Checked</th></tr></thead><tbody>{r.employment.map((e) => <tr key={e.id}><td>{dateText(e.from)}</td><td>{dateText(e.to)}</td><td>{e.activity}: {e.detail}</td><td>{e.verifier ?? "Not yet"}</td></tr>)}{r.addresses.map((a) => <tr key={a.id}><td>{dateText(a.from)}</td><td>{a.to ? dateText(a.to) : "Now"}</td><td>Lived at {String(a.address).split(",").slice(-1)[0]}{a.postcode ? ` (${String(a.postcode).split(" ")[0]})` : ""}</td><td>{a.verifier ?? "Not yet"}</td></tr>)}</tbody></table><p className="small muted" style={{ marginTop: 6 }}>Addresses are shown by town and postcode area only.</p></Panel>
      <Panel title="Things flagged and how they were decided"><table><thead><tr><th>Issue</th><th>Decision</th><th>Who and when</th><th>Reason</th></tr></thead><tbody>{r.exceptions.map((e) => <tr key={e.id}><td>{e.issue}</td><td>{e.status}</td><td>{e.reviewer ? `${e.reviewer}, ${whenText(e.decided_at)}` : ""}</td><td>{e.reason}</td></tr>)}</tbody></table></Panel>
      <Panel title="Documents"><table><thead><tr><th>Document</th><th>Sent</th><th>State</th><th>Reviewed by</th></tr></thead><tbody>{r.files.map((f) => <tr key={f.id}><td>{f.doc_type}</td><td>{whenText(f.created_at)}</td><td>{f.status}</td><td>{f.reviewer ?? ""}</td></tr>)}</tbody></table></Panel>
      {r.assists.length > 0 && <Panel title="Assistant suggestions and decisions"><table><thead><tr><th>When</th><th>What</th><th>Written by</th><th>Decision</th></tr></thead><tbody>{r.assists.map((a, i) => <tr key={i}><td>{whenText(a.created_at)}</td><td>{a.kind}</td><td>{a.written_by === "assistant" ? "AI assistant" : "Rules"}</td><td>{a.decision ? `${a.decision} by ${a.decided}${a.reason ? `: ${a.reason}` : ""}` : "Not decided"}</td></tr>)}</tbody></table></Panel>}
      <Panel title="Case history"><table><thead><tr><th>When</th><th>What</th><th>By</th></tr></thead><tbody>{r.events.map((e, i) => <tr key={i}><td>{whenText(e.created_at)}</td><td>{e.what}{e.detail?.reason ? `: ${e.detail.reason}` : ""}</td><td>{e.by_candidate ? "Them" : e.actor ?? "Automatic"}</td></tr>)}</tbody></table></Panel>
      <p className="no-print"><PrintButton label="Print or save as PDF" /></p>
    </div></>;
}
