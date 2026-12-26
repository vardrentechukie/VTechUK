import type { Metadata } from "next";
import { whenText } from "@/domain/time";
import { privacyNotice, processing, terms } from "@/domain/legal";
import { ActButton, ActionForm } from "@/components/form";
import { LegalWords } from "@/components/legal-page";
import { Head, Panel } from "@/components/ui";
import { platformSignedIn } from "@/server/principal";
import { details } from "@/server/vardren";
export const metadata: Metadata = { title: "Your business" };
export default async function Business() {
  await platformSignedIn();
  const d = await details();
  return <><Head title="Your business">Who runs Vardren, how customers pay you, and the pages the public reads. {d?.approved_at ? `Published ${whenText(d.approved_at)}.` : "Not published yet."}</Head><div className="page"><div className="split"><div className="stack">
    <Panel title="Your details"><ActionForm two key={JSON.stringify(d)} target={{ action: "vardren.save", platform: true }} submit="Save" fields={[
      { name: "ownerName", label: "Your full name", required: true, value: d?.owner_name, hint: "A sole trader has to give their own name as well as the business name." }, { name: "tradingName", label: "Business name", required: true, value: d?.trading_name ?? "Vardren" },
      { name: "address", label: "Address for legal papers", type: "long", required: true, value: d?.address, hint: "Everyone can see this. It can be a service address if you would sooner not show your home." },
      { name: "privacyEmail", label: "Email for privacy questions", type: "email", required: true, value: d?.privacy_email }, { name: "supportEmail", label: "Email for help", type: "email", value: d?.support_email, hint: "The privacy email is used if this is empty." },
      { name: "icoNumber", label: "ICO registration number", value: d?.ico_number, placeholder: "ZA123456", hint: "Add it when you have it. It does not take your pages down." }, { name: "law", label: "Which law your terms use", type: "select", required: true, value: d?.law ?? "Scotland", options: ["Scotland", "England and Wales", "Northern Ireland"].map((x) => ({ value: x, label: x })) }, { name: "vatNumber", label: "VAT number", value: d?.vat_number, hint: "Leave it empty if you are not registered. No VAT is then added to your invoices." },
      { name: "payment", label: "How customers pay you", type: "long", value: d?.payment, hint: "Printed on your invoices and shown nowhere else. For a bank transfer: the account name, sort code and account number." }]} /></Panel>
    {d && <Panel title="Read these before you publish them"><div className="stack">{[privacyNotice(d), terms(d), processing(d)].map((t) => <details key={t.title}><summary>{t.title}</summary><div className="reading note" style={{ maxWidth: "none", margin: 0 }}><LegalWords t={t} /></div></details>)}</div></Panel>}</div>
    <div className="stack"><Panel title="Publish">{!d ? <p className="muted">Save your details first.</p> : d.approved_at ? <div className="stack"><p><span className="state good">Published</span><span className="small muted" style={{ display: "block" }}>By {d.approved_by}</span></p><ActButton target={{ action: "vardren.approve", platform: true }} input={{ on: false }} label="Take them down" tone="quiet small" confirm="The privacy notice, the terms and the page for asking for an account disappear within a minute." /></div>
      : <div className="stack"><p>This puts the privacy notice, terms and data processing pages on the public site, with your name and address. They were written to match how Vardren works, but they are not legal advice. Have a solicitor check them before you sign a customer.</p><ActionForm target={{ action: "vardren.approve", platform: true }} extra={{ on: true }} submit="Publish" fields={[{ name: "read", label: "I have read all three pages and I approve them", type: "check" }]} /></div>}</Panel>
      {d && !d.ico_number && <Panel title="ICO registration"><p>You need to pay the ICO’s data protection fee before you hold real customers’ information, unless you are exempt. <a href="https://ico.org.uk/for-organisations/data-protection-fee/" target="_blank" rel="noreferrer">Pay the fee on the ICO’s site</a></p></Panel>}</div></div></div></>;
}
