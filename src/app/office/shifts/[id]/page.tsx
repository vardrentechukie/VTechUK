import type { Metadata } from "next";
import { timeText, whenText } from "@/domain/time";
import { ActButton } from "@/components/form";
import { Empty, Head, Panel } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { findCover } from "@/server/shifts";
export const metadata: Metadata = { title: "Find cover" };
export default async function Cover({ params }: { params: Promise<{ id: string }> }) {
  const { shift: s, people } = await orNotFound(findCover(await signedIn(), (await params).id)), open = ["scheduled", "missed"].includes(s.status) && s.ends_at > new Date(), clear = people.filter((x) => !x.problems.length).length;
  return <><Head title="Find cover">{s.site_name}, {whenText(s.starts_at)} to {timeText(s.ends_at)}. Currently {s.person_name}. {clear ? `${clear} ${clear === 1 ? "person is" : "people are"} clear to work it.` : "Nobody is completely clear to work it."}</Head>
    <div className="page"><Panel flush>{people.length ? <ul className="list">{people.map((x) => { const blocked = x.problems.some((y) => y.blocking); return <li key={x.id}><span><strong>{x.name}</strong>{x.availability && <span className="small muted" style={{ display: "block" }}>Says they can work: {x.availability}</span>}{x.problems.map((y) => <span key={y.message} className="small" style={{ display: "block", color: y.blocking ? "var(--critical-text)" : undefined }}>{y.message}</span>)}</span>
      <div className="row" style={{ justifyContent: "flex-end" }}><span className={`state ${blocked ? "bad" : x.problems.length ? "warn" : "good"}`}>{blocked ? "Cannot work it" : x.problems.length ? "Check first" : "Clear"}</span>{open && !blocked && <ActButton target={{ action: "shift.cover" }} input={{ id: s.id, personId: x.id, acceptWarnings: true }} label="Give them this shift" tone="small" go="/office/shifts" confirm={`${x.problems.map((y) => y.message).join(" ")} ${x.problems.length ? "Your decision to go ahead is recorded. " : ""}${x.name} and ${s.person_name} will both be told. Speak to ${x.name} first.`} />}</div></li>; })}</ul> : <Empty>No other officers are assigned to this site.</Empty>}</Panel></div></>;
}
