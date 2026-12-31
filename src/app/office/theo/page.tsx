import type { Metadata } from "next";
import { AskTheo } from "@/components/chat";
import { Head } from "@/components/ui";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { theoHistory, theoReady } from "@/server/theo";
export const metadata: Metadata = { title: "Ask Theo" };
export default async function Theo({ searchParams }: { searchParams: Promise<{ ask?: string }> }) {
  const ask = String((await searchParams).ask ?? "").trim().slice(0, 300);
  const history = await orNotFound(theoHistory(await signedIn()));
  return <><Head title="Ask Theo">Theo can be wrong. Check the records it names before you act on an answer.</Head><div className="page"><AskTheo history={history.map(({ id, role, body, sources }) => ({ id, role, body, sources }))} ready={theoReady()} start={ask || undefined} examples={["Who is working today?", "Which licences run out in the next 60 days?", "What incidents are waiting for review?"]} /></div></>;
}
