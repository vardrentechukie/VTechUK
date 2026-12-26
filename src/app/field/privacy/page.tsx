import type { Metadata } from "next";
import { requestKinds, type RequestKind } from "@/domain/privacy";
import { dateText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { inTenant } from "@/server/action";
import { signedIn } from "@/server/principal";
import { myRequests } from "@/server/privacy";
import { published } from "@/server/vardren";
export const metadata: Metadata = { title: "Your information" };
const yours = (k: RequestKind) => requestKinds[k].replace("their information", "your information").replace("Objects", "Object");
export default async function Mine() {
  const p = await signedIn(), mine = await inTenant(p, ({ db }) => myRequests(db, p)), notice = String(p.settings.privacyNotice ?? ""), own = await published();
  return <><h1>Your information</h1><section className="panel stack"><h2>What is kept about you</h2><p>{p.organisationName} decides what is recorded here and why. That includes your contact details, papers, shifts, reports, and messages. Your location is used only when you start a shift, when only your distance from the site is kept, when you call for help, and when you choose to add it to a report. You are not followed in between.</p>{notice ? <p><a href={notice} target="_blank" rel="noreferrer">Read their privacy notice</a></p> : <p className="muted">Ask them for their privacy notice. It says why they keep it and for how long.</p>}{own && <p className="small"><a href="/privacy">How Vardren looks after it for them</a></p>}</section>
    {mine.length > 0 && <section className="panel flush"><h2>What you asked for</h2><ul className="list">{mine.map((r) => <li key={r.id}><span><strong>{yours(r.kind)}</strong><span className="small muted" style={{ display: "block" }}>{r.reference}. {r.status === "open" ? `They should answer by ${dateText(r.due_on)}` : "Answered"}</span>{r.status !== "open" && r.outcome && <span className="small pre" style={{ display: "block" }}>{r.outcome}</span>}</span><span className={`state ${r.status === "open" ? "warn" : "good"}`}>{r.status === "open" ? "Waiting" : r.status === "done" ? "Done" : "Refused"}</span></li>)}</ul></section>}
    <section className="panel stack"><h2>Ask for something</h2><ActionForm target={{ action: "privacy.ask" }} submit="Send" saved="Sent. Only administrators are told." fields={[{ name: "kind", label: "What do you want?", type: "select", required: true, options: (Object.keys(requestKinds) as RequestKind[]).map((value) => ({ value, label: yours(value) })) }, { name: "detail", label: "Anything they need to know", type: "long" }]} /><p className="small muted">They have a month to answer. If you are not happy with it, you can complain to the Information Commissioner’s Office on 0303 123 1113.</p></section></>;
}
