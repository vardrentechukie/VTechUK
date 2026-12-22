import Link from "next/link";
import { redirect } from "next/navigation";
import { brand } from "@/config/brand";
import { currentPrincipal } from "@/lib/page-auth";
import { SignOutButton } from "@/components/sign-out-button";

export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const p = await currentPrincipal();
  if (!p) redirect("/login");
  return (
    <div className="field">
      <header className="field-header">
        <div>
          <strong style={{ fontFamily: "Poppins, sans-serif" }}>{brand.name}</strong>
          <div className="muted" style={{ fontSize: "0.8125rem" }}>{p.displayName}</div>
        </div>
        <SignOutButton />
      </header>
      <div className="field-main">{children}</div>
      <nav className="bottom-nav" aria-label="Field navigation">
        <Link href="/field">Home</Link>
        <Link href="/field/report/incident">Incident</Link>
        <Link href="/field/report/notebook_entry">Notebook</Link>
        <Link href="/field/report/lone_worker_check">Check-in</Link>
        <Link href="/field/report/form_submission">Form</Link>
      </nav>
    </div>
  );
}
