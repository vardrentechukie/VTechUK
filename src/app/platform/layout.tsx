import type { Metadata } from "next";
import { Frame } from "@/components/shell";
import { platformSignedIn } from "@/server/principal";
import { platformNoticeGate } from "@/server/data-protection";
import { DpGate } from "@/components/dp-gate";
export const metadata: Metadata = { robots: { index: false, follow: false }, title: "Platform console" };
export const dynamic = "force-dynamic";
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const a = await platformSignedIn(), gate = await platformNoticeGate(a);
  return <Frame sections={[{ id: "platform", label: "Organisations", tabs: [{ href: "/platform", label: "Organisations" }] }]} home="/platform" name={a.email} detail="Vardren platform console" menu={<a href="/platform/security">Your sign-in</a>}>{children}{gate && <DpGate notice={gate} to="platform" />}</Frame>;
}
