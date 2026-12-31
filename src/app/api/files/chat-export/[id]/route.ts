import { toCsv } from "@/domain/csv-out";
import { whenText } from "@/domain/time";
import { exportFile } from "@/server/chat";
import { requirePrincipal } from "@/server/principal";
import { csvResponse, route } from "@/server/web";
/** An export two administrators agreed to. It opens once; the audit trail records who asked, who approved, why, and how many messages went. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const { e, rows } = await exportFile(await requirePrincipal(), (await params).id);
  const head = [["Asked for by", e.asked], ["Approved by", e.decided], ["Reason", e.reason], ["Exported", whenText(new Date())], []];
  const body = toCsv(["Sent", "Conversation", "From", "Kind", "Message", "Withdrawn", "Files", "Acknowledged by"], rows.map((r) => [new Date(r.created_at).toISOString(), r.channel, r.author, r.kind, r.body, r.withdrawn_at ? new Date(r.withdrawn_at).toISOString() : "", r.files ?? "", r.acks]));
  return csvResponse(`vardren-messages-${e.id.slice(0, 8)}.csv`, toCsv(["Vardren message export", ""], head) + body);
});
