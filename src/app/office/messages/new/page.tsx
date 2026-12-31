import type { Metadata } from "next";
import { NewConversation } from "@/components/new-conversation";
import { Head } from "@/components/ui";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "New conversation" };
export default async function NewMessage() {
  const p = await signedIn();
  return <><Head title="New conversation" actions={<a className="btn quiet" href="/office/messages">Back to messages</a>} /><div className="page" style={{ maxWidth: 760 }}><NewConversation p={p} base="/office/messages" /></div></>;
}
