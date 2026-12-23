import type { Metadata } from "next";
import { roleLabel } from "@/domain/access";
import { ActionForm } from "@/components/form";
import { personFields } from "@/components/person-form";
import { Head, Panel } from "@/components/ui";
import { allSites, listPeople } from "@/server/admin";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "People" };
export default async function People() {
  const p = await signedIn(), [people, sites] = await Promise.all([listPeople(p), allSites(p)]), name = new Map(sites.map((s) => [s.id, s.name])), admin = p.can("admin.manage");
  return <><Head tint="lavender" title="People">{people.filter((x) => x.active).length} active.</Head><div className="page">
    {admin && <Panel><details><summary>Invite someone</summary><p className="muted" style={{ marginBottom: 14 }}>They get an email with a link to choose their own password. Nobody else ever sees it.</p><ActionForm two target={{ action: "person.invite" }} submit="Send invitation" saved="Invitation queued" fields={[{ name: "email", label: "Work email", type: "email", required: true }, ...personFields(sites.filter((s) => s.active))]} /></details></Panel>}
    <Panel flush><div className="scroll"><table><thead><tr><th>Name</th><th>Role</th><th>Job title</th><th>Sites</th><th>State</th></tr></thead><tbody>{people.map((x) => <tr key={x.id}><td>{admin || p.can("workforce.manage") ? <a className="main" href={`/office/people/${x.id}`}>{x.display_name}</a> : <strong>{x.display_name}</strong>}<div className="small muted">{x.email}</div></td><td>{roleLabel[x.role]}</td><td>{x.job_title}</td><td>{x.role === "administrator" ? "Every site" : x.site_ids.map((s) => name.get(s)).join(", ") || "None"}</td><td>{x.active ? <span className="state good">Active</span> : <span className="state">Left</span>}</td></tr>)}</tbody></table></div></Panel></div></>;
}
