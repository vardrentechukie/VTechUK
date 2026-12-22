import { redirect } from "next/navigation";
import { currentPrincipal } from "@/lib/page-auth";

export default async function Home() {
  const p = await currentPrincipal();
  if (!p) redirect("/login");
  if (p.role === "officer") redirect("/field");
  if (p.role === "controller") redirect("/control");
  redirect("/office");
}
