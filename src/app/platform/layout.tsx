import type { Metadata } from "next";
import { NavLink, SignOut } from "@/components/live";
import { platformSignedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Platform console" };
export const dynamic = "force-dynamic";
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const a = await platformSignedIn();
  return <div className="shell"><nav className="side" aria-label="Main">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="mark" src="/brand/vardren-wordmark.png" alt="Vardren" /><p className="org">Platform console</p><NavLink href="/platform" label="Organisations" tint="yellow" /><div className="foot"><span style={{ overflowWrap: "anywhere" }}>{a.email}</span><SignOut /></div></nav><main>{children}</main></div>;
}
