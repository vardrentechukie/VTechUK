import { longestBy, requestKinds, type RequestKind } from "@/domain/privacy";
import { dateText, localParts, whenText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { Head, Panel } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { privacyRequest } from "@/server/privacy";
const steps: Record<RequestKind, string[]> = {
  copy: ["If you are not sure who is asking, check. Do not ask for more proof than you need.", "Collect what you hold: here, and in email, CCTV, paper and phones.", "Take out other people’s details, unless they agree or it is reasonable to leave them in.", "Send it safely, with why you hold it, who sees it, how long you keep it and their rights."],
  correct: ["Find what they mean, and check who is right.", "Correct it. Vardren keeps what it said before in the history.", "If you do not agree, say why, and add a note of what they say."],
  erase: ["Decide whether you still need it: for a contract, a claim, a crime or a legal duty. If you do, you can refuse, and must say why.", "If not, use Find someone’s information to take their details out.", "Tell anyone you shared it with."],
  limit: ["Stop using it until this is settled. Files can be put out of use on their own page.", "Tell them before you start using it again."],
  object: ["Stop, unless you have a strong reason that outweighs theirs, or need it for a legal claim.", "Tell them what you decided and why."],
  complaint: ["Tell them you have it, within 30 days.", "Look into it without delay, and keep them up to date.", "Tell them what you found, and that they can go to the ICO at ico.org.uk or on 0303 123 1113."],
};
export default async function Request({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), r = await orNotFound(privacyRequest(p, (await params).id)), today = localParts(new Date()).date, late = r.status === "open" && r.due_on < today;
  return <><Head title={requestKinds[r.kind]} code={r.reference} actions={<>{r.person_id && r.kind === "copy" && <a className="btn quiet" href={`/api/files/person/${r.person_id}`}>Make their copy</a>}<a className="btn" href={`/office/privacy/find?for=${r.id}`}>Find their information</a></>}>Asked by {r.who} on {dateText(r.received_on)}. <span className={late ? "wrong" : ""}>{r.status === "open" ? `${r.kind === "complaint" ? "Acknowledge" : "Answer"} by ${dateText(r.due_on)}${late ? ", which has passed" : ""}.` : `${r.status === "done" ? "Answered" : "Refused"} ${whenText(r.ended_at!)}.`}</span></Head><div className="page"><div className="split"><div className="stack">
    <Panel title="What they said"><p className="pre">{r.detail || "Nothing more was written down."}</p>{r.contact && <p className="small muted">Reach them: {r.contact}</p>}</Panel><Panel title="What to do"><ol className="stack" style={{ paddingLeft: 20, gap: 8 }}>{steps[r.kind].map((s) => <li key={s}>{s}</li>)}</ol></Panel></div>
    <div className="stack"><Panel title="Where it is"><ActionForm key={r.version} target={{ action: "privacy.work" }} extra={{ id: r.id, version: r.version }} submit="Save" fields={[{ name: "status", label: "Stage", type: "select", required: true, value: r.status, options: [{ value: "open", label: "Being dealt with" }, { value: "done", label: "Answered" }, { value: "refused", label: "Refused" }] }, { name: "acknowledgedOn", label: "You told them you have it on", type: "date", value: r.acknowledged_on ?? "" }, ...(r.kind === "complaint" ? [] : [{ name: "extend", label: `It is complicated, so take until ${dateText(longestBy(r.received_on))}`, type: "check" as const, value: Boolean(r.extended_why), hint: "Only for complicated requests, or several from one person. Tell them within the first month." }, { name: "extendedWhy", label: "Why it needs longer", value: r.extended_why }]), { name: "outcome", label: "What was done, or why it was refused", type: "long", value: r.outcome, hint: "If they work here, they can read this." }]} /></Panel></div></div></div></>;
}
