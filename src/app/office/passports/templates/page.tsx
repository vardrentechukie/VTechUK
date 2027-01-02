import type { Metadata } from "next";
import { ActButton, ActionForm, type FieldSpec } from "@/components/form";
import { Empty, Head, Panel } from "@/components/ui";
import { documentTypes } from "@/domain/vetting";
import { orNotFound } from "@/server/page";
import { signedIn } from "@/server/principal";
import { templatesView } from "@/server/vetting";
import { workOptions, workValue } from "@/domain/sia";
import { describeWork } from "@/domain/passport";
export const metadata: Metadata = { title: "Screening templates" };

const licences = workOptions();
type T = Awaited<ReturnType<typeof templatesView>>[number];
const fields = (t?: T): FieldSpec[] => [
  { name: "name", label: "Role", required: true, value: t?.name },
  { name: "licenceType", label: "Security work the role does", type: "select", options: licences, value: workValue(t?.licenceType), hint: "Anyone whose licence covers this work qualifies: close protection also covers door supervision and guarding; door supervision also covers guarding." },
  { name: "referencesNeeded", label: "References needed", type: "number", value: String(t?.referencesNeeded ?? 2) },
  { name: "historyYears", label: "Years of employment history", type: "number", value: String(t?.historyYears ?? 5) },
  { name: "addressYears", label: "Years of address history", type: "number", value: String(t?.addressYears ?? 5), hint: "0 if the role does not need it." },
  { name: "recheckMonths", label: "Screen again every (months)", type: "number", value: String(t?.recheckMonths ?? 12) },
  { name: "documents", label: "Documents needed", type: "checks", options: documentTypes.map((d) => ({ value: d, label: d })), value: t?.documents ?? [], wide: true },
  { name: "training", label: "Training needed", type: "long", value: (t?.training ?? []).join("\n"), hint: "One course to a line, spelt as on their training records. The rota stops people without it.", wide: true },
  { name: "approval", label: "Who approves", type: "select", options: [{ value: "one", label: "One supervisor" }, { value: "two", label: "Two different people" }], value: t?.approval ?? "one" },
  { name: "conditional", label: "Allow conditional deployment while checks finish", type: "check", value: t?.conditional ?? false },
  ...(t ? [{ name: "active", label: "In use", type: "check" as const, value: t.active }] : []),
];
export default async function Templates() {
  const p = await signedIn(), list = await orNotFound(templatesView(p));
  return <><Head title="Screening templates" actions={<a className="btn soft" href="/office/passports">Workforce passport</a>}>What each role needs before someone can work it. These follow your own screening policy and contracts; Vardren does not certify that they meet any standard.</Head>
    <div className="page"><div className="split"><div className="stack">
      {list.length ? list.map((t) => <Panel key={t.id} title={`${t.name}${t.active ? "" : " (not in use)"}`}><p className="small muted" style={{ marginBottom: 12 }}>{t.people} {t.people === 1 ? "person" : "people"}. {t.licenceType === "none" ? "No licence" : t.licenceType ? `Needs ${describeWork(t.licenceType)}` : "Any front line SIA licence"}, {t.referencesNeeded} reference{t.referencesNeeded === 1 ? "" : "s"}, {t.historyYears} years' history, rescreen every {t.recheckMonths} months{t.conditional ? ", conditional deployment allowed" : ""}{t.approval === "two" ? ", two approvers" : ""}.</p>
        <details><summary>Change</summary><ActionForm two target={{ action: "screening_template.save" }} extra={{ id: t.id }} submit="Save template" fields={fields(t)} /></details></Panel>) : <Panel title="No templates yet"><Empty>Start with the suggested ones and change them to fit, or add your own.</Empty><div style={{ padding: "0 20px 18px" }}><ActButton target={{ action: "screening_template.suggested" }} input={{}} label="Add suggested templates" /></div></Panel>}
    </div><div className="stack"><Panel title="Add a template"><ActionForm two target={{ action: "screening_template.save" }} submit="Add template" fields={fields()} /></Panel>
      {list.length > 0 && <Panel title="Suggested templates"><p className="small" style={{ marginBottom: 12 }}>Eleven common roles, from security guard to office employee. Any you already have are left alone.</p><ActButton target={{ action: "screening_template.suggested" }} input={{}} label="Add any that are missing" tone="quiet" /></Panel>}</div></div></div></>;
}
