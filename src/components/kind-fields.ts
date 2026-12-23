import type { RegisterKindDef } from "@/domain/register-kinds";
import type { FieldSpec, Option } from "./form";
const needsPerson = new Set(["right-to-work", "screening", "restriction"]);
/** Form fields for one register, with the current values when editing. */
export function kindFields(k: RegisterKindDef, has: { people?: Option[]; sites?: Option[]; data?: Record<string, string | number>; expires?: string | null } = {}): FieldSpec[] {
  return [
    ...(k.person && has.people ? [{ name: "personId", label: "Person", type: "select" as const, required: Boolean(k.self) || needsPerson.has(k.id), options: k.self || needsPerson.has(k.id) ? has.people : [{ value: "", label: "Nobody" }, ...has.people] }] : []),
    ...(k.site && has.sites ? [{ name: "siteId", label: "Site", type: "select" as const, required: k.id === "checkpoint" || k.id === "induction", options: k.id === "checkpoint" || k.id === "induction" ? has.sites : [{ value: "", label: "Every site" }, ...has.sites] }] : []),
    ...k.fields.map((f) => ({ name: `data.${f.key}`, label: f.label, type: f.type, required: f.required, hint: f.hint, options: f.options?.map((o) => ({ value: o, label: o })), value: has.data?.[f.key] === undefined ? undefined : String(has.data[f.key]) })),
    ...(k.expiry && (has.people || has.data) ? [{ name: "expiresOn", label: k.expiry, type: "date" as const, required: k.expiryNeeded, value: has.expires ?? undefined }] : []),
  ];
}
