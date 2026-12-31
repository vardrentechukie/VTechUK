import type { Metadata } from "next";
import { ActButton } from "@/components/form";
import { FormBuilder } from "@/components/form-builder";
import { starterForms } from "@/domain/forms";
import { Empty, Head, Panel } from "@/components/ui";
import { listForms } from "@/server/forms";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Forms and inspections" };
export default async function Forms() {
  const p = await signedIn(), forms = await orNotFound(listForms(p)), sites = p.sites.map((s) => ({ value: s.id, label: s.name })), name = new Map(p.sites.map((s) => [s.id, s.name]));
  const starters = starterForms.filter((s) => !forms.some((f) => f.name.toLowerCase() === s.name.toLowerCase()));
  return <><Head title="Forms and inspections">Checklists officers fill in on their phone. Say what a good answer is, and any form sent with a problem goes straight to the site&rsquo;s supervisors.</Head><div className="page stack">
    <Panel title="Your forms" flush>{forms.length ? <ul className="list">{forms.map((f) => <li key={f.id}><details style={{ width: "100%" }}><summary><span>{f.name}{f.client_visible && <> <span className="state">Client sees</span></>}<span className="small muted" style={{ display: "block", fontWeight: 400 }}>{f.questions.length} question{f.questions.length === 1 ? "" : "s"}. {f.site_ids.length ? f.site_ids.map((s) => name.get(s) ?? "A site you do not cover").join(", ") : "Every site"}. {f.used ? `Sent ${f.used === 1 ? "once" : `${f.used} times`}` : "Not used yet"}.</span></span></summary>
      <div className="stack"><FormBuilder key={f.version} of={f} sites={sites} /><div><ActButton target={{ action: "form.template_remove" }} input={{ id: f.id }} label="Remove this form" tone="quiet small" confirm="Officers can no longer fill it in. Forms already sent keep their answers." /></div></div></details></li>)}</ul> : <Empty>No forms yet. Start from one below, or write your own.</Empty>}</Panel>
    {starters.map((s) => <Panel key={s.name}><details><summary>Start from &ldquo;{s.name}&rdquo;</summary><FormBuilder start={s} sites={sites} /></details></Panel>)}
    <Panel><details><summary>Write your own</summary><FormBuilder key={forms.length} sites={sites} /></details></Panel>
  </div></>;
}
