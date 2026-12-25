import { redirect } from "next/navigation";
import { whenText } from "@/domain/time";
import { ActionForm } from "@/components/form";
import { Head, Panel } from "@/components/ui";
import { homeFor, signedIn } from "@/server/principal";
export default async function Password() {
  const p = await signedIn();
  if (!p.passwordDue) redirect(homeFor(p.role));
  return <><Head title="Choose your own password">Your temporary password stops working {whenText(p.passwordDue)}.</Head><div className="page"><Panel><div className="stack" style={{ maxWidth: 460 }}>
    <ActionForm target={{ action: "me.password" }} submit="Save my password" go="/login?changed=1" fields={[{ name: "password", label: "New password", type: "password", required: true, hint: "At least 12 characters. Three random words work well." }, { name: "again", label: "New password again", type: "password", required: true }]} />
    <p className="small muted">You will be signed out, so you can sign in with the new one. <a href="/office">Do this later</a></p></div></Panel></div></>;
}
