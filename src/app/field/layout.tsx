import type { Metadata } from "next";
import { brand } from "@/config/brand";
import { recordTypeDefs } from "@/domain/record-input";
import { signedIn } from "@/server/principal";
import { Signal } from "@/components/field";
import { FieldTabs } from "@/components/field-tabs";

export const metadata: Metadata = { title: "Field" };
export const dynamic = "force-dynamic";
const pages = ["/field", "/field/report", "/field/patrol", "/field/shifts", "/field/me", ...Object.entries(recordTypeDefs).filter(([, d]) => "field" in d).map(([t]) => `/field/report/${t}`)];
export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const p = await signedIn();
  return <div className="field-app"><header className="field-top"><a href="/field">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={brand.assets.wordmark} alt="Vardren home" width={104} height={22} /></a><Signal person={p.id} pages={pages} /></header><main className="field-page">{children}</main><FieldTabs /></div>;
}
