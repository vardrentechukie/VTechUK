import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { signedIn } from "@/server/principal";
export const metadata = { robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";
export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  const p = await signedIn();
  if (p.role === "officer") redirect("/field/me");
  return <Shell p={p}>{children}</Shell>;
}
