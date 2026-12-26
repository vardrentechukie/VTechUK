import type { Metadata } from "next";
import { incidentKinds } from "@/domain/incident";
import { ActButton } from "@/components/form";
import { Starters, TypeForm } from "@/components/incident-settings";
import { Empty, Head, Panel } from "@/components/ui";
import { incidentSettings } from "@/server/incidents";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Incident types" };
export default async function Types() {
  const p = await signedIn(), { types } = await orNotFound(incidentSettings(p));
  return <><Head title="Incident types">Your own types, with the guidance and questions officers see when they report one. Vardren&rsquo;s kinds are always there as well.</Head><div className="page">
    <Panel title="Your types" flush>{types.length ? <ul className="list">{types.map((t) => <li key={t.id}><details style={{ width: "100%" }}><summary><span>{t.name}{t.priority !== "normal" && <> <span className={`state ${t.priority === "critical" ? "bad" : "warn"}`}>{t.priority === "critical" ? "Critical" : "Serious"}</span></>}<span className="small muted" style={{ display: "block", fontWeight: 400 }}>{incidentKinds[t.kind]}. {t.questions.length ? `${t.questions.length} question${t.questions.length === 1 ? "" : "s"}` : "No questions"}. {t.used ? `Used ${t.used === 1 ? "once" : `${t.used} times`}` : "Not used yet"}.</span></span></summary><div className="stack"><TypeForm key={t.version} of={t} /><div><ActButton target={{ action: "incident.type_remove" }} input={{ id: t.id }} label="Remove this type" tone="quiet small" confirm="Officers can no longer choose it. Reports already sent keep its name and answers." /></div></div></details></li>)}</ul> : <Empty>You have none yet. Start from the common ones below, or write your own.</Empty>}</Panel>
    <Panel title="Common types"><Starters have={types.map((t) => t.name.toLowerCase())} /></Panel><Panel><details><summary>Write your own</summary><TypeForm key={types.length} /></details></Panel></div></>;
}
