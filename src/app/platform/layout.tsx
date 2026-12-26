import type { Metadata } from "next";
import { Frame } from "@/components/shell";
import { platformSignedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Platform console" };
export const dynamic = "force-dynamic";
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const a = await platformSignedIn();
  return <Frame sections={[{ id: "clients", label: "Organisations", tabs: [{ href: "/platform", label: "Organisations" }, { href: "/platform/invoices", label: "Invoices" }, { href: "/platform/business", label: "Your business" }] }]} home="/platform" name={a.email} detail="Vardren platform console" menu={<a href="/platform/security">Your sign-in</a>}>{children}</Frame>;
}
