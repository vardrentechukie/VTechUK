import { weekdays, type RegisterKindDef } from "@/domain/register-kinds";
import type { FieldSpec, Option } from "./form";
const valueOf = (v?: string | number | string[]) => (v === undefined ? undefined : Array.isArray(v) ? v : String(v));
const needsPerson = new Set(["right-to-work", "screening", "restriction"]);
/** Form fields for one register, with the current values when editing. */
export function kindFields(k: RegisterKindDef, has: { people?: Option[]; sites?: Option[]; data?: Record<string, string | number | string[]>; expires?: string | null } = {}): FieldSpec[] {
  return [
    ...(k.person && has.people ? [{ name: "personId", label: "Person", type: "select" as const, required: Boolean(k.self) || needsPerson.has(k.id), options: k.self || needsPerson.has(k.id) ? has.people : [{ value: "", label: "Nobody" }, ...has.people] }] : []),
    ...(k.site && has.sites ? [{ name: "siteId", label: "Site", type: "select" as const, required: k.id === "checkpoint" || k.id === "induction", options: k.id === "checkpoint" || k.id === "induction" ? has.sites : [{ value: "", label: "Every site" }, ...has.sites] }] : []),
    ...k.fields.map((f) => ({ name: `data.${f.key}`, label: f.label, type: f.type === "days" ? "checks" as const : f.type, required: f.required, hint: f.hint, options: (f.type === "days" ? weekdays : f.options)?.map((o) => ({ value: o, label: o })), value: valueOf(has.data?.[f.key]) })),
    ...(k.expiry && (has.people || has.data) ? [{ name: "expiresOn", label: k.expiry, type: "date" as const, required: k.expiryNeeded, value: has.expires ?? undefined }] : []),
  ];
}
