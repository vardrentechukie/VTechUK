import { notFound } from "next/navigation";
import { recordTypes, type RecordType } from "@/domain/record-input";
import { ReportForm } from "./report-form";
import { currentPrincipal } from "@/lib/page-auth";
import { redirect } from "next/navigation";

const titles: Record<RecordType, string> = {
  incident: "Report an incident",
  notebook_entry: "Notebook entry",
  lone_worker_check: "Start a check-in",
  patrol_checkpoint: "Patrol checkpoint",
  form_submission: "Submit a form",
};

export default async function ReportPage({ params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  if (!(recordTypes as readonly string[]).includes(type)) notFound();
  const p = await currentPrincipal();
  if (!p) redirect("/login");
  return (
    <>
      <h1>{titles[type as RecordType]}</h1>
      <ReportForm type={type as RecordType} sites={p.siteIds} />
    </>
  );
}
