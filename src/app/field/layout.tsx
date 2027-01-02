import type { Metadata } from "next";
import { recordTypeDefs } from "@/domain/record-input";
import { signedIn } from "@/server/principal";
import { noticeGate } from "@/server/data-protection";
import { DpGate } from "@/components/dp-gate";
import { Signal } from "@/components/field";
import { initials } from "@/components/ui";
import { KeepPlace } from "@/components/keep-place";
import { FieldTabs } from "@/components/field-tabs";
import { Bell } from "lucide-react";
import { localParts } from "@/domain/time";

export const metadata: Metadata = { robots: { index: false, follow: false }, title: "Field" };
export const dynamic = "force-dynamic";
const pages = ["/field", "/field/report", "/field/patrol", "/field/shifts", "/field/me", "/field/passport", ...Object.entries(recordTypeDefs).filter(([, d]) => "field" in d).map(([t]) => `/field/report/${t}`)];
export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const p = await signedIn(), gate = await noticeGate(p);
  const hour = Number(localParts(new Date()).time.slice(0, 2)), hello = hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return <div className="field-app"><header className="field-top"><a className="face l" href="/field/me" aria-label="Your profile, notifications and requests">{initials(p.name)}</a>
    <a className="field-hello" href="/field"><span className="small muted">{hello}</span><span className="who">{p.name.split(" ")[0]}</span></a>
    <div className="row field-status"><Signal person={p.id} pages={pages} /><a className="roundbtn" href="/field/me" aria-label="Notifications and requests"><Bell aria-hidden /></a></div></header><main className="field-page" id="page"><KeepPlace of="page" />{children}</main><FieldTabs passport={p.has("compliance")} />{gate && <DpGate notice={gate} to="person" dpiaHref="/notice#dpia" />}</div>;
}
