import { z } from "zod";
import { roles } from "@/config/roles";
import { environments } from "@/config/environments";
import { incidentCategories } from "@/services/mock/data/ops";

export const capabilityIds=["ops.core","ops.supervise","intel.read","intel.write","intel.approve","records.persons","evidence","security.ops","safety","events","medical.firstaid","medical.clinical","medical.medication","medical.review","command","reports","admin","hr.directory","hr.manage","hr.cases","hr.health","hr.sensitive","workforce.read","workforce.manage","compliance.read","compliance.manage","recruitment","payroll.manage","payroll.approve","clients.read","clients.manage","assets.manage","patrols.manage","documents.manage","ai.theo"] as const;
export const roleIds=["security-officer","retail-crime-officer","door-supervisor","mobile-response","event-steward","event-security","first-aider","medical-responder","paramedic","control-operator","dispatcher","supervisor","ops-manager","clinical-lead","org-admin","operations-director","regional-manager","site-manager","intelligence-reviewer","investigator","hr-manager","scheduler","payroll-officer","recruiter","compliance-officer"] as const;
export const qualifications=["SIA Security Guarding","SIA Door Supervision","SIA CCTV","First Aid at Work","FREC 3","FREC 4","Registered Paramedic","Registered Nurse","NEBOSH","None"] as const;
export const environmentIds=environments.map((env)=>env.id) as [string,...string[]];
export const notificationEvents=["incident.critical","emergency","evidence.requested","form.submitted","intel.pending","clinical.review"] as const;
export const formFieldTypes=["text","textarea","select","multiselect","radio","datetime","date","time","number","toggle","signature","attachment","record-link","repeat","body-diagram","site-diagram","calculated","info","checklist","location"] as const;
const text=z.string().trim().max(500);
const formField=z.object({
  id:z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/).max(80),label:text.min(1),type:z.enum(formFieldTypes),
  required:z.boolean().optional(),options:z.array(text.min(1)).max(100).optional(),hint:text.optional(),placeholder:text.optional(),
}).refine((field)=>!["select","multiselect","radio","checklist"].includes(field.type)||!!field.options?.length,"Choice fields need at least one option.");
export const customFormSchema=z.object({
  id:z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(100),name:text.min(2),version:z.string().max(30),category:text.min(1),
  approval:z.enum(["none","supervisor","clinical"]).default("none"),confidential:z.boolean().optional(),
  sections:z.array(z.object({id:z.string().max(80),title:text.min(1),description:text.optional(),fields:z.array(formField).min(1).max(50)})).min(1).max(30),
}).refine((form)=>{const ids=form.sections.flatMap((section)=>section.fields.map((field)=>field.id));return new Set(ids).size===ids.length;},"Each field must have a unique ID.");
export const adminSettingsSchema=z.object({
  environment:z.enum(environmentIds).default("security-operations"),
  showSpecialistApps:z.boolean().default(false),
  disabledApps:z.array(z.string().max(100)).max(200).default([]),
  terminology:z.partialRecord(z.enum(["site","sites","officer","officers","shift","incident","incidents","zone","subject","customer","control","patrol"]),z.string().trim().min(1).max(60)).default({}),
  roleCapabilities:z.partialRecord(z.enum(roleIds),z.array(z.enum(capabilityIds)).max(60)).default(Object.fromEntries(roles.map((role)=>[role.id,role.id==="org-admin"?capabilityIds.filter((cap)=>!cap.startsWith("medical.")&&!["hr.cases","hr.health","hr.sensitive"].includes(cap)):role.caps])) as Record<typeof roleIds[number],typeof capabilityIds[number][]>),
  forms:z.record(z.string().max(100),z.object({enabled:z.boolean(),approval:z.enum(["none","supervisor","clinical"])})).default({}),
  customForms:z.array(customFormSchema).max(100).default([]),
  categories:z.record(z.string().trim().min(1).max(80),z.array(z.string().trim().min(1).max(100)).min(1).max(100)).default(incidentCategories),
  restrictedCategories:z.array(z.string().max(80)).max(100).default(["Safeguarding"]),
  notifications:z.array(z.object({event:z.enum(notificationEvents),enabled:z.boolean(),audience:z.enum(["all","supervisors","controllers","clinical"])})).max(20).default(notificationEvents.map((event)=>({event,enabled:true,audience:event==="clinical.review"?"clinical":event==="emergency"?"all":"supervisors"}))),
  approvals:z.object({
    incident:z.array(z.enum(roleIds)).min(1),intelligence:z.array(z.enum(roleIds)).min(1),exclusion:z.array(z.enum(roleIds)).min(1),
    clinical:z.array(z.enum(roleIds)).min(1),evidence:z.array(z.enum(roleIds)).min(1),
    witnessExpiryDays:z.number().int().min(1).max(7),evidenceMaxDays:z.number().int().min(1).max(30),
  }).default({incident:["supervisor","ops-manager","org-admin"],intelligence:["supervisor","ops-manager","org-admin"],exclusion:["supervisor","ops-manager","org-admin"],clinical:["clinical-lead"],evidence:["supervisor","ops-manager","org-admin"],witnessExpiryDays:7,evidenceMaxDays:30}),
  retention:z.object({
    notebookDays:z.number().int().min(1).max(36500),incidentDays:z.number().int().min(1).max(36500),personReviewDays:z.number().int().min(1).max(3650),
    untaggedEvidenceDays:z.number().int().min(1).max(3650),taggedEvidenceDays:z.number().int().min(1).max(36500),communicationsDays:z.number().int().min(1).max(36500),
    clinicalAdultDays:z.number().int().min(1).max(36500).nullable(),clinicalChildDays:z.number().int().min(1).max(36500).nullable(),
  }).default({notebookDays:2190,incidentDays:2190,personReviewDays:365,untaggedEvidenceDays:31,taggedEvidenceDays:474,communicationsDays:730,clinicalAdultDays:null,clinicalChildDays:null}),
  legalHolds:z.array(z.object({id:z.uuid(),reference:z.string().min(2).max(160),reason:z.string().min(10).max(2000),createdAt:z.iso.datetime(),createdBy:z.uuid()})).max(1000).default([]),
  integrations:z.partialRecord(z.enum(["entra","cctv","bwv","rostering","police","webhooks"]),z.object({enabled:z.boolean(),endpoint:z.url().startsWith("https://").or(z.literal("")),notes:text})).default({}),
  security:z.object({requireMfa:z.boolean(),sessionHours:z.number().int().min(1).max(8),idleMinutes:z.number().int().min(5).max(480)}).default({requireMfa:true,sessionHours:8,idleMinutes:60}),
});
export type AdminSettings=z.infer<typeof adminSettingsSchema>;
export type AdminSnapshot={settings:AdminSettings;revision:number;organization:{id:string;name:string;slug:string}};
export const defaultAdminSettings=()=>adminSettingsSchema.parse({});
export type WorkspacePreferences=Pick<AdminSettings,"environment"|"showSpecialistApps"|"disabledApps"|"terminology"|"forms"|"customForms"|"categories">;
export const workspacePreferences=(settings:AdminSettings):WorkspacePreferences=>({
  environment:settings.environment,showSpecialistApps:settings.showSpecialistApps,disabledApps:settings.disabledApps,terminology:settings.terminology,forms:settings.forms,customForms:settings.customForms,categories:settings.categories,
});
