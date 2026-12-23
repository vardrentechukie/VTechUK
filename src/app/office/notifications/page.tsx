import type { Metadata } from "next";
import { PushButton, Live } from "@/components/live";
import { Notes } from "@/components/notes";
import { Head, Panel } from "@/components/ui";
import { myNotes } from "@/server/me";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Notifications" };
export default async function Notifications() {
  const notes = await myNotes(await signedIn()), n = notes.filter((x) => !x.read_at).length;
  return <><Live topics={["notifications"]} /><Head tint="yellow" title="Notifications">{n ? `${n} unread.` : "You are up to date."}</Head><div className="page">{process.env.VAPID_PUBLIC_KEY && <Panel title="Alerts on this device"><PushButton publicKey={process.env.VAPID_PUBLIC_KEY} /></Panel>}<Panel flush><div style={{ height: 6 }} /><Notes notes={notes} /></Panel></div></>;
}
