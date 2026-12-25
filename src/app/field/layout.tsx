import type { Metadata } from "next";
import { recordTypeDefs } from "@/domain/record-input";
import { signedIn } from "@/server/principal";
import { Signal } from "@/components/field";
import { initials } from "@/components/ui";
import { KeepPlace } from "@/components/keep-place";
import { FieldTabs } from "@/components/field-tabs";

export const metadata: Metadata = { title: "Field" };
export const dynamic = "force-dynamic";
const pages = ["/field", "/field/report", "/field/patrol", "/field/shifts", "/field/me", ...Object.entries(recordTypeDefs).filter(([, d]) => "field" in d).map(([t]) => `/field/report/${t}`)];
export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const p = await signedIn();
  return <div className="field-app"><header className="field-top"><a href="/field"><span className="small muted">Vardren Officer</span><span className="who">Hi {p.name.split(" ")[0]} <span aria-hidden>👋</span></span></a><div className="row" style={{ flexWrap: "nowrap" }}><Signal person={p.id} pages={pages} /><a className="face l" href="/field/me" aria-label="Your profile, notifications and requests">{initials(p.name)}</a></div></header><main className="field-page" id="page"><KeepPlace of="page" />{children}</main><FieldTabs /></div>;
}
