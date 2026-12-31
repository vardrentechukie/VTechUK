import { ActionForm } from "@/components/form";
import { myQuiet } from "@/server/chat";
import type { Metadata } from "next";
import { PushButton, Live } from "@/components/live";
import { Notes } from "@/components/notes";
import { Head, Panel } from "@/components/ui";
import { myNotes } from "@/server/me";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Notifications" };
export default async function Notifications() {
  const me = await signedIn(), notes = await myNotes(me), quietHours = await myQuiet(me), n = notes.filter((x) => !x.read_at).length;
  return <><Live topics={["notifications"]} /><Head title="Notifications">{n ? `${n} unread.` : "You are up to date."}</Head><div className="page">{process.env.VAPID_PUBLIC_KEY && <Panel title="Alerts on this device"><PushButton publicKey={process.env.VAPID_PUBLIC_KEY} /></Panel>}<Panel title="Quiet hours for routine alerts"><p className="small muted">Routine phone alerts wait until your quiet hours end. Emergencies, assistance calls and missed check-ins always come through.</p><ActionForm target={{ action: "me.quiet" }} submit="Save" fields={[{ name: "from", label: "From", type: "time", value: quietHours.qf?.slice(0, 5) ?? "" }, { name: "to", label: "Until", type: "time", value: quietHours.qt?.slice(0, 5) ?? "" }]} /></Panel><Panel flush><div style={{ height: 6 }} /><Notes notes={notes} /></Panel></div></>;
}
