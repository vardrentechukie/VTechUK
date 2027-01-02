import { myQuiet } from "@/server/chat";
import { registerKinds } from "@/domain/register-kinds";
import { dateText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { PushButton, SignOut } from "@/components/live";
import { Notes } from "@/components/notes";
import { kindFields } from "@/components/kind-fields";
import { State, pounds } from "@/components/ui";
import { listDocuments } from "@/server/evidence";
import { myNotes } from "@/server/me";
import { myStatements } from "@/server/payroll";
import { signedIn } from "@/server/principal";
import { companyAddress, sharedRoot } from "@/server/passkey-place";
import { Companies } from "@/components/companies";
import { listItems } from "@/server/registers";
import { myLeave } from "@/server/people";
import { myPassport } from "@/server/vetting";
import { passportStatuses } from "@/domain/passport";
export default async function Me() {
  const p = await signedIn();
  const kinds = registerKinds.filter((k) => k.self && k.id !== "task" && (!k.module || p.has(k.module)));
  const [notes, docs, pay, ...lists] = await Promise.all([myNotes(p), listDocuments(p), p.has("payroll") ? myStatements(p) : [], ...kinds.map((k) => listItems(p, k.id, { mine: true }))]);
  const [address, root, leave, quietHours, passport] = await Promise.all([companyAddress(), sharedRoot(), p.has("people") ? myLeave(p) : null, myQuiet(p), myPassport(p)]);
  const h = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} ${n === 1 ? "hour" : "hours"}`;
  const toSign = docs.filter((d) => d.status === "published" && d.needs_signature && !d.signed);
  return <><div className="row between"><h1>{p.name}</h1><SignOut person={p.id} /></div>
    {passport && <section className={`pstatus ${passportStatuses[passport.status].tone}`} aria-label="Your workforce passport"><div><span className="small muted">Your workforce passport</span><strong>{passportStatuses[passport.status].label}</strong>{passport.reasons.length > 0 && <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18 }}>{passport.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}{passport.roles.length > 0 && <p className="small" style={{ marginTop: 6 }}>You can work as: {passport.roles.join(", ")}.</p>}{passport.nextReview && <p className="small">Next thing to renew: {dateText(passport.nextReview)}.</p>}{passport.waitingOnYou && <p className="small"><strong>Your vetting page is waiting for you.</strong> Use the link in the email we sent.</p>}</div></section>}
    <details className="panel"><summary>Quiet hours for routine alerts</summary><p className="small muted">Routine alerts wait until your quiet hours end. Anything urgent, and anything while you are on shift, still comes through.</p><ActionForm target={{ action: "me.quiet" }} submit="Save" fields={[{ name: "from", label: "From", type: "time", value: quietHours.qf?.slice(0, 5) ?? "" }, { name: "to", label: "Until", type: "time", value: quietHours.qt?.slice(0, 5) ?? "" }]} /></details>
    {toSign.length > 0 && <section className="panel m-lilac tint stack"><h2>To read and sign</h2>{toSign.map((d) => <a key={d.id} className="strong" href={`/field/documents/${d.id}`}>{d.title}</a>)}</section>}
    <section className="panel flush"><h2>Notifications</h2>{process.env.VAPID_PUBLIC_KEY && <div style={{ padding: "0 20px 12px" }}><PushButton publicKey={process.env.VAPID_PUBLIC_KEY} /></div>}<Notes notes={notes.slice(0, 12)} /></section>
    {leave && <section className="panel holiday"><h2>Your holiday</h2><div className="holiday-left"><strong>{h(leave.remainingHours)}</strong><span>left to book, {leave.year}</span></div>
      <span className="duty-bar"><i style={{ width: `${leave.entitlementHours ? Math.min(100, Math.round(((leave.approvedHours + leave.pendingHours) / leave.entitlementHours) * 100)) : 0}%` }} /></span>
      <dl className="facts"><dt>Entitled to</dt><dd>{h(leave.entitlementHours)}</dd><dt>Approved</dt><dd>{h(leave.approvedHours)}</dd><dt>Waiting for a decision</dt><dd>{h(leave.pendingHours)}</dd></dl>
      <p className="small muted">{leave.basis}. {leave.note}</p><a className="btn soft" href="#leave">Ask for leave</a></section>}
    <Companies root={root} here={address ? { slug: p.organisationSlug, name: p.organisationName, url: address } : null} />
    <a className="panel strong" href="/field/shifts">Your shifts</a><a className="panel strong" href="/field/security">Your sign-in</a><a className="panel strong" href="/field/help">Help</a><a className="panel strong" href="/notice">How your information is used</a>
    {kinds.map((k, i) => (lists[i].length > 0 || k.self === "create") && <details key={k.id} id={k.id} className="panel"><summary>{k.plural}{lists[i].length > 0 && ` (${lists[i].length})`}</summary><div className="stack">
      {lists[i].map((x) => <div key={x.id} className="row between"><span>{x.title}{x.expires_on && <span className="small muted" style={{ display: "block" }}>{k.expiry} {dateText(x.expires_on)}</span>}{x.data.startDate && <span className="small muted" style={{ display: "block" }}>{dateText(String(x.data.startDate))}</span>}{x.data.answer && <span className="small pre" style={{ display: "block" }}><b>Answer:</b> {String(x.data.answer)}</span>}</span><State is={x.status} kind={k} /></div>)}
      {k.self === "create" && <><h3>Add {k.label.toLowerCase()}</h3>{k.note && <p className="small muted">{k.note}</p>}<ActionForm target={{ action: "item.create" }} extra={{ kind: k.id }} submit="Send" saved="Sent" fields={kindFields({ ...k, fields: k.fields.filter((f) => !f.office) })} /></>}</div></details>)}
    {pay.length > 0 && <section className="panel flush"><h2>Pay statements</h2><ul className="list">{pay.map((r) => <li key={r.id}><a href={`/api/files/statement/${r.id}/me`}>{dateText(r.period_start)} to {dateText(r.period_end)}</a><span>{pounds(r.gross)} gross</span></li>)}</ul></section>}
    {docs.length > 0 && <section className="panel flush"><h2>Documents</h2><ul className="list">{docs.filter((d) => d.status === "published").map((d) => <li key={d.id}><a href={`/field/documents/${d.id}`}>{d.title}</a><span className="small muted">{d.signed ? "Signed" : d.category}</span></li>)}</ul></section>}</>;
}
