import { ConversationView } from "@/components/conversation-view";
import { Assistance } from "@/components/field";
import { Live } from "@/components/live";
import { readChannel } from "@/server/chat";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export default async function Channel({ params }: { params: Promise<{ id: string }> }) {
  const p = await signedIn(), { id } = await params, view = await orNotFound(readChannel(p, id));
  return <><Live topics={["chat"]} /><ConversationView p={p} v={view} back="/field/messages" emergency={p.role === "officer" ? <Assistance person={p.id} sites={p.sites} controlPhone={String(p.settings.controlPhone ?? "")} compact /> : undefined} /></>;
}
