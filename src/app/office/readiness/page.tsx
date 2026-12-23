import type { Metadata } from "next";
import { Empty, Head, Panel, State } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { readiness } from "@/server/shifts";
export const metadata: Metadata = { title: "Readiness" };
const words: Record<string, [string, string]> = { good: ["In date", "good"], limited: ["With limits", "warn"], bad: ["Not in order", "bad"], none: ["Missing", "bad"], "not needed": ["Not needed", ""] };
const Mark = ({ v }: { v: string | null }) => { const [text, tone] = words[v ?? "none"]; return <span className={`state ${tone}`}>{text}</span>; };
export default async function Readiness() {
  const rows = await orNotFound(readiness(await signedIn())), short = rows.filter((r) => [r.licence, r.rightToWork, r.screening, r.induction].some((v) => !v || v === "bad" || v === "none")).length;
  return <><Head title="Readiness">{rows.length ? `${rows.length} working today. ${short ? `${short} with something missing or out of date.` : "Everyone is licensed, checked and screened."}` : "Nobody is working today."}</Head><div className="page"><Panel flush>{rows.length ? <div className="scroll"><table><thead><tr><th>Person</th><th>Site</th><th>Shift</th><th>SIA licence</th><th>Right to work</th><th>Screening</th><th>Induction</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td className="strong">{r.name}</td><td>{r.site}</td><td><State is={r.status} /></td><td><Mark v={r.licence} /></td><td><Mark v={r.rightToWork} /></td><td><Mark v={r.screening} /></td><td><Mark v={r.induction} /></td></tr>)}</tbody></table></div> : <Empty>People appear here when they have a shift today.</Empty>}</Panel></div></>;
}
