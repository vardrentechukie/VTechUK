import Link from "next/link";
import { redirect } from "next/navigation";
import { brand } from "@/config/brand";
import { currentPrincipal } from "@/lib/page-auth";
import { SignOutButton } from "@/components/sign-out-button";
import { can } from "@/domain/access";

/** Grouped by operational purpose, and only what this person may open. */
export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  const p = await currentPrincipal();
  if (!p) redirect("/login");
  if (p.role === "officer") redirect("/field");
  return (
    <div className="office">
      <nav className="rail" aria-label="Primary">
        <div className="wordmark">{brand.name}</div>
        <div className="group">Command</div>
        <Link href="/office"><span className="swatch" style={{ background: brand.colours.modules.dashboard }} />Today</Link>
        {can(p.role, "live.read") && (
          <Link href="/control"><span className="swatch" style={{ background: brand.colours.modules.command }} />Control room</Link>
        )}
        <div className="group">Operations</div>
        <Link href="/office/records"><span className="swatch" style={{ background: brand.colours.modules.incidents }} />Records</Link>
        <div className="group">Account</div>
        <div style={{ padding: "0 0.75rem", fontSize: "0.875rem" }}>{p.displayName}</div>
        <div style={{ padding: "0.5rem 0.75rem" }}><SignOutButton /></div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
