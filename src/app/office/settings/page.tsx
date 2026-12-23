import type { Metadata } from "next";
import { whenText } from "@/domain/time";
import { ActButton, ActionForm } from "@/components/form";
import { Head, Panel } from "@/components/ui";
import { allSites, supportGrants } from "@/server/admin";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
export const metadata: Metadata = { title: "Settings" };
export default async function Settings() {
  const p = await signedIn(), grants = await orNotFound(supportGrants(p)), sites = await allSites(p), now = new Date();
  return <><Head tint="grey" title="Settings">{p.organisationName}. Organisation code: <span className="mono strong">{p.organisationSlug}</span></Head><div className="page">
    <Panel title="Organisation"><ActionForm target={{ action: "org.settings" }} submit="Save" fields={[{ name: "controlPhone", label: "Control room phone number", hint: "Officers see this when they have no signal or need help.", value: String(p.settings.controlPhone ?? "") }]} /></Panel>
    <Panel title="Sites" flush><ul className="list">{sites.map((s) => <li key={s.id}><details style={{ width: "100%" }}><summary>{s.name} {!s.active && <span className="state">Closed</span>}<span className="small muted" style={{ display: "block", fontWeight: 400 }}>{s.address}</span></summary><ActionForm two target={{ action: "site.save" }} extra={{ id: s.id }} submit="Save" fields={[{ name: "name", label: "Name", required: true, value: s.name }, { name: "address", label: "Address", value: s.address }, { name: "active", label: "In use", type: "check", value: s.active }]} /></details></li>)}</ul><div style={{ padding: "14px 20px 18px" }}><h3 style={{ marginBottom: 10 }}>Add a site</h3><ActionForm two target={{ action: "site.save" }} submit="Add site" fields={[{ name: "name", label: "Name", required: true }, { name: "address", label: "Address" }]} /></div></Panel>
    <Panel title="Vardren support"><div className="stack"><p>Vardren staff cannot see your data. If you need help, give them a code. They see counts, references and errors, not what your records say, and every look is in your audit trail.</p><ActionForm two target={{ action: "support.grant" }} submit="Create a support code" once={{ label: "Read this code to Vardren support.", from: "code" }} fields={[{ name: "reason", label: "What do you need help with?", required: true }, { name: "hours", label: "For how long?", type: "select", required: true, value: "4", options: [{ value: "1", label: "1 hour" }, { value: "4", label: "4 hours" }, { value: "24", label: "24 hours" }] }]} />
      {grants.length > 0 && <ul className="stack">{grants.map((g) => { const live = !g.revoked_at && g.expires_at > now; return <li key={g.id} className="row between note"><span>{g.reason}<span className="small" style={{ display: "block" }}>{g.redeemed_by ? `Used by ${g.redeemed_by}, ${whenText(g.redeemed_at!)}` : "Not used"}. {g.revoked_at ? "Stopped" : live ? `Ends ${whenText(g.expires_at)}` : "Ended"}.</span></span>{live && <ActButton target={{ action: "support.revoke" }} input={{ id: g.id }} label="Stop access" tone="quiet small" />}</li>; })}</ul>}</div></Panel></div></>;
}
