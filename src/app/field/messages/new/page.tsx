import { NewConversation } from "@/components/new-conversation";
import { signedIn } from "@/server/principal";
export default async function NewMessage() {
  const p = await signedIn();
  return <><div className="row between"><h1>New conversation</h1><a className="roundbtn plus back" href="/field/messages" aria-label="Back to messages">←</a></div><NewConversation p={p} base="/field/messages" /></>;
}
