import type { Metadata } from "next";
import { roleLabel, type Role } from "@/domain/access";
import { ruleText } from "@/domain/incident-rules";
import { ActButton } from "@/components/form";
import { RuleForm } from "@/components/incident-settings";
import { Empty, Head, Panel, opts } from "@/components/ui";
import { incidentSettings } from "@/server/incidents";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Incident rules" };
export default async function Rules() {
  const p = await signedIn(), { types, rules, people } = await orNotFound(incidentSettings(p)), name = (list: { id: string; name: string }[]) => (id: string) => list.find((x) => x.id === id)?.name ?? "something removed";
  const given = { types: opts(types), sites: opts(p.sites), people: opts(people) };
  return <><Head title="Incident rules">Who is told about an incident, how soon, and what is set up for them.</Head><div className="page">
    <Panel title="Your rules" flush>{rules.length ? <ul className="list">{rules.map((r) => { const tell = [...r.tell_roles.map((x) => `${roleLabel[x as Role].toLowerCase()}s`), ...r.tell_people.map(name(people))]; return <li key={r.id}><details style={{ width: "100%" }}><summary><span>{r.name}{r.urgent && <> <span className="state warn">Urgent</span></>}<span className="small muted" style={{ display: "block", fontWeight: 400 }}>{ruleText(r, { site: name(p.sites), type: name(types) })} {tell.length > 0 && `Tells ${tell.join(", ")}${r.tell_roles.some((x) => x !== "administrator") ? " who cover the site" : ""}. `}{r.follow_up && "Starts a follow-up. "}{r.actions.length > 0 && `Adds ${r.actions.length} action${r.actions.length === 1 ? "" : "s"}.`}</span></span></summary><div className="stack"><RuleForm key={r.version} of={r} {...given} /><div><ActButton target={{ action: "incident.rule_remove" }} input={{ id: r.id }} label="Remove this rule" tone="quiet small" confirm="Nobody will be told by this rule again." /></div></div></details></li>; })}</ul>
      : <><Empty>You have no rules, so people find new incidents in the queue.</Empty><div className="stack" style={{ padding: "0 20px 20px" }}><p>The usual rules tell supervisors about anything serious, alert supervisors and administrators at once when someone is hurt or a weapon is seen, and tell administrators about reports nobody has reviewed after a day. You can change them afterwards.</p><div><ActButton target={{ action: "incident.usual_rules" }} input={{}} label="Add the usual rules" /></div></div></>}</Panel>
    <Panel><details><summary>Write a rule</summary><RuleForm key={rules.length} {...given} /></details></Panel></div></>;
}
