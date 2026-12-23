import { redirect } from "next/navigation";
import { Side } from "@/components/side";
import { signedIn } from "@/server/principal";
export const dynamic = "force-dynamic";
export default async function OfficeLayout({ children }: { children: React.ReactNode }) {
  const p = await signedIn();
  if (p.role === "officer") redirect("/field/me");
  return <div className="shell"><Side p={p} /><main>{children}</main></div>;
}
