import type { Metadata } from "next";
import { Check } from "lucide-react";
import { ActButton } from "@/components/form";
import { Head, Panel } from "@/components/ui";
import { setupHidden, setupSteps } from "@/server/import";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Get started" };
export default async function Setup() {
  const p = await signedIn(), steps = await orNotFound(setupSteps(p)), must = steps.filter((s) => !s.optional), done = must.filter((s) => s.done).length, next = must.find((s) => !s.done);
  const list = (of: typeof steps) => <ul className="list setup">{of.map((s) => <li key={s.id} className={s.done ? "done" : ""}><span className="tick" aria-hidden>{s.done && <Check size={16} />}</span><span style={{ flex: 1 }}><strong>{s.title}</strong><span className="small muted" style={{ display: "block" }}>{s.why}</span></span>{s.done ? <span className="state good">Done</span> : <a className={`btn small ${s === next ? "" : "quiet"}`} href={s.href}>{s === next ? "Start" : "Open"}<span className="sr">: {s.title}</span></a>}</li>)}</ul>;
  return <><Head title="Get started" actions={<a className="btn quiet" href="/office/help">Help</a>}>{done === must.length ? "The essentials are done." : `${done} of ${must.length} done. Most companies finish in an afternoon.`}</Head><div className="page"><Panel title="The essentials" flush>{list(must)}</Panel><Panel title="When you are ready" flush>{list(steps.filter((s) => s.optional))}</Panel>
    <div><ActButton target={{ action: "setup.hide" }} input={{ hidden: !setupHidden(p) }} label={setupHidden(p) ? "Show this on the feed again" : "Stop showing this on the feed"} tone="quiet small" /></div></div></>;
}
