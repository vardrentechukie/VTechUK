import type { Metadata } from "next";
import { SiaPanel } from "@/components/passport-tabs";
import { passportStatuses } from "@/domain/passport";
import { dateText } from "@/domain/time";
import { signedIn } from "@/server/principal";
import { myPassport } from "@/server/vetting";
export const metadata: Metadata = { title: "Your workforce passport" };

const kindName: Record<string, string> = { "right-to-work": "Right to work", licence: "Licences", training: "Training", screening: "Screening", induction: "Site inductions" };
const deploymentName = { cleared: "Fully cleared to work", conditional: "Working on conditional deployment", restricted: "Cleared, with restrictions", "not-cleared": "Not cleared to work yet" } as const;
const stateWord = { good: "In order", warn: "Check soon", bad: "Needs sorting", cond: "Conditional", none: "Not needed" } as const;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The officer's own passport: whether they can work, where, in which roles, and what they need to renew. Read-only: the office keeps it. */
export default async function MyPassport() {
  const p = await signedIn(), pp = await myPassport(p), today = new Date().toISOString().slice(0, 10);
  if (!pp) return <><h1>Your workforce passport</h1><section className="panel"><p>Your company does not keep workforce passports in Vardren. Ask your manager if you need proof of your licence or training.</p></section></>;
  const s = passportStatuses[pp.status], kinds = [...new Set(pp.papers.map((x) => x.kind))];
  const tone = (x: { status: string; expires: string | null }) => !["valid", "cleared", "limited", "conditional"].includes(x.status) || (x.expires && x.expires < today) ? "bad" : x.expires && x.expires <= addDays(today, 60) ? "warn" : "good";
  return <>
    <h1>Your workforce passport</h1>
    <section className={`pstatus ${s.tone}`} aria-label="Where you stand"><div style={{ flex: 1 }}>
      <span className="small muted">{p.name}</span><strong>{s.label}</strong><p style={{ margin: "4px 0 0" }}>{pp.summary}</p>
      <dl className="facts" style={{ marginTop: 12 }}><dt>Cleared</dt><dd>{deploymentName[pp.deployment]}</dd><dt>You can work as</dt><dd>{pp.roles.length ? pp.roles.join(", ") : pp.template ? "No role yet" : "Your manager has not set your role yet"}</dd>{pp.restrictions.length > 0 && <><dt>Restrictions</dt><dd>{pp.restrictions.join("; ")}</dd></>}<dt>Next to renew</dt><dd>{pp.nextReview ? dateText(pp.nextReview) : "Nothing due"}</dd></dl>
    </div></section>

    {pp.waitingOnYou && <section className="panel m-lilac tint"><h2>Waiting on you</h2><p>Your vetting form is still open. Use the link in the email your company sent you to finish it.</p></section>}

    {pp.reasons.length > 0 && <section className="panel"><h2>What needs doing</h2><ul className="stack" style={{ gap: 8, margin: 0, paddingLeft: 18 }}>{pp.reasons.map((r) => <li key={r}>{r}</li>)}</ul><p className="small muted" style={{ marginTop: 10 }}>Your manager updates your records. If something here is wrong, or you have a new certificate, tell them or add it under <a href="/field/me">Profile</a>.</p></section>}

    <section className="panel flush"><h2>Your papers</h2><ul className="list">{pp.areas.filter((a) => a.state !== "none").map((a) => <li key={a.id}><span><strong>{a.label}</strong><span className="small muted" style={{ display: "block" }}>{a.text}</span></span><span className={`state ${a.state}`}>{stateWord[a.state]}</span></li>)}</ul></section>

    <SiaPanel sia={pp.sia} />

    {pp.sites.length > 0 && <section className="panel flush"><h2>Your sites</h2><ul className="list">{pp.sites.map((x) => <li key={x.id}><span><strong>{x.name}</strong><span className="small muted" style={{ display: "block" }}>{x.why}</span></span><span className={`state ${x.tone}`}>{x.tone === "good" ? "Can work" : x.tone === "bad" ? "Cannot work" : x.tone === "cond" ? "Conditional" : "Check first"}</span></li>)}</ul></section>}

    {kinds.map((k) => <section key={k} className="panel flush"><h2>{kindName[k] ?? k}</h2><ul className="list">{pp.papers.filter((x) => x.kind === k).map((x, i) => { const t = tone(x); return <li key={i}><span>{x.title}{x.expires && <span className="small muted" style={{ display: "block" }}>{x.expires < today ? "Ran out" : "Valid to"} {dateText(x.expires)}</span>}</span><span className={`state ${t}`}>{x.status === "unchecked" ? "Being checked" : t === "bad" ? "Not valid" : t === "warn" ? "Renew soon" : "Valid"}</span></li>; })}</ul></section>)}

    <p className="small muted">Worked out from your records by the same rules the rota uses before every shift. Only you and the people who manage vetting at your company can see it.</p>
  </>;
}
