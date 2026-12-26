import type { Metadata } from "next";
import { PrivacyFind } from "@/components/privacy-find";
import { Head } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { privacyBoard, privacyRequest } from "@/server/privacy";
export const metadata: Metadata = { title: "Find someone’s information" };
export default async function Find({ searchParams }: { searchParams: Promise<{ for?: string }> }) {
  const p = await signedIn(), id = (await searchParams).for; await orNotFound(privacyBoard(p));
  const who = id ? await privacyRequest(p, id).then((r) => r.who, () => "") : "";
  return <><Head title="Find someone’s information">Looks for a name, number, email or registration in every report, register and message, and in what they said before they were corrected.</Head><div className="page"><PrivacyFind start={who} /></div></>;
}
