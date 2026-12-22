import { z } from "zod";
export const documentSchema=z.object({
  id:z.string().min(1).max(160),ref:z.string().min(1).max(160),title:z.string().trim().min(2).max(200),
  kind:z.string().min(1).max(100),content:z.string().max(150000),status:z.enum(["draft","published"]),
  siteId:z.uuid().optional(),sourceRef:z.string().min(1).max(160).optional(),attachment:z.object({path:z.string().min(1).max(500),name:z.string().min(1).max(160),type:z.enum(["application/pdf","text/plain","image/png","image/jpeg"]),size:z.number().int().positive().max(10485760),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).optional(),templateId:z.string().min(1).max(100),updatedAt:z.iso.datetime(),updatedBy:z.string().min(1).max(200),
}).refine((doc)=>doc.id===doc.ref,{message:"Document references must match."})
  .refine((doc)=>doc.status!=="published"||!!doc.content.trim()||!!doc.attachment,{message:"Published documents need content."});
export function documentVisible(status:unknown,canManage:boolean){return status==="published"||canManage;}
